import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getAuthUser } from "@/lib/auth/get-user";
import { db } from "@/lib/db";
import { systemSettings, users } from "@/lib/db/schema";
import { applicationRoot } from "@/lib/runtime/paths";
import { createAuditLog, getClientIp } from "@/lib/audit";
import { rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { appIconPresetEnum, defaultMobileConfig, type AppIconPreset } from "@/lib/mobile-console/config";
import { emptyConsoleState, type MobileConsoleState } from "@/lib/mobile-console/config";
import { notificationBus } from "@/lib/notifications/bus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ICON_SETTING_KEY = "android_custom_icon_v1";
const CONFIG_KEY = "android_remote_config_v1";
const MAX_ICON_BYTES = 512 * 1024; // 512 KB

export interface StoredMobileIconMeta {
  fileName: string;
  mimeType: string;
  updatedAt: string;
  updatedBy: string;
}

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/webp": "webp",
  "image/jpeg": "jpg",
};

function iconDir() {
  return path.join(applicationRoot(), "uploads", "mobile-icons");
}

async function nocOrOwner(req: NextRequest) {
  const identity = await getAuthUser(req);
  if (!identity) return null;
  const user = await db.query.users.findFirst({ where: eq(users.id, identity.id) });
  return user?.isActive && !user.deletedAt && ["noc", "owner"].includes(user.role) ? user : null;
}

async function readIconMeta(): Promise<StoredMobileIconMeta | null> {
  const row = await db.query.systemSettings.findFirst({ where: eq(systemSettings.key, ICON_SETTING_KEY) });
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as StoredMobileIconMeta;
  } catch {
    return null;
  }
}

async function syncIconToRemoteConfig(
  actorName: string,
  updates: { customIconUpdatedAt?: string; appIconPreset?: AppIconPreset },
  noteText: string
) {
  const row = await db.query.systemSettings.findFirst({ where: eq(systemSettings.key, CONFIG_KEY) });
  const state: MobileConsoleState = row?.value ? JSON.parse(row.value) : emptyConsoleState();
  const nextDraft = {
    ...defaultMobileConfig,
    ...state.draft,
    ...(updates.customIconUpdatedAt !== undefined ? { customIconUpdatedAt: updates.customIconUpdatedAt } : {}),
    ...(updates.appIconPreset !== undefined ? { appIconPreset: updates.appIconPreset } : {}),
  };
  const nextVersion = state.revision + 1;
  const release = {
    version: nextVersion,
    publishedAt: new Date().toISOString(),
    publishedBy: actorName,
    note: noteText,
    config: nextDraft,
  };
  state.draft = nextDraft;
  state.published = release;
  state.history = [release, ...state.history].slice(0, 20);
  state.revision = nextVersion;

  await db
    .insert(systemSettings)
    .values({ key: CONFIG_KEY, value: JSON.stringify(state), description: "Android remote configuration and release history" })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value: JSON.stringify(state), updatedAt: new Date() },
    });

  notificationBus.emitMobileConfig(release.version);
  return { state, release };
}

export async function GET(req: NextRequest) {
  try {
    if (!(await nocOrOwner(req))) {
      return NextResponse.json({ error: "Khusus NOC / Owner" }, { status: 403 });
    }
    const meta = await readIconMeta();
    const configRow = await db.query.systemSettings.findFirst({ where: eq(systemSettings.key, CONFIG_KEY) });
    const state: MobileConsoleState = configRow?.value ? JSON.parse(configRow.value) : emptyConsoleState();
    const activePreset = state.published?.config?.appIconPreset ?? state.draft.appIconPreset ?? "default";
    return NextResponse.json({
      hasCustomImage: Boolean(meta),
      customIconUrl: meta ? `/api/mobile/icon?v=${encodeURIComponent(meta.updatedAt)}` : null,
      updatedAt: meta?.updatedAt ?? null,
      updatedBy: meta?.updatedBy ?? null,
      appIconPreset: activePreset,
    });
  } catch {
    return NextResponse.json({ error: "Gagal memuat konfigurasi icon" }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await nocOrOwner(req);
    if (!actor) return NextResponse.json({ error: "Khusus NOC / Owner" }, { status: 403 });
    const limit = rateLimit(`mobile_icon:${actor.id}`, { windowMs: 60000, max: 15 });
    if (!limit.success) return rateLimitResponse(limit.reset);

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await req.json().catch(() => null);
      const parsed = appIconPresetEnum.safeParse(body?.appIconPreset);
      if (!parsed.success) {
        return NextResponse.json({ error: "Preset icon tidak valid" }, { status: 422 });
      }
      await syncIconToRemoteConfig(
        actor.name,
        { appIconPreset: parsed.data },
        `Ubah tema icon aplikasi Android ke preset "${parsed.data}"`
      );
      await createAuditLog({
        actorId: actor.id,
        actorEmail: actor.email,
        action: "settings_updated",
        targetType: "android_app_icon",
        targetId: parsed.data,
        metadata: { operation: "set_preset", appIconPreset: parsed.data },
        ipAddress: getClientIp(req),
      }).catch(() => {});
      return NextResponse.json({ success: true, appIconPreset: parsed.data });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "Pilih file gambar PNG/JPG/WebP terlebih dahulu" }, { status: 400 });
    }
    const ext = MIME_TO_EXT[file.type];
    if (!ext) {
      return NextResponse.json({ error: "Format gambar harus PNG, JPG, atau WebP" }, { status: 415 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) {
      return NextResponse.json({ error: "Ukuran gambar maksimal 512 KB" }, { status: 413 });
    }

    const dir = iconDir();
    await fs.mkdir(dir, { recursive: true });
    const fileName = `brand-icon-${randomUUID()}.${ext}`;
    await fs.writeFile(path.join(dir, fileName), bytes, { mode: 0o600 });

    const updatedAt = String(Date.now());
    const meta: StoredMobileIconMeta = {
      fileName,
      mimeType: file.type,
      updatedAt,
      updatedBy: actor.name,
    };
    await db
      .insert(systemSettings)
      .values({ key: ICON_SETTING_KEY, value: JSON.stringify(meta), description: "Custom Android brand icon image metadata" })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value: JSON.stringify(meta), updatedAt: new Date() },
      });

    const presetRaw = formData.get("appIconPreset");
    const presetParsed = typeof presetRaw === "string" ? appIconPresetEnum.safeParse(presetRaw) : null;

    await syncIconToRemoteConfig(
      actor.name,
      {
        customIconUpdatedAt: updatedAt,
        ...(presetParsed?.success ? { appIconPreset: presetParsed.data } : {}),
      },
      "Perbarui icon kustom aplikasi Android"
    );

    await createAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "settings_updated",
      targetType: "android_app_icon",
      targetId: fileName,
      metadata: { operation: "upload_custom_icon", bytes: bytes.byteLength },
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      hasCustomImage: true,
      customIconUrl: `/api/mobile/icon?v=${encodeURIComponent(updatedAt)}`,
      updatedAt,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Gagal memperbarui icon" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await nocOrOwner(req);
    if (!actor) return NextResponse.json({ error: "Khusus NOC / Owner" }, { status: 403 });

    const prev = await readIconMeta();
    if (prev?.fileName) {
      await fs.unlink(path.join(iconDir(), prev.fileName)).catch(() => {});
    }
    await db.delete(systemSettings).where(eq(systemSettings.key, ICON_SETTING_KEY));
    await syncIconToRemoteConfig(
      actor.name,
      { customIconUpdatedAt: "", appIconPreset: "default" },
      "Reset icon aplikasi Android ke bawaan HelpDesk"
    );

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Gagal mereset icon" }, { status: 500 });
  }
}
