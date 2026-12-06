import { db } from "@/lib/db";
import { systemSettings, tickets } from "@/lib/db/schema";
import { desc, inArray, isNull } from "drizzle-orm";
import { normalizeGenieAcsDevice } from "./normalizer";
import type {
  CpeDiagnosticDevice,
  CpeLookupResponse,
  CpeSearchMode,
  GenieAcsConnectionStatus,
  LinkedTicketSummary,
} from "./types";

export interface GenieAcsConfig {
  url: string;
  username: string;
  password: string;
  timeoutMs: number;
}

const SETTING_KEYS = [
  "genieacs_url",
  "genieacs_username",
  "genieacs_password",
  "genieacs_timeout_ms",
] as const;

export function maskEndpointUrl(rawUrl: string): string | null {
  if (!rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function validateGenieAcsUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Format URL GenieACS tidak valid (contoh: http://10.10.10.5:7557)");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL GenieACS hanya mendukung protokol http:// atau https://");
  }
  return trimmed;
}

export async function getGenieAcsConfig(): Promise<GenieAcsConfig> {
  let dbMap: Record<string, string> = {};
  try {
    const rows = await db
      .select({ key: systemSettings.key, value: systemSettings.value })
      .from(systemSettings)
      .where(inArray(systemSettings.key, [...SETTING_KEYS]));
    for (const row of rows) {
      if (row.value !== null && row.value !== undefined) {
        dbMap[row.key] = row.value;
      }
    }
  } catch {
    // Fallback to environment variables if DB settings query fails
  }

  const url = (dbMap.genieacs_url ?? process.env.GENIEACS_URL ?? "").trim().replace(/\/+$/, "");
  const username = (dbMap.genieacs_username ?? process.env.GENIEACS_USERNAME ?? "").trim();
  const password = dbMap.genieacs_password ?? process.env.GENIEACS_PASSWORD ?? "";
  const timeoutParsed = Number(dbMap.genieacs_timeout_ms ?? process.env.GENIEACS_TIMEOUT_MS ?? 8000);
  const timeoutMs = Number.isFinite(timeoutParsed) ? Math.min(25000, Math.max(2000, timeoutParsed)) : 8000;

  return { url, username, password, timeoutMs };
}

function buildAuthHeaders(config: GenieAcsConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (config.username || config.password) {
    const encoded = Buffer.from(`${config.username}:${config.password}`, "utf8").toString("base64");
    headers.Authorization = `Basic ${encoded}`;
  }
  return headers;
}

export function escapeMongoRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildGenieAcsQuery(rawQuery: string, mode: CpeSearchMode = "all"): Record<string, unknown> {
  const escaped = escapeMongoRegex(rawQuery.trim());
  const rx = { $regex: escaped, $options: "i" };

  const pppoeClauses = [
    { "VirtualParameters.pppoeUsername._value": rx },
    { "VirtualParameters.pppoeUsername2._value": rx },
    { "VirtualParameters.PPPoEUsername._value": rx },
    { "VirtualParameters.pppoe_username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.2.Username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.Username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.2.Username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.3.WANPPPConnection.1.Username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.4.WANPPPConnection.1.Username._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.5.WANPPPConnection.1.Username._value": rx },
    { "Device.PPP.Interface.1.Username._value": rx },
  ];

  const wanClauses = [
    { "VirtualParameters.pppoeIP._value": rx },
    { "VirtualParameters.IPTR069._value": rx },
    { "VirtualParameters.wanIp._value": rx },
    { "VirtualParameters.ExternalIPAddress._value": rx },
    { "VirtualParameters.pppoeIp._value": rx },
    { "VirtualParameters.pppoeMac._value": rx },
    { "VirtualParameters.PonMac._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.2.ExternalIPAddress._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.ExternalIPAddress._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress._value": rx },
    { "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANIPConnection.1.ExternalIPAddress._value": rx },
    { "Device.IP.Interface.1.IPv4Address.1.IPAddress._value": rx },
  ];

  const serialClauses = [
    { _id: rx },
    { "_deviceId._SerialNumber": rx },
    { "VirtualParameters.getSerialNumber._value": rx },
    { "VirtualParameters.PonMac._value": rx },
    { "InternetGatewayDevice.DeviceInfo.SerialNumber._value": rx },
    { "Device.DeviceInfo.SerialNumber._value": rx },
    { _tags: rx },
  ];

  const wifiClauses = [
    { "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID._value": rx },
    { "InternetGatewayDevice.LANDevice.1.WLANConfiguration.5.SSID._value": rx },
  ];

  if (mode === "pppoe") return { $or: pppoeClauses };
  if (mode === "wan") return { $or: [...wanClauses, ...pppoeClauses] };
  if (mode === "serial") return { $or: serialClauses };
  return { $or: [...pppoeClauses, ...wanClauses, ...serialClauses, ...wifiClauses] };
}

async function findMatchingTickets(rawQuery: string, cpeDevices: CpeDiagnosticDevice[]): Promise<LinkedTicketSummary[]> {
  try {
    const recentTickets = await db.query.tickets.findMany({
      where: isNull(tickets.deletedAt),
      columns: {
        id: true,
        ticketNumber: true,
        title: true,
        status: true,
        reporterName: true,
        reporterAddress: true,
        specData: true,
      },
      orderBy: [desc(tickets.updatedAt)],
      limit: 250,
    });

    const needles = new Set<string>();
    if (rawQuery.trim().length >= 2) needles.add(rawQuery.trim().toLowerCase());
    for (const dev of cpeDevices) {
      if (dev.wan.pppoeUsername) needles.add(dev.wan.pppoeUsername.toLowerCase());
      if (dev.serialNumber) needles.add(dev.serialNumber.toLowerCase());
      if (dev.wan.ipv4) needles.add(dev.wan.ipv4.toLowerCase());
    }
    if (needles.size === 0) return [];

    const matched: LinkedTicketSummary[] = [];
    for (const t of recentTickets) {
      const spec = (t.specData && typeof t.specData === "object" ? (t.specData as Record<string, unknown>) : {}) as Record<string, unknown>;
      const pppoe = typeof spec.pppoeAccount === "string" && spec.pppoeAccount.trim() ? spec.pppoeAccount.trim() : null;
      const sn = typeof spec.ontSerialNumber === "string" && spec.ontSerialNumber.trim() ? spec.ontSerialNumber.trim() : null;
      const haystack = [
        pppoe,
        sn,
        t.reporterName,
        String(t.ticketNumber),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let hit = false;
      for (const n of needles) {
        if (haystack.includes(n)) {
          hit = true;
          break;
        }
      }
      if (hit) {
        matched.push({
          id: t.id,
          ticketNumber: t.ticketNumber,
          title: t.title,
          status: t.status,
          reporterName: t.reporterName,
          reporterAddress: t.reporterAddress,
          pppoeAccount: pppoe,
          ontSerialNumber: sn,
        });
      }
      if (matched.length >= 10) break;
    }

    // Link matching tickets onto normalized CPE devices
    for (const dev of cpeDevices) {
      const devPppoe = dev.wan.pppoeUsername?.toLowerCase();
      const devSn = dev.serialNumber?.toLowerCase();
      dev.linkedTicket =
        matched.find(
          (m) =>
            (devPppoe && m.pppoeAccount?.toLowerCase() === devPppoe) ||
            (devSn && m.ontSerialNumber?.toLowerCase() === devSn)
        ) || null;
    }

    return matched;
  } catch {
    return [];
  }
}

export async function testGenieAcsConnection(override?: Partial<GenieAcsConfig>): Promise<{
  ok: boolean;
  status: GenieAcsConnectionStatus;
  latencyMs: number;
  sampleCount: number;
}> {
  const base = await getGenieAcsConfig();
  const config: GenieAcsConfig = {
    url: override?.url !== undefined ? validateGenieAcsUrl(override.url) : base.url,
    username: override?.username !== undefined ? override.username.trim() : base.username,
    password: override?.password !== undefined ? override.password : base.password,
    timeoutMs: override?.timeoutMs ?? base.timeoutMs,
  };

  const checkedAt = new Date().toISOString();
  if (!config.url) {
    return {
      ok: false,
      latencyMs: 0,
      sampleCount: 0,
      status: {
        configured: false,
        reachable: false,
        source: "unconfigured",
        endpointMasked: null,
        message: "URL server GenieACS NBI belum dikonfigurasi.",
        checkedAt,
      },
    };
  }

  const start = Date.now();
  try {
    const projection = encodeURIComponent("_id,_lastInform");
    const res = await fetch(`${config.url}/devices/?limit=1&projection=${projection}`, {
      method: "GET",
      headers: buildAuthHeaders(config),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: "no-store",
    });
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        sampleCount: 0,
        status: {
          configured: true,
          reachable: false,
          source: "genieacs",
          endpointMasked: maskEndpointUrl(config.url),
          message: `GenieACS merespons HTTP ${res.status}. Periksa kredensial NBI atau endpoint.`,
          checkedAt,
        },
      };
    }

    const body = await res.json();
    const list = Array.isArray(body) ? body : [];
    return {
      ok: true,
      latencyMs,
      sampleCount: list.length,
      status: {
        configured: true,
        reachable: true,
        source: "genieacs",
        endpointMasked: maskEndpointUrl(config.url),
        message: `Terhubung ke GenieACS NBI (${latencyMs} ms).`,
        checkedAt,
      },
    };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    return {
      ok: false,
      latencyMs,
      sampleCount: 0,
      status: {
        configured: true,
        reachable: false,
        source: "genieacs",
        endpointMasked: maskEndpointUrl(config.url),
        message: `Gagal menghubungi GenieACS: ${err?.name === "TimeoutError" ? "Waktu tunggu habis (timeout)" : err?.message || "Koneksi ditolak"}`,
        checkedAt,
      },
    };
  }
}

export async function lookupCpeDevices(
  rawQuery: string,
  mode: CpeSearchMode = "all",
  limit = 20
): Promise<CpeLookupResponse> {
  const query = rawQuery.trim();
  const config = await getGenieAcsConfig();
  const checkedAt = new Date().toISOString();

  if (!config.url) {
    const matchedTickets = query ? await findMatchingTickets(query, []) : [];
    return {
      query,
      mode,
      connection: {
        configured: false,
        reachable: false,
        source: "unconfigured",
        endpointMasked: null,
        message: "GenieACS belum dihubungkan. Masukkan URL server GenieACS NBI (port 7557) di Pengaturan Sistem untuk mengaktifkan pembacaan live redaman, SSID, perangkat terhubung, dan WAN.",
        checkedAt,
      },
      devices: [],
      matchedTickets,
    };
  }

  try {
    const boundedLimit = Math.min(30, Math.max(1, limit));
    const mongoQuery = query ? buildGenieAcsQuery(query, mode) : {};
    const url = `${config.url}/devices/?query=${encodeURIComponent(JSON.stringify(mongoQuery))}&limit=${boundedLimit}`;

    const res = await fetch(url, {
      method: "GET",
      headers: buildAuthHeaders(config),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: "no-store",
    });

    if (!res.ok) {
      const matchedTickets = query ? await findMatchingTickets(query, []) : [];
      return {
        query,
        mode,
        connection: {
          configured: true,
          reachable: false,
          source: "genieacs",
          endpointMasked: maskEndpointUrl(config.url),
          message: `GenieACS mengembalikan status HTTP ${res.status}.`,
          checkedAt,
        },
        devices: [],
        matchedTickets,
      };
    }

    const rawList = await res.json();
    const docs = Array.isArray(rawList) ? (rawList as Record<string, unknown>[]) : [];
    const devices = docs.map((doc) => normalizeGenieAcsDevice(doc));
    const matchedTickets = await findMatchingTickets(query, devices);

    return {
      query,
      mode,
      connection: {
        configured: true,
        reachable: true,
        source: "genieacs",
        endpointMasked: maskEndpointUrl(config.url),
        message: "Terhubung ke server GenieACS NBI.",
        checkedAt,
      },
      devices,
      matchedTickets,
    };
  } catch (err: any) {
    const matchedTickets = query ? await findMatchingTickets(query, []) : [];
    return {
      query,
      mode,
      connection: {
        configured: true,
        reachable: false,
        source: "genieacs",
        endpointMasked: maskEndpointUrl(config.url),
        message: `Server GenieACS belum terjangkau: ${err?.name === "TimeoutError" ? "Timeout koneksi" : err?.message || "Jaringan gagal"}`,
        checkedAt,
      },
      devices: [],
      matchedTickets,
    };
  }
}

export async function summonAndRefreshCpeDevice(deviceId: string): Promise<{
  refreshed: boolean;
  message: string;
  device: CpeDiagnosticDevice | null;
}> {
  const trimmedId = deviceId.trim();
  if (!trimmedId) throw new Error("ID perangkat CPE tidak valid");

  const config = await getGenieAcsConfig();
  if (!config.url) {
    throw new Error("Server GenieACS belum dikonfigurasi");
  }

  const headers = {
    ...buildAuthHeaders(config),
    "Content-Type": "application/json",
  };

  // Trigger connection_request refresh for optical, WAN, WLAN, and LAN Hosts trees
  const taskUrl = `${config.url}/devices/${encodeURIComponent(trimmedId)}/tasks?timeout=6000&connection_request`;
  let taskAccepted = false;
  try {
    const taskRes = await fetch(taskUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "getParameterValues",
        parameterNames: [
          "InternetGatewayDevice.DeviceInfo.",
          "InternetGatewayDevice.WANDevice.",
          "InternetGatewayDevice.X_ALU_OntOpticalParam.",
          "InternetGatewayDevice.LANDevice.1.WLANConfiguration.",
          "InternetGatewayDevice.LANDevice.1.Hosts.",
          "VirtualParameters.",
        ],
      }),
      signal: AbortSignal.timeout(Math.max(config.timeoutMs, 10000)),
      cache: "no-store",
    });
    taskAccepted = taskRes.status === 200 || taskRes.status === 202;
  } catch {
    // Even if active connection_request times out (e.g. NAT/offline), still fetch latest cached inform
  }

  const query = { _id: trimmedId };
  const devRes = await fetch(
    `${config.url}/devices/?query=${encodeURIComponent(JSON.stringify(query))}&limit=1`,
    {
      method: "GET",
      headers: buildAuthHeaders(config),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: "no-store",
    }
  );

  if (!devRes.ok) {
    throw new Error(`Gagal memuat data perangkat dari GenieACS (HTTP ${devRes.status})`);
  }

  const docs = await devRes.json();
  const rawDoc = Array.isArray(docs) && docs[0] ? (docs[0] as Record<string, unknown>) : null;
  if (!rawDoc) {
    return {
      refreshed: false,
      message: "Perangkat tidak ditemukan pada server GenieACS.",
      device: null,
    };
  }

  const device = normalizeGenieAcsDevice(rawDoc);
  await findMatchingTickets(device.wan.pppoeUsername || device.serialNumber || "", [device]);

  return {
    refreshed: taskAccepted,
    message: taskAccepted
      ? "Data ONT berhasil disinkronkan secara langsung dari perangkat."
      : "Perangkat sedang menunda Connection Request; menampilkan pembacaan inform terakhir.",
    device,
  };
}
