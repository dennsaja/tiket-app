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

export type CpeActionType = "reboot" | "edit_wan" | "add_wan" | "edit_ssid" | "add_ssid";

export interface CpeActionPayload {
  // WAN fields
  interfacePath?: string;
  wanMode?: "PPPoE" | "IPoE" | "Bridge";
  pppoeUsername?: string;
  pppoePassword?: string;
  vlanId?: number | null;
  enabled?: boolean;
  natEnabled?: boolean;
  serviceList?: string;
  // SSID fields
  ssidIndex?: number;
  ssid?: string;
  wlanPassword?: string;
  band?: "2.4GHz" | "5GHz";
  channel?: string;
}

async function fetchRawGenieAcsDevice(config: GenieAcsConfig, deviceId: string): Promise<Record<string, unknown> | null> {
  const query = { _id: deviceId };
  const res = await fetch(
    `${config.url}/devices/?query=${encodeURIComponent(JSON.stringify(query))}&limit=1`,
    {
      method: "GET",
      headers: buildAuthHeaders(config),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: "no-store",
    }
  );
  if (!res.ok) return null;
  const docs = await res.json();
  return Array.isArray(docs) && docs[0] ? (docs[0] as Record<string, unknown>) : null;
}

async function postGenieAcsTask(
  config: GenieAcsConfig,
  deviceId: string,
  taskBody: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  const res = await fetch(
    `${config.url}/devices/${encodeURIComponent(deviceId)}/tasks?timeout=8000&connection_request`,
    {
      method: "POST",
      headers: {
        ...buildAuthHeaders(config),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(taskBody),
      signal: AbortSignal.timeout(Math.max(config.timeoutMs, 12000)),
      cache: "no-store",
    }
  );
  const text = await res.text().catch(() => "");
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

function resolveVlanParamSuffix(rawObj: Record<string, unknown> | null, manufacturer: string): string {
  if (rawObj) {
    if ("X_HW_VLAN" in rawObj) return "X_HW_VLAN";
    if ("X_ZTE-COM_VLANID" in rawObj) return "X_ZTE-COM_VLANID";
    if ("VLANID" in rawObj) return "VLANID";
    if ("X_CT-COM_WANGponLinkConfig" in rawObj) return "X_CT-COM_WANGponLinkConfig.VLANIDMark";
  }
  const lower = manufacturer.toLowerCase();
  if (lower.includes("huawei")) return "X_HW_VLAN";
  if (lower.includes("zte")) return "X_ZTE-COM_VLANID";
  return "X_HW_VLAN";
}

function getByPathRaw(root: Record<string, unknown>, dotPath: string): Record<string, unknown> | null {
  let cursor: unknown = root;
  for (const part of dotPath.split(".")) {
    if (!cursor || typeof cursor !== "object") return null;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor && typeof cursor === "object" ? (cursor as Record<string, unknown>) : null;
}

export async function executeCpeAction(
  deviceId: string,
  action: CpeActionType,
  payload: CpeActionPayload = {}
): Promise<{
  executed: boolean;
  queued: boolean;
  message: string;
  device: CpeDiagnosticDevice | null;
}> {
  const trimmedId = deviceId.trim();
  if (!trimmedId) throw new Error("ID perangkat CPE tidak valid");

  const config = await getGenieAcsConfig();
  if (!config.url) {
    throw new Error("Server GenieACS belum dikonfigurasi");
  }

  const rawDoc = await fetchRawGenieAcsDevice(config, trimmedId);
  if (!rawDoc) {
    throw new Error("Perangkat ONT tidak ditemukan pada GenieACS");
  }

  const manufacturer = String((rawDoc._deviceId as any)?._Manufacturer || "");
  let taskResult: { status: number; body: any };
  let actionLabel = "Perintah";

  if (action === "reboot") {
    actionLabel = "Reboot ONT";
    taskResult = await postGenieAcsTask(config, trimmedId, { name: "reboot" });
    if (taskResult.status >= 400) {
      throw new Error(`GenieACS menolak perintah reboot (HTTP ${taskResult.status})`);
    }
    const immediate = taskResult.status === 200;
    return {
      executed: immediate,
      queued: !immediate,
      message: immediate
        ? "Perintah Reboot ONT langsung diterima oleh perangkat. ONT akan online kembali dalam 1–2 menit."
        : "Perintah Reboot ONT diantrekan dan akan berjalan saat perangkat melakukan Inform/Connection Request.",
      device: normalizeGenieAcsDevice(rawDoc),
    };
  }

  if (action === "edit_ssid" || action === "add_ssid") {
    const ssidName = payload.ssid?.trim();
    if (!ssidName) throw new Error("Nama SSID tidak boleh kosong");
    const wlanPass = payload.wlanPassword?.trim();
    if (wlanPass && (wlanPass.length < 8 || wlanPass.length > 63)) {
      throw new Error("Password WiFi harus 8–63 karakter");
    }

    const wlanRoot = (rawDoc.InternetGatewayDevice as any)?.LANDevice?.["1"]?.WLANConfiguration as
      | Record<string, any>
      | undefined;

    let targetIndex = payload.ssidIndex;
    let createdObject = false;

    if (action === "add_ssid") {
      if (!targetIndex) {
        const preferredRange = payload.band === "5GHz" ? [5, 6, 7, 8, 2, 3, 4] : [2, 3, 4, 1, 5, 6, 7, 8];
        if (wlanRoot) {
          // Pick an existing slot that is currently disabled or unused first
          const disabledSlot = preferredRange.find((idx) => {
            const node = wlanRoot[String(idx)];
            if (!node || typeof node !== "object") return false;
            const en = node.Enable?._value;
            return en === false || en === 0 || en === "0";
          });
          targetIndex =
            disabledSlot ??
            preferredRange.find((idx) => !(String(idx) in wlanRoot)) ??
            2;
        } else {
          targetIndex = payload.band === "5GHz" ? 5 : 2;
        }
      }

      if (!wlanRoot || !(String(targetIndex) in wlanRoot)) {
        const addRes = await postGenieAcsTask(config, trimmedId, {
          name: "addObject",
          objectName: "InternetGatewayDevice.LANDevice.1.WLANConfiguration",
        });
        if (addRes.status < 400) {
          createdObject = true;
          const refreshedDoc = await fetchRawGenieAcsDevice(config, trimmedId);
          const newWlanRoot = (refreshedDoc?.InternetGatewayDevice as any)?.LANDevice?.["1"]?.WLANConfiguration;
          if (newWlanRoot && typeof newWlanRoot === "object") {
            const nums = Object.keys(newWlanRoot)
              .filter((k) => /^\d+$/.test(k))
              .map(Number)
              .sort((a, b) => b - a);
            if (nums.length > 0 && !wlanRoot?.[String(nums[0])]) {
              targetIndex = nums[0];
            }
          }
        }
      }
      actionLabel = `Tambah SSID (Slot ${targetIndex})`;
    } else {
      targetIndex = targetIndex || 1;
      actionLabel = `Edit SSID (Slot ${targetIndex})`;
    }

    const prefix = `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${targetIndex}`;
    const enabled = payload.enabled ?? true;
    const parameterValues: Array<[string, unknown, string]> = [
      [`${prefix}.Enable`, enabled, "xsd:boolean"],
      [`${prefix}.SSID`, ssidName, "xsd:string"],
    ];

    if (wlanPass) {
      parameterValues.push(
        [`${prefix}.PreSharedKey.1.KeyPassphrase`, wlanPass, "xsd:string"],
        [`${prefix}.KeyPassphrase`, wlanPass, "xsd:string"]
      );
    }

    if (payload.channel) {
      const chTrim = payload.channel.trim();
      if (/^auto$/i.test(chTrim)) {
        parameterValues.push([`${prefix}.AutoChannelEnable`, true, "xsd:boolean"]);
      } else if (/^\d+$/.test(chTrim)) {
        parameterValues.push(
          [`${prefix}.AutoChannelEnable`, false, "xsd:boolean"],
          [`${prefix}.Channel`, Number(chTrim), "xsd:unsignedInt"]
        );
      }
    }

    taskResult = await postGenieAcsTask(config, trimmedId, {
      name: "setParameterValues",
      parameterValues,
    });
    if (taskResult.status >= 400) {
      throw new Error(`GenieACS menolak perubahan SSID (HTTP ${taskResult.status})`);
    }

    await postGenieAcsTask(config, trimmedId, {
      name: "getParameterValues",
      parameterNames: ["InternetGatewayDevice.LANDevice.1.WLANConfiguration."],
    }).catch(() => null);

    const updatedRaw = (await fetchRawGenieAcsDevice(config, trimmedId)) || rawDoc;
    const normalized = normalizeGenieAcsDevice(updatedRaw);
    await findMatchingTickets(normalized.wan.pppoeUsername || normalized.serialNumber || "", [normalized]);
    const immediate = taskResult.status === 200;

    return {
      executed: immediate,
      queued: !immediate,
      message: immediate
        ? `${actionLabel}${createdObject ? " (instance baru dibuat)" : ""} berhasil diterapkan ke ONT.`
        : `${actionLabel} diantrekan dan akan diterapkan saat ONT terhubung.`,
      device: normalized,
    };
  }

  if (action === "edit_wan") {
    const normalizedBefore = normalizeGenieAcsDevice(rawDoc);
    const targetIface =
      (payload.interfacePath
        ? normalizedBefore.wan.interfaces.find((i) => i.path === payload.interfacePath)
        : null) ||
      normalizedBefore.wan.interfaces.find((i) => i.pppoeUsername) ||
      normalizedBefore.wan.interfaces[0];

    const ifacePath =
      payload.interfacePath?.trim() ||
      targetIface?.path ||
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1";

    const isPpp = ifacePath.includes("WANPPPConnection");
    const rawObj = getByPathRaw(rawDoc, ifacePath);
    const vlanSuffix = resolveVlanParamSuffix(rawObj, manufacturer);

    const parameterValues: Array<[string, unknown, string]> = [];
    if (typeof payload.enabled === "boolean") {
      parameterValues.push([`${ifacePath}.Enable`, payload.enabled, "xsd:boolean"]);
    }
    if (payload.wanMode === "Bridge") {
      parameterValues.push([
        `${ifacePath}.ConnectionType`,
        isPpp ? "PPPoE_Bridged" : "IP_Bridged",
        "xsd:string",
      ]);
    } else if (payload.wanMode === "PPPoE" || payload.wanMode === "IPoE") {
      parameterValues.push([`${ifacePath}.ConnectionType`, "IP_Routed", "xsd:string"]);
    }
    if (isPpp && payload.pppoeUsername !== undefined && payload.pppoeUsername.trim()) {
      parameterValues.push([`${ifacePath}.Username`, payload.pppoeUsername.trim(), "xsd:string"]);
    }
    if (isPpp && payload.pppoePassword !== undefined && payload.pppoePassword.trim()) {
      parameterValues.push([`${ifacePath}.Password`, payload.pppoePassword.trim(), "xsd:string"]);
    }
    if (typeof payload.vlanId === "number" && Number.isFinite(payload.vlanId) && payload.vlanId >= 1 && payload.vlanId <= 4094) {
      parameterValues.push([`${ifacePath}.${vlanSuffix}`, payload.vlanId, "xsd:unsignedInt"]);
    }
    if (typeof payload.natEnabled === "boolean") {
      parameterValues.push([`${ifacePath}.NATEnabled`, payload.natEnabled, "xsd:boolean"]);
    }

    if (parameterValues.length === 0) {
      throw new Error("Tidak ada parameter WAN yang diubah");
    }

    actionLabel = "Edit Parameter WAN";
    taskResult = await postGenieAcsTask(config, trimmedId, {
      name: "setParameterValues",
      parameterValues,
    });
    if (taskResult.status >= 400) {
      throw new Error(`GenieACS menolak perubahan WAN (HTTP ${taskResult.status})`);
    }

    await postGenieAcsTask(config, trimmedId, {
      name: "getParameterValues",
      parameterNames: ["InternetGatewayDevice.WANDevice."],
    }).catch(() => null);

    const updatedRaw = (await fetchRawGenieAcsDevice(config, trimmedId)) || rawDoc;
    const normalized = normalizeGenieAcsDevice(updatedRaw);
    await findMatchingTickets(normalized.wan.pppoeUsername || normalized.serialNumber || "", [normalized]);
    const immediate = taskResult.status === 200;

    return {
      executed: immediate,
      queued: !immediate,
      message: immediate
        ? "Parameter WAN berhasil diperbarui pada ONT."
        : "Perubahan WAN diantrekan dan akan diterapkan saat ONT melakukan Connection Request.",
      device: normalized,
    };
  }

  // action === "add_wan"
  const wanMode = payload.wanMode || "PPPoE";
  if (wanMode === "PPPoE" && !payload.pppoeUsername?.trim()) {
    throw new Error("Username PPPoE wajib diisi untuk WAN PPPoE baru");
  }

  const wanRoot = (rawDoc.InternetGatewayDevice as any)?.WANDevice?.["1"]?.WANConnectionDevice as
    | Record<string, any>
    | undefined;
  const existingConnNums = new Set(
    Object.keys(wanRoot || {}).filter((k) => /^\d+$/.test(k))
  );

  // Create new WANConnectionDevice instance on WANDevice.1
  const addConnRes = await postGenieAcsTask(config, trimmedId, {
    name: "addObject",
    objectName: "InternetGatewayDevice.WANDevice.1.WANConnectionDevice",
  });
  if (addConnRes.status >= 400) {
    throw new Error(`Gagal menambah WANConnectionDevice di ONT (HTTP ${addConnRes.status})`);
  }

  const afterConnDoc = await fetchRawGenieAcsDevice(config, trimmedId);
  const newWanRoot = (afterConnDoc?.InternetGatewayDevice as any)?.WANDevice?.["1"]?.WANConnectionDevice as
    | Record<string, any>
    | undefined;
  const allConnNums = Object.keys(newWanRoot || {})
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b));
  const newConnIdx =
    allConnNums.find((k) => !existingConnNums.has(k)) ||
    allConnNums[allConnNums.length - 1] ||
    String(existingConnNums.size + 1);

  const subTreeName = wanMode === "PPPoE" ? "WANPPPConnection" : "WANIPConnection";
  const addSubRes = await postGenieAcsTask(config, trimmedId, {
    name: "addObject",
    objectName: `InternetGatewayDevice.WANDevice.1.WANConnectionDevice.${newConnIdx}.${subTreeName}`,
  });
  if (addSubRes.status >= 400) {
    throw new Error(`Gagal membuat interface ${subTreeName} baru (HTTP ${addSubRes.status})`);
  }

  const targetPath = `InternetGatewayDevice.WANDevice.1.WANConnectionDevice.${newConnIdx}.${subTreeName}.1`;
  const vlanSuffix = resolveVlanParamSuffix(null, manufacturer);
  const parameterValues: Array<[string, unknown, string]> = [
    [`${targetPath}.Enable`, payload.enabled ?? true, "xsd:boolean"],
    [
      `${targetPath}.ConnectionType`,
      wanMode === "Bridge" ? "IP_Bridged" : "IP_Routed",
      "xsd:string",
    ],
  ];

  if (wanMode === "PPPoE") {
    parameterValues.push([`${targetPath}.Username`, payload.pppoeUsername!.trim(), "xsd:string"]);
    if (payload.pppoePassword?.trim()) {
      parameterValues.push([`${targetPath}.Password`, payload.pppoePassword.trim(), "xsd:string"]);
    }
  } else if (wanMode === "IPoE") {
    parameterValues.push([`${targetPath}.AddressingType`, "DHCP", "xsd:string"]);
  }

  if (typeof payload.vlanId === "number" && payload.vlanId >= 1 && payload.vlanId <= 4094) {
    parameterValues.push([`${targetPath}.${vlanSuffix}`, payload.vlanId, "xsd:unsignedInt"]);
  }
  if (wanMode !== "Bridge") {
    parameterValues.push([`${targetPath}.NATEnabled`, payload.natEnabled ?? true, "xsd:boolean"]);
  }
  if (payload.serviceList?.trim()) {
    parameterValues.push([`${targetPath}.X_HW_SERVICELIST`, payload.serviceList.trim(), "xsd:string"]);
  }

  taskResult = await postGenieAcsTask(config, trimmedId, {
    name: "setParameterValues",
    parameterValues,
  });
  if (taskResult.status >= 400) {
    throw new Error(`GenieACS menolak konfigurasi WAN baru (HTTP ${taskResult.status})`);
  }

  await postGenieAcsTask(config, trimmedId, {
    name: "getParameterValues",
    parameterNames: ["InternetGatewayDevice.WANDevice."],
  }).catch(() => null);

  const finalDoc = (await fetchRawGenieAcsDevice(config, trimmedId)) || rawDoc;
  const normalized = normalizeGenieAcsDevice(finalDoc);
  await findMatchingTickets(normalized.wan.pppoeUsername || normalized.serialNumber || "", [normalized]);
  const immediate = taskResult.status === 200;

  return {
    executed: immediate,
    queued: !immediate,
    message: immediate
      ? `Interface WAN baru (${wanMode}${payload.vlanId ? ` · VLAN ${payload.vlanId}` : ""}) berhasil ditambahkan ke ONT.`
      : `Penambahan interface WAN baru (${wanMode}) diantrekan ke ONT.`,
    device: normalized,
  };
}
