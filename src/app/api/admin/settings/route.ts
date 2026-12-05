import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { db, checkDatabaseConnection } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { inArray } from "drizzle-orm";
import { errorResponse } from "@/lib/api/helpers";
import { createAuditLog, getClientIp } from "@/lib/audit";
import { applicationRoot } from "@/lib/runtime/paths";
import { testGenieAcsConnection, validateGenieAcsUrl } from "@/lib/genieacs/client";
import os from "node:os";
import { z } from "zod";

const ALLOWED_KEYS = [
  "app_name",
  "app_timezone",
  "allow_registration",
  "auto_assign",
  "genieacs_url",
  "genieacs_username",
  "genieacs_password",
  "genieacs_timeout_ms",
] as const;

const updateSettingsSchema = z.object({
  appName: z.string().trim().min(1, "Nama aplikasi wajib diisi").max(120).optional(),
  timezone: z.enum(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC"]).optional(),
  allowRegistration: z.boolean().optional(),
  autoAssign: z.boolean().optional(),
  genieacsUrl: z.string().trim().max(500).optional(),
  genieacsUsername: z.string().trim().max(120).optional(),
  genieacsPassword: z.string().max(255).optional(),
  clearGenieacsPassword: z.boolean().optional(),
  genieacsTimeoutMs: z.number().int().min(2000).max(25000).optional(),
});

async function upsertSetting(key: string, value: string, description: string) {
  await db
    .insert(systemSettings)
    .values({ key, value, description, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

// GET /api/admin/settings
export async function GET(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden: Hanya NOC & Owner yang dapat mengakses pengaturan sistem", 403);
  }

  const rows = await db
    .select({ key: systemSettings.key, value: systemSettings.value })
    .from(systemSettings)
    .where(inArray(systemSettings.key, [...ALLOWED_KEYS]));

  const map: Record<string, string> = {};
  for (const r of rows) {
    if (r.value !== null && r.value !== undefined) map[r.key] = r.value;
  }

  const dbHealthy = await checkDatabaseConnection();
  const buildCommit = process.env.HELPDESK_BUILD_COMMIT
    ? process.env.HELPDESK_BUILD_COMMIT.slice(0, 7)
    : "dev";

  const genieacsUrl = map.genieacs_url ?? process.env.GENIEACS_URL ?? "";
  const genieacsUsername = map.genieacs_username ?? process.env.GENIEACS_USERNAME ?? "";
  const hasPassword = Boolean((map.genieacs_password && map.genieacs_password.length > 0) || process.env.GENIEACS_PASSWORD);
  const timeoutParsed = Number(map.genieacs_timeout_ms ?? process.env.GENIEACS_TIMEOUT_MS ?? 8000);

  return NextResponse.json(
    {
      settings: {
        appName: map.app_name || "HelpDesk",
        timezone: map.app_timezone || "Asia/Jakarta",
        allowRegistration: map.allow_registration === "true",
        autoAssign: map.auto_assign === "true",
        genieacsUrl,
        genieacsUsername,
        genieacsPasswordConfigured: hasPassword,
        genieacsTimeoutMs: Number.isFinite(timeoutParsed) ? timeoutParsed : 8000,
      },
      environment: {
        nodeEnv: process.env.NODE_ENV || "development",
        platform: `${os.type()} ${os.release()} (${os.arch()})`,
        nodeVersion: process.version,
        databaseHealthy: dbHealthy,
        storageRoot: applicationRoot(),
        buildCommit,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

// PATCH /api/admin/settings
export async function PATCH(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden: Hanya NOC & Owner yang dapat mengubah pengaturan sistem", 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  const data = parsed.data;
  const changedKeys: string[] = [];

  try {
    if (data.genieacsUrl !== undefined) {
      const normalizedUrl = validateGenieAcsUrl(data.genieacsUrl);
      await upsertSetting("genieacs_url", normalizedUrl, "GenieACS NBI Base URL");
      changedKeys.push("genieacs_url");
    }
    if (data.genieacsUsername !== undefined) {
      await upsertSetting("genieacs_username", data.genieacsUsername, "GenieACS NBI Username");
      changedKeys.push("genieacs_username");
    }
    if (data.clearGenieacsPassword) {
      await upsertSetting("genieacs_password", "", "GenieACS NBI Password");
      changedKeys.push("genieacs_password_cleared");
    } else if (data.genieacsPassword !== undefined && data.genieacsPassword.length > 0) {
      await upsertSetting("genieacs_password", data.genieacsPassword, "GenieACS NBI Password");
      changedKeys.push("genieacs_password");
    }
    if (data.genieacsTimeoutMs !== undefined) {
      await upsertSetting("genieacs_timeout_ms", String(data.genieacsTimeoutMs), "GenieACS NBI Timeout (ms)");
      changedKeys.push("genieacs_timeout_ms");
    }
    if (data.appName !== undefined) {
      await upsertSetting("app_name", data.appName, "Application name");
      changedKeys.push("app_name");
    }
    if (data.timezone !== undefined) {
      await upsertSetting("app_timezone", data.timezone, "Application timezone");
      changedKeys.push("app_timezone");
    }
    if (data.allowRegistration !== undefined) {
      await upsertSetting("allow_registration", data.allowRegistration ? "true" : "false", "Allow public registration");
      changedKeys.push("allow_registration");
    }
    if (data.autoAssign !== undefined) {
      await upsertSetting("auto_assign", data.autoAssign ? "true" : "false", "Auto-assign tickets to agents");
      changedKeys.push("auto_assign");
    }
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal menyimpan pengaturan", 422);
  }

  await createAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    action: "settings_updated",
    targetType: "system_settings",
    targetId: "global",
    metadata: { changedKeys },
    ipAddress: getClientIp(req),
  }).catch(() => {});

  return NextResponse.json({ success: true, changedKeys });
}

// POST /api/admin/settings — Test GenieACS Connection
export async function POST(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden", 403);
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {}

  try {
    const result = await testGenieAcsConnection({
      url: typeof body.genieacsUrl === "string" ? body.genieacsUrl : undefined,
      username: typeof body.genieacsUsername === "string" ? body.genieacsUsername : undefined,
      password:
        typeof body.genieacsPassword === "string" && body.genieacsPassword.length > 0
          ? body.genieacsPassword
          : undefined,
      timeoutMs: typeof body.genieacsTimeoutMs === "number" ? body.genieacsTimeoutMs : undefined,
    });
    return NextResponse.json(result);
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal menguji koneksi GenieACS", 422);
  }
}
