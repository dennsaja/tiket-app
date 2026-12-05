import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { pool } from "@/lib/db";
import { errorResponse } from "@/lib/api/helpers";
import { createAuditLog, getClientIp } from "@/lib/audit";
import { auditAndCleanProductionData } from "@/lib/production/production-mode";

// GET /api/admin/production-cleanup — Dry-run production cleanliness audit
export async function GET(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden: Khusus NOC dan Owner", 403);
  }

  try {
    const summary = await auditAndCleanProductionData(pool, false);
    return NextResponse.json(summary, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal memeriksa status data produksi", 500);
  }
}

// POST /api/admin/production-cleanup — Execute safe demo/dummy data removal & production hardening
export async function POST(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner"].includes(actor.role)) {
    return errorResponse("Forbidden: Khusus NOC dan Owner", 403);
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {}

  try {
    const summary = await auditAndCleanProductionData(
      pool,
      true,
      Boolean(body?.disableRegistration)
    );

    await createAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "settings_updated",
      targetType: "production_cleanup",
      targetId: summary.archiveId || "clean",
      metadata: {
        removed: summary.removed,
        allowRegistration: summary.allowRegistration,
      },
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return NextResponse.json(summary);
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal membersihkan data demo", 500);
  }
}
