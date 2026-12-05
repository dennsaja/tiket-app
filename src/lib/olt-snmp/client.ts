import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { systemSettings, tickets } from "@/lib/db/schema";
import { desc, eq, isNull, sql } from "drizzle-orm";
import { classifyOpticalHealth } from "@/lib/genieacs/normalizer";
import { snmpGet, snmpWalk, type SnmpVarBind } from "./snmp-udp";
import {
  decodePonAndOnuIndex,
  detectVendorFromSysDescr,
  formatSerialOrMac,
  formatVarBindText,
  normalizeOltOpticalDbm,
  normalizeOnuStatus,
  resolveVendorOids,
  STANDARD_OIDS,
} from "./vendor-profiles";
import type {
  OltDeviceConfig,
  OltLookupResponse,
  OltOnuEntry,
  OltPublicInfo,
  OltSystemStatus,
} from "./types";

const OLT_SETTINGS_KEY = "olt_snmp_devices_v1";
const OLT_CACHE_TTL_MS = 25_000;

interface CachedOltSnapshot {
  fetchedAt: number;
  status: OltSystemStatus;
  onus: OltOnuEntry[];
}

const oltCache = new Map<string, CachedOltSnapshot>();

export function clearOltCache(oltId?: string) {
  if (oltId) oltCache.delete(oltId);
  else oltCache.clear();
}

export function sanitizeOltHost(rawHost: string): string {
  const trimmed = rawHost.trim();
  if (!trimmed) throw new Error("Alamat IP atau host OLT wajib diisi");
  if (/[\s/\\?#]/.test(trimmed) || trimmed.length > 255) {
    throw new Error("Format IP atau hostname OLT tidak valid (contoh: 10.10.10.2)");
  }
  return trimmed;
}

export async function getOltDevices(): Promise<OltDeviceConfig[]> {
  try {
    const row = await db.query.systemSettings.findFirst({
      where: eq(systemSettings.key, OLT_SETTINGS_KEY),
      columns: { value: true },
    });
    if (!row?.value) return [];
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return [];
    return parsed as OltDeviceConfig[];
  } catch {
    return [];
  }
}

export function toPublicOltInfo(olt: OltDeviceConfig): OltPublicInfo {
  return {
    id: olt.id,
    name: olt.name,
    host: olt.host,
    port: olt.port,
    snmpVersion: olt.snmpVersion,
    vendor: olt.vendor,
    timeoutMs: olt.timeoutMs,
    enabled: olt.enabled,
    communityConfigured: Boolean(olt.community && olt.community.length > 0),
    customOids: olt.customOids,
  };
}

export async function saveOltDevices(devices: OltDeviceConfig[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${OLT_SETTINGS_KEY}))`);
    await tx
      .insert(systemSettings)
      .values({
        id: randomUUID(),
        key: OLT_SETTINGS_KEY,
        value: JSON.stringify(devices),
        description: "OLT SNMP monitoring & optical lookup targets",
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value: JSON.stringify(devices), updatedAt: new Date() },
      });
  });
}

export async function testOltConnection(config: {
  id?: string;
  name?: string;
  host: string;
  port?: number;
  snmpVersion?: "2c" | "1";
  community?: string;
  vendor?: OltDeviceConfig["vendor"];
  timeoutMs?: number;
}): Promise<OltSystemStatus> {
  const host = sanitizeOltHost(config.host);
  const port = config.port ?? 161;
  const version = config.snmpVersion ?? "2c";
  const timeoutMs = config.timeoutMs ?? 3000;

  let community = config.community ?? "";
  if (!community && config.id) {
    const existing = (await getOltDevices()).find((d) => d.id === config.id);
    if (existing) community = existing.community;
  }
  if (!community) community = "public";

  const started = Date.now();
  try {
    const vbs = await snmpGet(
      { host, port, community, version, timeoutMs, retries: 1 },
      [STANDARD_OIDS.sysDescr, STANDARD_OIDS.sysUpTime, STANDARD_OIDS.sysName]
    );
    const latencyMs = Date.now() - started;

    const sysDescrVb = vbs.find((v) => v.oid === STANDARD_OIDS.sysDescr);
    const sysUpTimeVb = vbs.find((v) => v.oid === STANDARD_OIDS.sysUpTime);
    const sysNameVb = vbs.find((v) => v.oid === STANDARD_OIDS.sysName);

    const sysDescr = sysDescrVb ? formatVarBindText(sysDescrVb) : null;
    const sysName = sysNameVb ? formatVarBindText(sysNameVb) : null;
    const uptimeSeconds =
      typeof sysUpTimeVb?.value === "number" ? Math.floor(sysUpTimeVb.value / 100) : null;

    const detectedVendor =
      config.vendor && config.vendor !== "auto" ? config.vendor : detectVendorFromSysDescr(sysDescr);

    return {
      oltId: config.id || "test",
      oltName: config.name || sysName || host,
      host,
      reachable: true,
      latencyMs,
      sysName,
      sysDescr,
      uptimeSeconds,
      detectedVendor,
      onuCount: 0,
      message: `SNMP OLT merespons (${latencyMs} ms)${sysName ? ` · ${sysName}` : ""}.`,
    };
  } catch (err: any) {
    return {
      oltId: config.id || "test",
      oltName: config.name || host,
      host,
      reachable: false,
      latencyMs: Date.now() - started,
      sysName: null,
      sysDescr: null,
      uptimeSeconds: null,
      detectedVendor: config.vendor || "auto",
      onuCount: 0,
      message: err?.message || `Gagal menghubungi OLT ${host}:${port} via SNMP`,
    };
  }
}

function indexTableBySuffix(baseOid: string | undefined, vbs: SnmpVarBind[]): Map<string, SnmpVarBind> {
  const map = new Map<string, SnmpVarBind>();
  if (!baseOid) return map;
  const prefix = `${baseOid.replace(/^\.+/, "")}.`;
  for (const vb of vbs) {
    const suffix = vb.oid.startsWith(prefix) ? vb.oid.slice(prefix.length) : vb.oid;
    map.set(suffix, vb);
  }
  return map;
}

async function safeWalk(
  opts: { host: string; port: number; community: string; version: "2c" | "1"; timeoutMs: number },
  oid: string | undefined,
  maxItems = 800
): Promise<SnmpVarBind[]> {
  if (!oid || !oid.trim()) return [];
  try {
    return await snmpWalk(opts, oid.trim(), maxItems);
  } catch {
    return [];
  }
}

async function fetchSingleOltSnapshot(
  olt: OltDeviceConfig,
  forceRefresh = false
): Promise<CachedOltSnapshot> {
  const cached = oltCache.get(olt.id);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < OLT_CACHE_TTL_MS) {
    return cached;
  }

  const started = Date.now();
  const snmpOpts = {
    host: olt.host,
    port: olt.port,
    community: olt.community || "public",
    version: olt.snmpVersion || ("2c" as const),
    timeoutMs: Math.min(10000, Math.max(1000, olt.timeoutMs || 3000)),
  };

  let sysDescr: string | null = null;
  let sysName: string | null = null;
  let uptimeSeconds: number | null = null;

  try {
    const sysVbs = await snmpGet(snmpOpts, [
      STANDARD_OIDS.sysDescr,
      STANDARD_OIDS.sysUpTime,
      STANDARD_OIDS.sysName,
    ]);
    sysDescr = sysVbs[0] ? formatVarBindText(sysVbs[0]) : null;
    uptimeSeconds = typeof sysVbs[1]?.value === "number" ? Math.floor(sysVbs[1].value / 100) : null;
    sysName = sysVbs[2] ? formatVarBindText(sysVbs[2]) : null;
  } catch (err: any) {
    const failSnapshot: CachedOltSnapshot = {
      fetchedAt: Date.now(),
      status: {
        oltId: olt.id,
        oltName: olt.name,
        host: olt.host,
        reachable: false,
        latencyMs: Date.now() - started,
        sysName: null,
        sysDescr: null,
        uptimeSeconds: null,
        detectedVendor: olt.vendor,
        onuCount: 0,
        message: err?.message || `OLT ${olt.host} tidak merespons SNMP`,
      },
      onus: [],
    };
    return failSnapshot;
  }

  const resolvedOids = resolveVendorOids(olt.vendor, sysDescr, olt.customOids);
  const detectedVendor = resolvedOids.profile;

  const [
    ifDescrVbs,
    nameVbs,
    snVbs,
    macVbs,
    statusVbs,
    rxVbs,
    txVbs,
    oltRxVbs,
    distVbs,
    causeVbs,
  ] = await Promise.all([
    safeWalk(snmpOpts, STANDARD_OIDS.ifDescr, 250),
    safeWalk(snmpOpts, resolvedOids.onuNameOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuSnOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuMacOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuStatusOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuRxPowerOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuTxPowerOid, 600),
    safeWalk(snmpOpts, resolvedOids.oltRxPowerOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuDistanceOid, 600),
    safeWalk(snmpOpts, resolvedOids.onuLastDownCauseOid, 600),
  ]);

  const ifDescrMap = new Map<string, string>();
  const ifPrefix = `${STANDARD_OIDS.ifDescr}.`;
  for (const vb of ifDescrVbs) {
    const idx = vb.oid.startsWith(ifPrefix) ? vb.oid.slice(ifPrefix.length) : vb.oid;
    const text = formatVarBindText(vb);
    if (text) ifDescrMap.set(idx, text);
  }

  const nameMap = indexTableBySuffix(resolvedOids.onuNameOid, nameVbs);
  const snMap = indexTableBySuffix(resolvedOids.onuSnOid, snVbs);
  const macMap = indexTableBySuffix(resolvedOids.onuMacOid, macVbs);
  const statusMap = indexTableBySuffix(resolvedOids.onuStatusOid, statusVbs);
  const rxMap = indexTableBySuffix(resolvedOids.onuRxPowerOid, rxVbs);
  const txMap = indexTableBySuffix(resolvedOids.onuTxPowerOid, txVbs);
  const oltRxMap = indexTableBySuffix(resolvedOids.oltRxPowerOid, oltRxVbs);
  const distMap = indexTableBySuffix(resolvedOids.onuDistanceOid, distVbs);
  const causeMap = indexTableBySuffix(resolvedOids.onuLastDownCauseOid, causeVbs);

  const allIndices = new Set<string>([
    ...nameMap.keys(),
    ...snMap.keys(),
    ...macMap.keys(),
    ...statusMap.keys(),
    ...rxMap.keys(),
  ]);

  const onus: OltOnuEntry[] = [];
  for (const suffix of allIndices) {
    const { ponPort, onuId } = decodePonAndOnuIndex(suffix, ifDescrMap, detectedVendor);
    const nameVb = nameMap.get(suffix);
    const snVb = snMap.get(suffix);
    const macVb = macMap.get(suffix);
    const statusVb = statusMap.get(suffix);
    const rxVb = rxMap.get(suffix);
    const txVb = txMap.get(suffix);
    const oltRxVb = oltRxMap.get(suffix);
    const distVb = distMap.get(suffix);
    const causeVb = causeMap.get(suffix);

    const { status, raw: statusRaw } = normalizeOnuStatus(statusVb, detectedVendor);
    const rxPowerDbm = rxVb ? normalizeOltOpticalDbm(rxVb, detectedVendor, "ont_rx") : null;
    const txPowerDbm = txVb ? normalizeOltOpticalDbm(txVb, detectedVendor, "ont_tx") : null;
    const oltRxPowerDbm = oltRxVb ? normalizeOltOpticalDbm(oltRxVb, detectedVendor, "olt_rx") : null;
    const distanceMeters =
      distVb && typeof distVb.value === "number" && distVb.value >= 0 && distVb.value < 100000
        ? Math.round(distVb.value)
        : null;
    const lastDownCause = causeVb ? formatVarBindText(causeVb) : null;

    const effectiveRx = rxPowerDbm ?? oltRxPowerDbm;
    const { health, healthLabel } = classifyOpticalHealth(effectiveRx);

    onus.push({
      index: suffix,
      oltId: olt.id,
      oltName: olt.name,
      ponPort,
      onuId,
      name: nameVb ? formatVarBindText(nameVb) : null,
      serialNumber: snVb ? formatSerialOrMac(snVb, "sn") : null,
      macAddress: macVb ? formatSerialOrMac(macVb, "mac") : null,
      status,
      statusRaw,
      rxPowerDbm,
      txPowerDbm,
      oltRxPowerDbm,
      distanceMeters,
      lastDownCause,
      health,
      healthLabel,
    });
  }

  onus.sort((a, b) => {
    const portCmp = a.ponPort.localeCompare(b.ponPort, undefined, { numeric: true });
    if (portCmp !== 0) return portCmp;
    return a.onuId.localeCompare(b.onuId, undefined, { numeric: true });
  });

  const snapshot: CachedOltSnapshot = {
    fetchedAt: Date.now(),
    status: {
      oltId: olt.id,
      oltName: olt.name,
      host: olt.host,
      reachable: true,
      latencyMs: Date.now() - started,
      sysName,
      sysDescr,
      uptimeSeconds,
      detectedVendor,
      onuCount: onus.length,
      message: `Terhubung (${onus.length} ONU terbaca · ${Date.now() - started} ms).`,
    },
    onus,
  };

  oltCache.set(olt.id, snapshot);
  return snapshot;
}

async function resolveExtraNeedlesFromTickets(rawQuery: string): Promise<{
  needles: string[];
  hint: string | null;
}> {
  const q = rawQuery.trim().toLowerCase();
  if (!q || q.length < 2) return { needles: [], hint: null };
  const needles = [q];
  let hint: string | null = null;

  try {
    const recent = await db.query.tickets.findMany({
      where: isNull(tickets.deletedAt),
      columns: { reporterName: true, specData: true },
      orderBy: [desc(tickets.updatedAt)],
      limit: 200,
    });
    for (const t of recent) {
      const spec = (t.specData && typeof t.specData === "object" ? t.specData : {}) as Record<string, unknown>;
      const pppoe = typeof spec.pppoeAccount === "string" ? spec.pppoeAccount.trim() : "";
      const sn = typeof spec.ontSerialNumber === "string" ? spec.ontSerialNumber.trim() : "";
      const name = (t.reporterName || "").trim();
      if (
        (pppoe && pppoe.toLowerCase().includes(q)) ||
        (name && name.toLowerCase().includes(q)) ||
        (sn && sn.toLowerCase().includes(q))
      ) {
        if (sn && !needles.includes(sn.toLowerCase())) {
          needles.push(sn.toLowerCase());
          hint = `Dicocokkan dengan SN ONT tiket: ${sn}`;
        }
        if (name && !needles.includes(name.toLowerCase())) {
          needles.push(name.toLowerCase());
        }
      }
    }
  } catch {}

  return { needles, hint };
}

export async function lookupOltOnus(
  rawQuery: string,
  oltIdFilter = "all",
  forceRefresh = false
): Promise<OltLookupResponse> {
  const query = rawQuery.trim();
  const checkedAt = new Date().toISOString();
  const allOlts = await getOltDevices();
  const publicOlts = allOlts.map(toPublicOltInfo);
  const activeOlts = allOlts.filter(
    (d) => d.enabled && (oltIdFilter === "all" || !oltIdFilter || d.id === oltIdFilter)
  );

  if (allOlts.length === 0) {
    return {
      query,
      oltId: oltIdFilter,
      configured: false,
      olts: [],
      systemStatuses: [],
      onus: [],
      matchedHint: null,
      checkedAt,
    };
  }

  const snapshots = await Promise.all(
    activeOlts.map((olt) => fetchSingleOltSnapshot(olt, forceRefresh))
  );

  const systemStatuses = snapshots.map((s) => s.status);
  let onus = snapshots.flatMap((s) => s.onus);
  let matchedHint: string | null = null;

  if (query) {
    const { needles, hint } = await resolveExtraNeedlesFromTickets(query);
    matchedHint = hint;
    onus = onus.filter((onu) => {
      const hay = [
        onu.name,
        onu.serialNumber,
        onu.macAddress,
        onu.ponPort,
        onu.onuId,
        onu.oltName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return needles.some((n) => hay.includes(n));
    });
  }

  return {
    query,
    oltId: oltIdFilter,
    configured: true,
    olts: publicOlts,
    systemStatuses,
    onus: onus.slice(0, 80),
    matchedHint,
    checkedAt,
  };
}
