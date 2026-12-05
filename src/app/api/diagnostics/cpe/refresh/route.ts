import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { errorResponse } from "@/lib/api/helpers";
import { rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { createAuditLog, getClientIp } from "@/lib/audit";
import { summonAndRefreshCpeDevice } from "@/lib/genieacs/client";
import { z } from "zod";

const STAFF_ROLES = ["noc", "owner", "admin", "agent"];

const refreshSchema = z.object({
  deviceId: z.string().trim().min(1, "ID perangkat wajib diisi").max(255),
});

// POST /api/diagnostics/cpe/refresh
export async function POST(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!STAFF_ROLES.includes(actor.role)) {
    return errorResponse("Forbidden: Fitur diagnostik khusus staf dan teknisi", 403);
  }

  const rl = rateLimit(`cpe-refresh:${actor.id}`, { windowMs: 60_000, max: 15 });
  if (!rl.success) return rateLimitResponse(rl.reset);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = refreshSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  try {
    const outcome = await summonAndRefreshCpeDevice(parsed.data.deviceId);
    await createAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "settings_updated",
      targetType: "cpe_device",
      targetId: parsed.data.deviceId,
      metadata: {
        action: "cpe_live_refresh",
        refreshed: outcome.refreshed,
      },
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return NextResponse.json(outcome, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal menyegarkan parameter ONT", 502);
  }
}
