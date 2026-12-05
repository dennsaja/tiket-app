import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { errorResponse } from "@/lib/api/helpers";
import { createAuditLog, getClientIp } from "@/lib/audit";
import {
  clearOltCache,
  getOltDevices,
  sanitizeOltHost,
  saveOltDevices,
  testOltConnection,
  toPublicOltInfo,
} from "@/lib/olt-snmp/client";
import type { OltDeviceConfig } from "@/lib/olt-snmp/types";
import { z } from "zod";

const oidRegex = /^\.?(\d+\.)+\d+$/;

const customOidsSchema = z
  .object({
    onuNameOid: z.string().trim().regex(oidRegex, "OID Nama ONU tidak valid").optional().or(z.literal("")),
    onuSnOid: z.string().trim().regex(oidRegex, "OID SN/MAC ONU tidak valid").optional().or(z.literal("")),
    onuStatusOid: z.string().trim().regex(oidRegex, "OID Status ONU tidak valid").optional().or(z.literal("")),
    onuRxPowerOid: z.string().trim().regex(oidRegex, "OID RX Power tidak valid").optional().or(z.literal("")),
    onuTxPowerOid: z.string().trim().regex(oidRegex, "OID TX Power tidak valid").optional().or(z.literal("")),
    oltRxPowerOid: z.string().trim().regex(oidRegex, "OID OLT RX Power tidak valid").optional().or(z.literal("")),
    onuDistanceOid: z.string().trim().regex(oidRegex, "OID Jarak ONU tidak valid").optional().or(z.literal("")),
  })
  .optional();

const oltPayloadSchema = z.object({
  id: z.string().trim().optional(),
  name: z.string().trim().min(2, "Nama OLT minimal 2 karakter").max(100),
  host: z.string().trim().min(3, "IP / Hostname OLT wajib diisi").max(255),
  port: z.number().int().min(1).max(65535).default(161),
  snmpVersion: z.enum(["2c", "1"]).default("2c"),
  community: z.string().max(120).optional(),
  vendor: z
    .enum(["auto", "zte_gpon", "huawei_gpon", "ctc_epon", "vsol_epon", "vsol_gpon", "custom"])
    .default("auto"),
  timeoutMs: z.number().int().min(500).max(15000).default(3000),
  enabled: z.boolean().default(true),
  customOids: customOidsSchema,
});

function cleanCustomOids(raw?: Record<string, string | undefined>) {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const t = v?.trim().replace(/^\.+/, "");
    if (t) out[k] = t;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

// GET /api/admin/olt — List configured OLT SNMP hosts (community masked)
export async function GET(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden: Hanya NOC & Owner yang dapat mengelola OLT", 403);
  }

  const devices = await getOltDevices();
  return NextResponse.json(
    { olts: devices.map(toPublicOltInfo) },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

// POST /api/admin/olt — Add a new OLT SNMP target
export async function POST(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden: Hanya NOC & Owner", 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = oltPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  try {
    const host = sanitizeOltHost(parsed.data.host);
    const devices = await getOltDevices();
    const now = new Date().toISOString();

    const newOlt: OltDeviceConfig = {
      id: randomUUID(),
      name: parsed.data.name,
      host,
      port: parsed.data.port,
      snmpVersion: parsed.data.snmpVersion,
      community: parsed.data.community?.trim() || "public",
      vendor: parsed.data.vendor,
      timeoutMs: parsed.data.timeoutMs,
      enabled: parsed.data.enabled,
      customOids: cleanCustomOids(parsed.data.customOids as Record<string, string | undefined>),
      createdAt: now,
      updatedAt: now,
    };

    const next = [...devices, newOlt];
    await saveOltDevices(next);
    clearOltCache();

    await createAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "settings_updated",
      targetType: "olt_snmp",
      targetId: newOlt.id,
      metadata: { action: "olt_created", name: newOlt.name, host: newOlt.host, vendor: newOlt.vendor },
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return NextResponse.json({ olt: toPublicOltInfo(newOlt) }, { status: 201 });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal menambah OLT SNMP", 422);
  }
}

// PATCH /api/admin/olt — Update an existing OLT SNMP target
export async function PATCH(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden", 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = oltPayloadSchema.extend({ id: z.string().trim().min(1) }).safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  try {
    const host = sanitizeOltHost(parsed.data.host);
    const devices = await getOltDevices();
    const index = devices.findIndex((d) => d.id === parsed.data.id);
    if (index === -1) return errorResponse("Perangkat OLT tidak ditemukan", 404);

    const existing = devices[index];
    const updated: OltDeviceConfig = {
      ...existing,
      name: parsed.data.name,
      host,
      port: parsed.data.port,
      snmpVersion: parsed.data.snmpVersion,
      community:
        parsed.data.community !== undefined && parsed.data.community.trim().length > 0
          ? parsed.data.community.trim()
          : existing.community,
      vendor: parsed.data.vendor,
      timeoutMs: parsed.data.timeoutMs,
      enabled: parsed.data.enabled,
      customOids: cleanCustomOids(parsed.data.customOids as Record<string, string | undefined>),
      updatedAt: new Date().toISOString(),
    };

    const next = [...devices];
    next[index] = updated;
    await saveOltDevices(next);
    clearOltCache(updated.id);

    await createAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "settings_updated",
      targetType: "olt_snmp",
      targetId: updated.id,
      metadata: { action: "olt_updated", name: updated.name, host: updated.host, vendor: updated.vendor },
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return NextResponse.json({ olt: toPublicOltInfo(updated) });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal memperbarui OLT", 422);
  }
}

// PUT /api/admin/olt — Test SNMP connection to OLT
export async function PUT(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden", 403);
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  try {
    const status = await testOltConnection({
      id: typeof body.id === "string" ? body.id : undefined,
      name: typeof body.name === "string" ? body.name : undefined,
      host: String(body.host || ""),
      port: typeof body.port === "number" ? body.port : Number(body.port) || 161,
      snmpVersion: body.snmpVersion === "1" ? "1" : "2c",
      community: typeof body.community === "string" ? body.community : undefined,
      vendor: typeof body.vendor === "string" ? (body.vendor as any) : "auto",
      timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : 3000,
    });
    return NextResponse.json(status);
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal menguji koneksi SNMP OLT", 422);
  }
}

// DELETE /api/admin/olt?id=<oltId>
export async function DELETE(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden", 403);
  }

  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) return errorResponse("ID OLT wajib diisi", 400);

  const devices = await getOltDevices();
  const filtered = devices.filter((d) => d.id !== id);
  if (filtered.length === devices.length) {
    return errorResponse("OLT tidak ditemukan", 404);
  }

  await saveOltDevices(filtered);
  clearOltCache(id);

  await createAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    action: "settings_updated",
    targetType: "olt_snmp",
    targetId: id,
    metadata: { action: "olt_deleted" },
    ipAddress: getClientIp(req),
  }).catch(() => {});

  return NextResponse.json({ success: true });
}
