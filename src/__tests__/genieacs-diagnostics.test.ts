import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  classifyOpticalHealth,
  normalizeGenieAcsDevice,
  normalizeOpticalDbm,
} from "@/lib/genieacs/normalizer";
import { buildGenieAcsQuery, escapeMongoRegex } from "@/lib/genieacs/client";

const mocks = vi.hoisted(() => ({
  getAuthUser: vi.fn(),
  lookupCpeDevices: vi.fn(),
  summonAndRefreshCpeDevice: vi.fn(),
  auditLog: vi.fn(),
}));

vi.mock("@/lib/auth/get-user", () => ({
  getAuthUser: mocks.getAuthUser,
}));

vi.mock("@/lib/audit", () => ({
  createAuditLog: mocks.auditLog,
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({ success: true, remaining: 50, reset: Date.now() + 60000 }),
  rateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    query: { tickets: { findMany: vi.fn().mockResolvedValue([]) } },
  },
}));

describe("GenieACS optical and parameter normalization", () => {
  it("normalizes direct dBm, scaled dBm*100, and 0.1 uW vendor values", () => {
    expect(normalizeOpticalDbm("-19.45 dBm", "rx")).toBe(-19.45);
    expect(normalizeOpticalDbm(-1945, "rx")).toBe(-19.45);
    expect(normalizeOpticalDbm(-19450, "rx")).toBe(-19.45);
    const fromMicroWatt = normalizeOpticalDbm(113, "rx");
    expect(fromMicroWatt).not.toBeNull();
    expect(fromMicroWatt!).toBeCloseTo(-19.47, 1);
    expect(normalizeOpticalDbm(0, "rx")).toBeNull();
    expect(normalizeOpticalDbm(-32768, "rx")).toBeNull();
    expect(normalizeOpticalDbm(65535, "rx")).toBeNull();
    expect(normalizeOpticalDbm(215, "tx")).toBe(2.15);
  });

  it("classifies optical health across FTTH thresholds", () => {
    expect(classifyOpticalHealth(-18.5).health).toBe("good");
    expect(classifyOpticalHealth(-26.2).health).toBe("warning");
    expect(classifyOpticalHealth(-29.1).health).toBe("critical");
    expect(classifyOpticalHealth(null).health).toBe("unknown");
  });

  it("builds safe Mongo filter queries for PPPoE, WAN IP, and Serial lookups", () => {
    expect(escapeMongoRegex("budi+test.net")).toBe("budi\\+test\\.net");

    const pppoeQ = buildGenieAcsQuery("budi@isp", "pppoe") as { $or: Array<Record<string, unknown>> };
    expect(pppoeQ.$or.some((c) => "VirtualParameters.pppoeUsername._value" in c)).toBe(true);
    expect(pppoeQ.$or.some((c) => "_id" in c)).toBe(false);

    const wanQ = buildGenieAcsQuery("103.10.10.5", "wan") as { $or: Array<Record<string, unknown>> };
    expect(wanQ.$or.some((c) => "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress._value" in c)).toBe(true);
    expect(wanQ.$or.some((c) => "VirtualParameters.pppoeUsername._value" in c)).toBe(true);

    const allQ = buildGenieAcsQuery("ZTEGC123", "all") as { $or: Array<Record<string, unknown>> };
    expect(allQ.$or.some((c) => "_deviceId._SerialNumber" in c)).toBe(true);
    expect(allQ.$or.some((c) => "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID._value" in c)).toBe(true);
  });

  it("normalizes a full TR-098 multi-vendor ONT document including redaman, WAN, SSID, and connected hosts", () => {
    const rawDoc = {
      _id: "00259E-EG8145V5-485754431234ABCD",
      _lastInform: new Date().toISOString(),
      _tags: ["olt-utama"],
      _deviceId: {
        _Manufacturer: "Huawei",
        _ProductClass: "EG8145V5",
        _SerialNumber: "485754431234ABCD",
      },
      InternetGatewayDevice: {
        DeviceInfo: {
          ModelName: { _value: "EG8145V5" },
          SoftwareVersion: { _value: "V5R019C00S100" },
          UpTime: { _value: 90060 },
        },
        WANDevice: {
          "1": {
            X_GponInterafceConfig: {
              RXPower: { _value: -20.15 },
              TXPower: { _value: 2.34 },
              TransceiverTemperature: { _value: 44.5 },
            },
            WANConnectionDevice: {
              "1": {
                WANPPPConnection: {
                  "1": {
                    Name: { _value: "1_INTERNET_R_VID_100" },
                    ConnectionStatus: { _value: "Connected" },
                    Username: { _value: "pelanggan.budi@infinity" },
                    ExternalIPAddress: { _value: "103.55.10.22" },
                    MACAddress: { _value: "48:57:54:11:22:33" },
                    X_HW_VLAN: { _value: 100 },
                    Uptime: { _value: 43200 },
                    DefaultGateway: { _value: "103.55.10.1" },
                    DNSServers: { _value: "1.1.1.1,8.8.8.8" },
                  },
                },
              },
            },
          },
        },
        LANDevice: {
          "1": {
            WLANConfiguration: {
              "1": {
                SSID: { _value: "Infinity_Budi_2.4G" },
                Enable: { _value: true },
                Channel: { _value: 6 },
                TotalAssociations: { _value: 1 },
                AssociatedDevice: {
                  "1": {
                    AssociatedDeviceMACAddress: { _value: "AA:BB:CC:DD:EE:01" },
                    X_HW_RSSI: { _value: -54 },
                  },
                },
              },
              "5": {
                SSID: { _value: "Infinity_Budi_5G" },
                Enable: { _value: true },
                Channel: { _value: 149 },
                TotalAssociations: { _value: 0 },
              },
            },
            Hosts: {
              Host: {
                "1": {
                  HostName: { _value: "Galaxy-S24" },
                  IPAddress: { _value: "192.168.100.12" },
                  MACAddress: { _value: "aa:bb:cc:dd:ee:01" },
                  InterfaceType: { _value: "802.11" },
                  Active: { _value: true },
                },
                "2": {
                  HostName: { _value: "PC-Kasir" },
                  IPAddress: { _value: "192.168.100.20" },
                  MACAddress: { _value: "11:22:33:44:55:66" },
                  InterfaceType: { _value: "Ethernet" },
                  Active: { _value: true },
                },
              },
            },
          },
        },
      },
    };

    const normalized = normalizeGenieAcsDevice(rawDoc);
    expect(normalized.online).toBe(true);
    expect(normalized.manufacturer).toBe("Huawei");
    expect(normalized.model).toBe("EG8145V5");
    expect(normalized.serialNumber).toBe("485754431234ABCD");
    expect(normalized.optical.rxPowerDbm).toBe(-20.15);
    expect(normalized.optical.txPowerDbm).toBe(2.34);
    expect(normalized.optical.health).toBe("good");
    expect(normalized.wan.pppoeUsername).toBe("pelanggan.budi@infinity");
    expect(normalized.wan.ipv4).toBe("103.55.10.22");
    expect(normalized.wan.vlanId).toBe(100);
    expect(normalized.ssids).toHaveLength(2);
    expect(normalized.ssids[0]).toMatchObject({ ssid: "Infinity_Budi_2.4G", band: "2.4GHz", enabled: true });
    expect(normalized.ssids[1]).toMatchObject({ ssid: "Infinity_Budi_5G", band: "5GHz", enabled: true });
    expect(normalized.connectedDevices).toHaveLength(2);
    expect(normalized.connectedDevices[0]).toMatchObject({
      hostName: "Galaxy-S24",
      interfaceType: "WiFi 2.4GHz",
      rssiDbm: -54,
      active: true,
    });
    expect(normalized.connectedDevices[1]).toMatchObject({
      hostName: "PC-Kasir",
      interfaceType: "LAN",
      active: true,
    });
  });

  it("maps GenieACS VirtualParameters CSV fields safely without ever emitting [object Object]", () => {
    const rawDoc = {
      _id: "000000-F670L-5A54454712345678",
      _lastInform: new Date().toISOString(),
      _deviceId: {
        _Manufacturer: "ZTE",
        _ProductClass: "F670L",
        _SerialNumber: "5A54454712345678",
      },
      VirtualParameters: {
        RXPower: { _value: "-18.92", _type: "xsd:string" },
        getSerialNumber: { _value: "ZTEG12345678", _type: "xsd:string" },
        pppoeUsername2: { _value: "client.rt05@net", _type: "xsd:string" },
        pppoeIP: { _value: "10.20.30.40", _type: "xsd:string" },
        IPTR069: { _value: "172.16.5.99", _type: "xsd:string" },
        pppoeMac: { _value: "AA:11:22:33:44:55", _type: "xsd:string" },
        getponmode: { _value: "GPON", _type: "xsd:string" },
        gettemp: { _value: "44", _type: "xsd:string" },
        getdeviceuptime: { _value: "2d 03:04:05" },
        getpppuptime: { _value: "1d 02:03:04" },
        activedevices: { _value: 5 },
      },
      InternetGatewayDevice: {
        DeviceInfo: {
          ModelName: { _timestamp: "2026-12-06T00:00:00Z" }, // object without _value must NOT become [object Object]
          UpTime: { _object: true },
        },
        WANDevice: {
          "1": {
            X_CMCC_EponInterfaceConfig: {
              RXPower: { _value: 120 },
              TransceiverTemperature: { _value: 11509 },
            },
            WANConnectionDevice: {
              "1": {
                WANPPPConnection: {
                  "1": {
                    Name: { _object: true }, // metadata/container node without _value
                    ConnectionType: { _value: "PPPoE_Bridged" },
                    Username: { _timestamp: "2026-12-06T00:00:00Z" },
                  },
                },
              },
            },
          },
        },
        LANDevice: {
          "1": {
            WLANConfiguration: {
              "1": {
                SSID: { _value: "RumahWiFi" },
                Enable: { _value: true },
                WLAN_AssociatedDeviceNumberOfEntries: { _value: 3 },
                Channel: { _timestamp: "2026-12-06T00:00:00Z" },
              },
            },
          },
        },
      },
    };

    const normalized = normalizeGenieAcsDevice(rawDoc);
    expect(JSON.stringify(normalized)).not.toContain("[object Object]");
    expect(normalized.serialNumber).toBe("ZTEG12345678");
    expect(normalized.model).toBe("F670L");
    expect(normalized.ponMode).toBe("GPON");
    expect(normalized.uptimeSeconds).toBe(2 * 86400 + 3 * 3600 + 4 * 60 + 5);
    expect(normalized.optical.rxPowerDbm).toBe(-18.92);
    expect(normalized.optical.temperatureC).toBe(44);
    expect(normalized.wan.pppoeUsername).toBe("client.rt05@net");
    expect(normalized.wan.ipv4).toBe("10.20.30.40");
    expect(normalized.wan.macAddress).toBe("AA:11:22:33:44:55");
    expect(normalized.wan.uptimeSeconds).toBe(86400 + 2 * 3600 + 3 * 60 + 4);
    expect(normalized.ssids[0].associatedCount).toBe(3);
    expect(normalized.ssids[0].channel).toBeNull();
    expect(normalized.activeDevicesCount).toBe(5);
  });
});

describe("Diagnostics API authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks unauthenticated and customer accounts on GET /api/diagnostics/cpe", async () => {
    const { GET } = await import("@/app/api/diagnostics/cpe/route");

    mocks.getAuthUser.mockResolvedValueOnce(null);
    const unauthRes = await GET(new NextRequest("https://helpdesk.test/api/diagnostics/cpe?q=budi"));
    expect(unauthRes.status).toBe(401);

    mocks.getAuthUser.mockResolvedValueOnce({
      id: "cust-1",
      email: "cust@example.test",
      name: "Customer",
      role: "user",
    });
    const custRes = await GET(new NextRequest("https://helpdesk.test/api/diagnostics/cpe?q=budi"));
    expect(custRes.status).toBe(403);
  });

  it("allows technician (agent) to query and returns standby metadata when GenieACS URL is not yet set", async () => {
    const clientMod = await import("@/lib/genieacs/client");
    vi.spyOn(clientMod, "lookupCpeDevices").mockResolvedValueOnce({
      query: "budi.pppoe",
      mode: "pppoe",
      connection: {
        configured: false,
        reachable: false,
        source: "unconfigured",
        endpointMasked: null,
        message: "GenieACS belum dihubungkan.",
        checkedAt: new Date().toISOString(),
      },
      devices: [],
      matchedTickets: [],
    });

    const { GET } = await import("@/app/api/diagnostics/cpe/route");
    mocks.getAuthUser.mockResolvedValueOnce({
      id: "tech-uqi",
      email: "uqi@helpdesk.local",
      name: "Uqi",
      role: "agent",
    });

    const res = await GET(new NextRequest("https://helpdesk.test/api/diagnostics/cpe?q=budi.pppoe&mode=pppoe"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.connection.configured).toBe(false);
    expect(body.mode).toBe("pppoe");
    expect(body.query).toBe("budi.pppoe");
  });
});
