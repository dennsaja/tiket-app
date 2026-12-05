import dgram from "node:dgram";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  buildSnmpPacket,
  encodeOid,
  parseSnmpResponse,
  snmpGet,
  snmpWalk,
} from "@/lib/olt-snmp/snmp-udp";
import {
  detectVendorFromSysDescr,
  formatSerialOrMac,
  normalizeOltOpticalDbm,
  normalizeOnuStatus,
} from "@/lib/olt-snmp/vendor-profiles";

const mocks = vi.hoisted(() => ({
  getAuthUser: vi.fn(),
  auditLog: vi.fn(),
  devicesFindFirst: vi.fn(),
}));

vi.mock("@/lib/auth/get-user", () => ({
  getAuthUser: mocks.getAuthUser,
}));

vi.mock("@/lib/audit", () => ({
  createAuditLog: mocks.auditLog,
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({ success: true, remaining: 40, reset: Date.now() + 60000 }),
  rateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      systemSettings: { findFirst: mocks.devicesFindFirst },
      tickets: { findMany: vi.fn().mockResolvedValue([]) },
    },
    transaction: vi.fn(),
  },
}));

import { GET as lookupGet } from "@/app/api/diagnostics/olt/route";
import { POST as adminPost } from "@/app/api/admin/olt/route";

// Helper to craft a minimal SNMP GetResponse BER packet in tests
function buildMockGetResponsePacket(params: {
  requestId: number;
  community: string;
  varBinds: Array<{ oid: string; tag: number; content: Buffer }>;
  errorStatus?: number;
}) {
  const encodeLen = (len: number) =>
    len < 0x80 ? Buffer.from([len]) : Buffer.from([0x81, len]);
  const tlv = (tag: number, content: Buffer) =>
    Buffer.concat([Buffer.from([tag]), encodeLen(content.length), content]);
  const intBuf = (val: number) => {
    if (val === 0) return tlv(0x02, Buffer.from([0]));
    const bytes: number[] = [];
    let n = val;
    if (n > 0) {
      while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
      }
      if (bytes[0] & 0x80) bytes.unshift(0);
    } else {
      while (true) {
        bytes.unshift(n & 0xff);
        n >>= 8;
        if (n === -1 && (bytes[0] & 0x80) !== 0) break;
      }
    }
    return tlv(0x02, Buffer.from(bytes));
  };

  const vbSeqs = params.varBinds.map((vb) =>
    tlv(0x30, Buffer.concat([encodeOid(vb.oid), tlv(vb.tag, vb.content)]))
  );
  const pdu = tlv(
    0xa2,
    Buffer.concat([
      intBuf(params.requestId),
      intBuf(params.errorStatus ?? 0),
      intBuf(0),
      tlv(0x30, Buffer.concat(vbSeqs)),
    ])
  );
  return tlv(
    0x30,
    Buffer.concat([intBuf(1), tlv(0x04, Buffer.from(params.community, "utf8")), pdu])
  );
}

function decodeRequestBasic(packet: Buffer): { requestId: number; pduTag: number; oids: string[] } {
  // Parse outer sequence -> version -> community -> PDU using parse-free check via known header offsets
  let off = packet[1] & 0x80 ? 2 + (packet[1] & 0x7f) : 2;
  // version
  off += 2 + packet[off + 1];
  // community
  off += 2 + packet[off + 1];
  const pduTag = packet[off];
  off += packet[off + 1] & 0x80 ? 2 + (packet[off + 1] & 0x7f) : 2;
  // reqId
  const reqIdLen = packet[off + 1];
  let requestId = 0;
  for (let i = 0; i < reqIdLen; i++) requestId = requestId * 256 + packet[off + 2 + i];
  off += 2 + reqIdLen;
  // errStatus + errIndex
  off += 2 + packet[off + 1];
  off += 2 + packet[off + 1];
  // varBindList
  off += packet[off + 1] & 0x80 ? 2 + (packet[off + 1] & 0x7f) : 2;
  // first varbind seq
  off += packet[off + 1] & 0x80 ? 2 + (packet[off + 1] & 0x7f) : 2;
  const oidLen = packet[off + 1];
  const oidBuf = packet.subarray(off + 2, off + 2 + oidLen);
  const parts = [Math.floor(oidBuf[0] / 40), oidBuf[0] % 40];
  let acc = 0;
  for (let i = 1; i < oidBuf.length; i++) {
    acc = acc * 128 + (oidBuf[i] & 0x7f);
    if ((oidBuf[i] & 0x80) === 0) {
      parts.push(acc);
      acc = 0;
    }
  }
  return { requestId, pduTag, oids: [parts.join(".")] };
}

describe("OLT SNMP UDP engine and vendor profiles", () => {
  it("encodes SNMP requests cleanly and decodes responses via real UDP loopback", async () => {
    const server = dgram.createSocket("udp4");
    const mibRows: Array<{ oid: string; tag: number; content: Buffer }> = [
      { oid: "1.3.6.1.2.1.1.1.0", tag: 0x04, content: Buffer.from("ZTE ZXA10 C320 GPON OLT", "utf8") },
      { oid: "1.3.6.1.2.1.1.5.0", tag: 0x04, content: Buffer.from("OLT-PUSAT-01", "utf8") },
      { oid: "1.3.6.1.4.1.3902.1012.3.28.1.1.2.268501248.1", tag: 0x04, content: Buffer.from("Budi_Santoso", "utf8") },
      { oid: "1.3.6.1.4.1.3902.1012.3.28.1.1.2.268501248.2", tag: 0x04, content: Buffer.from("Toko_Maju", "utf8") },
    ];

    await new Promise<void>((resolve) => {
      server.on("message", (msg, rinfo) => {
        const { requestId, pduTag, oids } = decodeRequestBasic(msg);
        const reqOid = oids[0];
        if (pduTag === 0xa0) {
          // GET
          const hit = mibRows.find((r) => r.oid === reqOid);
          const resp = buildMockGetResponsePacket({
            requestId,
            community: "public",
            varBinds: hit ? [hit] : [{ oid: reqOid, tag: 0x80, content: Buffer.alloc(0) }],
          });
          server.send(resp, rinfo.port, rinfo.address);
        } else {
          // GETNEXT / GETBULK
          const idx = mibRows.findIndex((r) => r.oid > reqOid);
          const vb = idx >= 0 ? mibRows[idx] : { oid: reqOid, tag: 0x82, content: Buffer.alloc(0) };
          const resp = buildMockGetResponsePacket({
            requestId,
            community: "public",
            varBinds: [vb],
          });
          server.send(resp, rinfo.port, rinfo.address);
        }
      });
      server.bind(0, "127.0.0.1", () => resolve());
    });

    try {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 161;

      const sysDescr = await snmpGet(
        { host: "127.0.0.1", port, community: "public", version: "2c", timeoutMs: 1500 },
        ["1.3.6.1.2.1.1.1.0"]
      );
      expect(sysDescr[0].value).toBe("ZTE ZXA10 C320 GPON OLT");
      expect(detectVendorFromSysDescr(String(sysDescr[0].value))).toBe("zte_gpon");

      const walked = await snmpWalk(
        { host: "127.0.0.1", port, community: "public", version: "2c", timeoutMs: 1500 },
        "1.3.6.1.4.1.3902.1012.3.28.1.1.2"
      );
      expect(walked).toHaveLength(2);
      expect(walked[0].value).toBe("Budi_Santoso");
      expect(walked[1].value).toBe("Toko_Maju");
    } finally {
      server.close();
    }
  });

  it("encodes negative BER integers properly when parsing signed responses", () => {
    const packet = buildMockGetResponsePacket({
      requestId: 42,
      community: "public",
      varBinds: [{ oid: "1.3.6.1.4.1.2011.6.128.1.1.2.51.1.4.1", tag: 0x02, content: Buffer.from([0xf8, 0x61]) }], // -1951 signed
    });
    const parsed = parseSnmpResponse(packet);
    expect(parsed.requestId).toBe(42);
    expect(parsed.varBinds[0].value).toBe(-1951);

    // Ensure packet builder emits valid header
    const reqPkt = buildSnmpPacket({ version: "2c", community: "public", pduType: "get", requestId: 99, oids: ["1.3.6.1.2.1.1.1.0"] });
    expect(reqPkt[0]).toBe(0x30);
  });

  it("normalizes Huawei, ZTE, CTC EPON optical values, binary SN/MAC, and ONU status", () => {
    expect(
      normalizeOltOpticalDbm({ oid: "1.1", type: "integer", value: 5250 }, "zte_gpon", "ont_rx")
    ).toBe(-19.5);
    expect(
      normalizeOltOpticalDbm({ oid: "1.1", type: "integer", value: 8050 }, "huawei_gpon", "olt_rx")
    ).toBe(-19.5);
    expect(
      normalizeOltOpticalDbm({ oid: "1.1", type: "integer", value: -1950 }, "huawei_gpon", "ont_rx")
    ).toBe(-19.5);
    expect(
      normalizeOltOpticalDbm({ oid: "1.1", type: "integer", value: -215 }, "ctc_epon", "ont_rx")
    ).toBe(-21.5);

    const huaweiSn = formatSerialOrMac(
      { oid: "1.1", type: "octet_string", value: "", rawBuffer: Buffer.from([0x48, 0x57, 0x54, 0x43, 0x12, 0xab, 0xcd, 0xef]) },
      "sn"
    );
    expect(huaweiSn).toBe("HWTC12ABCDEF");

    const mac = formatSerialOrMac(
      { oid: "1.1", type: "octet_string", value: "", rawBuffer: Buffer.from([0xaa, 0xbb, 0xcc, 0x01, 0x02, 0x03]) },
      "mac"
    );
    expect(mac).toBe("AA:BB:CC:01:02:03");

    expect(normalizeOnuStatus({ oid: "1", type: "integer", value: 2 }, "zte_gpon").status).toBe("los");
    expect(normalizeOnuStatus({ oid: "1", type: "integer", value: 3 }, "zte_gpon").status).toBe("online");
    expect(normalizeOnuStatus({ oid: "1", type: "integer", value: 1 }, "huawei_gpon").status).toBe("online");
  });
});

describe("OLT SNMP API authorization & empty state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks unauthorized/customer roles on GET /api/diagnostics/olt and POST /api/admin/olt", async () => {
    mocks.getAuthUser.mockResolvedValueOnce(null);
    expect((await lookupGet(new NextRequest("https://helpdesk.test/api/diagnostics/olt"))).status).toBe(401);

    mocks.getAuthUser.mockResolvedValueOnce({ id: "u1", email: "cust@test.id", name: "Cust", role: "user" });
    expect((await lookupGet(new NextRequest("https://helpdesk.test/api/diagnostics/olt"))).status).toBe(403);

    mocks.getAuthUser.mockResolvedValueOnce({ id: "tech-1", email: "uqi@helpdesk.local", name: "Uqi", role: "agent" });
    expect(
      (
        await adminPost(
          new NextRequest("https://helpdesk.test/api/admin/olt", {
            method: "POST",
            body: JSON.stringify({ name: "OLT A", host: "10.10.10.2" }),
            headers: { "content-type": "application/json" },
          })
        )
      ).status
    ).toBe(403);
  }, 15000);

  it("returns unconfigured state gracefully to staff when no OLT targets exist", async () => {
    mocks.getAuthUser.mockResolvedValueOnce({ id: "tech-1", email: "uqi@helpdesk.local", name: "Uqi", role: "agent" });
    mocks.devicesFindFirst.mockResolvedValueOnce(undefined);

    const res = await lookupGet(new NextRequest("https://helpdesk.test/api/diagnostics/olt?q=ZTEGC"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.configured).toBe(false);
    expect(body.onus).toEqual([]);
  }, 15000);
});
