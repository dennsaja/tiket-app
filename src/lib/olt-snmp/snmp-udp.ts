import dgram from "node:dgram";
import { randomInt } from "node:crypto";
import type { SnmpVersion } from "./types";

export type SnmpValueType =
  | "integer"
  | "octet_string"
  | "null"
  | "oid"
  | "ip_address"
  | "counter32"
  | "gauge32"
  | "timeticks"
  | "opaque"
  | "counter64"
  | "no_such_object"
  | "no_such_instance"
  | "end_of_mib_view"
  | "unknown";

export interface SnmpVarBind {
  oid: string;
  type: SnmpValueType;
  value: string | number | Buffer | null;
  rawBuffer?: Buffer;
}

const TAG_INTEGER = 0x02;
const TAG_OCTET_STRING = 0x04;
const TAG_NULL = 0x05;
const TAG_OID = 0x06;
const TAG_SEQUENCE = 0x30;
const TAG_IP_ADDRESS = 0x40;
const TAG_COUNTER32 = 0x41;
const TAG_GAUGE32 = 0x42;
const TAG_TIMETICKS = 0x43;
const TAG_OPAQUE = 0x44;
const TAG_COUNTER64 = 0x46;
const TAG_NO_SUCH_OBJECT = 0x80;
const TAG_NO_SUCH_INSTANCE = 0x81;
const TAG_END_OF_MIB_VIEW = 0x82;

const PDU_GET_REQUEST = 0xa0;
const PDU_GET_NEXT_REQUEST = 0xa1;
const PDU_GET_RESPONSE = 0xa2;
const PDU_GET_BULK_REQUEST = 0xa5;

function encodeLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let rem = len;
  while (rem > 0) {
    bytes.unshift(rem & 0xff);
    rem >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function encodeTlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(content.length), content]);
}

function encodeInteger(value: number): Buffer {
  let n = Math.trunc(value);
  if (n === 0) return encodeTlv(TAG_INTEGER, Buffer.from([0x00]));
  const bytes: number[] = [];
  if (n > 0) {
    while (n > 0) {
      bytes.unshift(n & 0xff);
      n >>= 8;
    }
    if (bytes[0] & 0x80) bytes.unshift(0x00);
  } else {
    // Two's complement for negative integers
    let done = false;
    while (!done) {
      const b = n & 0xff;
      bytes.unshift(b);
      n >>= 8;
      if ((n === -1 && (b & 0x80) !== 0) || (n === 0 && (b & 0x80) === 0)) {
        done = true;
      }
    }
  }
  return encodeTlv(TAG_INTEGER, Buffer.from(bytes));
}

function encodeOctetString(str: string): Buffer {
  return encodeTlv(TAG_OCTET_STRING, Buffer.from(str, "utf8"));
}

export function encodeOid(oidStr: string): Buffer {
  const clean = oidStr.replace(/^\.+/, "").trim();
  const parts = clean.split(".").map((s) => {
    const n = Number(s);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`OID tidak valid: ${oidStr}`);
    }
    return n;
  });
  if (parts.length < 2) throw new Error(`OID terlalu pendek: ${oidStr}`);

  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    if (v === 0) {
      out.push(0);
      continue;
    }
    const sub: number[] = [];
    while (v > 0) {
      sub.unshift(v & 0x7f);
      v = Math.floor(v / 128);
    }
    for (let j = 0; j < sub.length - 1; j++) {
      sub[j] |= 0x80;
    }
    out.push(...sub);
  }
  return encodeTlv(TAG_OID, Buffer.from(out));
}

function readLength(buf: Buffer, offset: number): { length: number; nextOffset: number } {
  const first = buf[offset];
  if (first === undefined) throw new Error("BER truncated reading length");
  if ((first & 0x80) === 0) {
    return { length: first, nextOffset: offset + 1 };
  }
  const numBytes = first & 0x7f;
  if (numBytes === 0 || numBytes > 4 || offset + 1 + numBytes > buf.length) {
    throw new Error("BER invalid indefinite or overflowing length");
  }
  let length = 0;
  for (let i = 0; i < numBytes; i++) {
    length = (length << 8) | buf[offset + 1 + i];
  }
  return { length, nextOffset: offset + 1 + numBytes };
}

function readTlv(buf: Buffer, offset: number): { tag: number; content: Buffer; nextOffset: number } {
  if (offset >= buf.length) throw new Error("BER unexpected end of buffer");
  const tag = buf[offset];
  const { length, nextOffset } = readLength(buf, offset + 1);
  const end = nextOffset + length;
  if (end > buf.length) throw new Error("BER TLV extends past packet end");
  return { tag, content: buf.subarray(nextOffset, end), nextOffset: end };
}

function decodeSignedInt(buf: Buffer): number {
  if (buf.length === 0) return 0;
  let val = (buf[0] & 0x80) !== 0 ? -1 : 0;
  for (let i = 0; i < buf.length; i++) {
    val = val * 256 + buf[i];
  }
  return val;
}

function decodeUnsignedInt(buf: Buffer): number {
  let val = 0;
  for (let i = 0; i < buf.length; i++) {
    val = val * 256 + buf[i];
  }
  return val;
}

function decodeOid(buf: Buffer): string {
  if (buf.length === 0) return "";
  const first = buf[0];
  const parts = [Math.floor(first / 40), first % 40];
  let acc = 0;
  for (let i = 1; i < buf.length; i++) {
    const b = buf[i];
    acc = acc * 128 + (b & 0x7f);
    if ((b & 0x80) === 0) {
      parts.push(acc);
      acc = 0;
    }
  }
  return parts.join(".");
}

function decodeVarBindValue(tag: number, content: Buffer): {
  type: SnmpValueType;
  value: string | number | Buffer | null;
  rawBuffer?: Buffer;
} {
  switch (tag) {
    case TAG_INTEGER:
      return { type: "integer", value: decodeSignedInt(content) };
    case TAG_OCTET_STRING:
      return {
        type: "octet_string",
        value: content.toString("utf8"),
        rawBuffer: Buffer.from(content),
      };
    case TAG_NULL:
      return { type: "null", value: null };
    case TAG_OID:
      return { type: "oid", value: decodeOid(content) };
    case TAG_IP_ADDRESS:
      return {
        type: "ip_address",
        value: content.length === 4 ? `${content[0]}.${content[1]}.${content[2]}.${content[3]}` : content.toString("hex"),
      };
    case TAG_COUNTER32:
      return { type: "counter32", value: decodeUnsignedInt(content) };
    case TAG_GAUGE32:
      return { type: "gauge32", value: decodeUnsignedInt(content) };
    case TAG_TIMETICKS:
      return { type: "timeticks", value: decodeUnsignedInt(content) };
    case TAG_COUNTER64:
      return { type: "counter64", value: decodeUnsignedInt(content) };
    case TAG_OPAQUE:
      return { type: "opaque", value: Buffer.from(content), rawBuffer: Buffer.from(content) };
    case TAG_NO_SUCH_OBJECT:
      return { type: "no_such_object", value: null };
    case TAG_NO_SUCH_INSTANCE:
      return { type: "no_such_instance", value: null };
    case TAG_END_OF_MIB_VIEW:
      return { type: "end_of_mib_view", value: null };
    default:
      return { type: "unknown", value: Buffer.from(content), rawBuffer: Buffer.from(content) };
  }
}

export function buildSnmpPacket(params: {
  version: SnmpVersion;
  community: string;
  pduType: "get" | "getnext" | "getbulk";
  requestId: number;
  oids: string[];
  maxRepetitions?: number;
}): Buffer {
  const versionNum = params.version === "1" ? 0 : 1; // 0=v1, 1=v2c
  const pduTag =
    params.pduType === "get"
      ? PDU_GET_REQUEST
      : params.pduType === "getbulk" && versionNum === 1
        ? PDU_GET_BULK_REQUEST
        : PDU_GET_NEXT_REQUEST;

  const varBinds = params.oids.map((oid) =>
    encodeTlv(TAG_SEQUENCE, Buffer.concat([encodeOid(oid), encodeTlv(TAG_NULL, Buffer.alloc(0))]))
  );
  const varBindList = encodeTlv(TAG_SEQUENCE, Buffer.concat(varBinds));

  const nonRepeaters = 0;
  const maxReps = pduTag === PDU_GET_BULK_REQUEST ? Math.min(30, Math.max(1, params.maxRepetitions ?? 15)) : 0;

  const pduBody = Buffer.concat([
    encodeInteger(params.requestId),
    encodeInteger(nonRepeaters),
    encodeInteger(maxReps),
    varBindList,
  ]);
  const pdu = encodeTlv(pduTag, pduBody);

  return encodeTlv(
    TAG_SEQUENCE,
    Buffer.concat([encodeInteger(versionNum), encodeOctetString(params.community), pdu])
  );
}

export function parseSnmpResponse(packet: Buffer): {
  requestId: number;
  errorStatus: number;
  errorIndex: number;
  varBinds: SnmpVarBind[];
} {
  const root = readTlv(packet, 0);
  if (root.tag !== TAG_SEQUENCE) throw new Error("SNMP packet is not a SEQUENCE");

  let off = 0;
  const verTlv = readTlv(root.content, off);
  off = verTlv.nextOffset;
  const commTlv = readTlv(root.content, off);
  off = commTlv.nextOffset;
  const pduTlv = readTlv(root.content, off);
  if (pduTlv.tag !== PDU_GET_RESPONSE) {
    throw new Error(`Unexpected SNMP PDU tag: 0x${pduTlv.tag.toString(16)}`);
  }

  let pOff = 0;
  const reqIdTlv = readTlv(pduTlv.content, pOff);
  pOff = reqIdTlv.nextOffset;
  const errStatusTlv = readTlv(pduTlv.content, pOff);
  pOff = errStatusTlv.nextOffset;
  const errIndexTlv = readTlv(pduTlv.content, pOff);
  pOff = errIndexTlv.nextOffset;
  const vbListTlv = readTlv(pduTlv.content, pOff);

  const requestId = decodeSignedInt(reqIdTlv.content);
  const errorStatus = decodeSignedInt(errStatusTlv.content);
  const errorIndex = decodeSignedInt(errIndexTlv.content);

  const varBinds: SnmpVarBind[] = [];
  let vOff = 0;
  while (vOff < vbListTlv.content.length) {
    const vbTlv = readTlv(vbListTlv.content, vOff);
    vOff = vbTlv.nextOffset;
    if (vbTlv.tag !== TAG_SEQUENCE) continue;

    const oidTlv = readTlv(vbTlv.content, 0);
    const valTlv = readTlv(vbTlv.content, oidTlv.nextOffset);
    const oid = decodeOid(oidTlv.content);
    const decoded = decodeVarBindValue(valTlv.tag, valTlv.content);
    varBinds.push({ oid, ...decoded });
  }

  return { requestId, errorStatus, errorIndex, varBinds };
}

export function compareOids(a: string, b: string): number {
  const ap = a.split(".").map(Number);
  const bp = b.split(".").map(Number);
  const len = Math.max(ap.length, bp.length);
  for (let i = 0; i < len; i++) {
    const av = ap[i] ?? -1;
    const bv = bp[i] ?? -1;
    if (av < bv) return -1;
    if (av > bv) return 1;
  }
  return 0;
}

export interface SnmpSessionOptions {
  host: string;
  port?: number;
  community: string;
  version?: SnmpVersion;
  timeoutMs?: number;
  retries?: number;
}

async function sendSingleSnmpRequest(
  opts: SnmpSessionOptions,
  pduType: "get" | "getnext" | "getbulk",
  oids: string[],
  maxRepetitions = 15
): Promise<{
  requestId: number;
  errorStatus: number;
  errorIndex: number;
  varBinds: SnmpVarBind[];
}> {
  const port = opts.port ?? 161;
  const timeoutMs = Math.min(15000, Math.max(500, opts.timeoutMs ?? 3000));
  const maxAttempts = Math.min(3, Math.max(1, (opts.retries ?? 1) + 1));

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const requestId = randomInt(1, 0x7ffffff0);
    const packet = buildSnmpPacket({
      version: opts.version ?? "2c",
      community: opts.community,
      pduType,
      requestId,
      oids,
      maxRepetitions,
    });

    try {
      const parsed = await new Promise<{
        requestId: number;
        errorStatus: number;
        errorIndex: number;
        varBinds: SnmpVarBind[];
      }>((resolve, reject) => {
        const socketType = opts.host.includes(":") && !opts.host.includes(".") ? "udp6" : "udp4";
        const socket = dgram.createSocket(socketType);
        let settled = false;

        const cleanup = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            socket.close();
          } catch {}
        };

        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(`SNMP timeout menghubungi ${opts.host}:${port}`));
        }, timeoutMs);

        socket.on("error", (err) => {
          cleanup();
          reject(err);
        });

        socket.on("message", (msg) => {
          try {
            const resp = parseSnmpResponse(msg);
            if (resp.requestId !== requestId) return;
            cleanup();
            resolve(resp);
          } catch (err: any) {
            cleanup();
            reject(err);
          }
        });

        socket.send(packet, port, opts.host, (err) => {
          if (err) {
            cleanup();
            reject(err);
          }
        });
      });

      return parsed;
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error(`Gagal menghubungi SNMP ${opts.host}:${port}`);
}

export async function snmpGet(opts: SnmpSessionOptions, oids: string[]): Promise<SnmpVarBind[]> {
  if (oids.length === 0) return [];
  const resp = await sendSingleSnmpRequest(opts, "get", oids);
  if (resp.errorStatus !== 0 && resp.errorStatus !== 2) {
    throw new Error(`SNMP errorStatus ${resp.errorStatus} (index ${resp.errorIndex})`);
  }
  return resp.varBinds;
}

export async function snmpWalk(
  opts: SnmpSessionOptions,
  baseOid: string,
  maxItems = 600
): Promise<SnmpVarBind[]> {
  const cleanBase = baseOid.replace(/^\.+/, "").trim();
  const prefix = `${cleanBase}.`;
  const results: SnmpVarBind[] = [];
  const seenOids = new Set<string>();

  let cursorOid = cleanBase;
  let useBulk = (opts.version ?? "2c") === "2c";

  while (results.length < maxItems) {
    let resp: {
      requestId: number;
      errorStatus: number;
      errorIndex: number;
      varBinds: SnmpVarBind[];
    };

    try {
      resp = await sendSingleSnmpRequest(
        opts,
        useBulk ? "getbulk" : "getnext",
        [cursorOid],
        Math.min(20, maxItems - results.length)
      );
    } catch (err) {
      if (useBulk) {
        useBulk = false;
        continue;
      }
      throw err;
    }

    // Some OLTs reject GetBulk with genErr/tooBig; transparently fall back to GetNext
    if (useBulk && (resp.errorStatus === 1 || resp.errorStatus === 5 || resp.varBinds.length === 0)) {
      useBulk = false;
      continue;
    }

    if (resp.errorStatus !== 0) {
      // noSuchName (2) ends walk cleanly in SNMPv1
      if (resp.errorStatus === 2) break;
      throw new Error(`SNMP walk errorStatus ${resp.errorStatus}`);
    }

    if (resp.varBinds.length === 0) break;

    let hitEnd = false;
    let advanced = false;

    for (const vb of resp.varBinds) {
      if (vb.type === "end_of_mib_view" || vb.type === "no_such_object" || vb.type === "no_such_instance") {
        hitEnd = true;
        break;
      }
      if (!vb.oid.startsWith(prefix) && vb.oid !== cleanBase) {
        hitEnd = true;
        break;
      }
      if (compareOids(vb.oid, cursorOid) <= 0 || seenOids.has(vb.oid)) {
        hitEnd = true;
        break;
      }
      seenOids.add(vb.oid);
      results.push(vb);
      cursorOid = vb.oid;
      advanced = true;
      if (results.length >= maxItems) {
        hitEnd = true;
        break;
      }
    }

    if (hitEnd || !advanced) break;
  }

  return results;
}
