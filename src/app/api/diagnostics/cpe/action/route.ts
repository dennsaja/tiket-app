import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthUser } from "@/lib/auth/get-user";
import { errorResponse } from "@/lib/api/helpers";
import { rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { createAuditLog, getClientIp } from "@/lib/audit";
import { executeCpeAction } from "@/lib/genieacs/client";

const STAFF_ROLES = ["noc", "owner", "admin", "agent"];

const actionSchema = z.object({
  deviceId: z.string().trim().min(1, "ID perangkat wajib diisi").max(255),
  action: z.enum(["reboot", "edit_wan", "add_wan", "edit_ssid", "add_ssid"]),
  payload: z
    .object({
      interfacePath: z.string().trim().max(255).optional(),
      wanMode: z.enum(["PPPoE", "IPoE", "Bridge"]).optional(),
      pppoeUsername: z.string().trim().max(128).optional(),
      pppoePassword: z.string().trim().max(128).optional(),
      vlanId: z.number().int().min(1).max(4094).nullable().optional(),
      enabled: z.boolean().optional(),
      natEnabled: z.boolean().optional(),
      serviceList: z.string().trim().max(64).optional(),
      ssidIndex: z.number().int().min(1).max(8).optional(),
      ssid: z.string().trim().min(1).max(32).optional(),
      wlanPassword: z.string().trim().max(63).optional(),
      band: z.enum(["2.4GHz", "5GHz"]).optional(),
      channel: z.string().trim().max(16).optional(),
    })
    .optional(),
});

// POST /api/diagnostics/cpe/action
export async function POST(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!STAFF_ROLES.includes(actor.role)) {
    return errorResponse("Forbidden: Fitur diagnostik khusus staf dan teknisi", 403);
  }

  const rl = rateLimit(`cpe-action:${actor.id}`, { windowMs: 60_000, max: 20 });
  if (!rl.success) return rateLimitResponse(rl.reset);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  try {
    const outcome = await executeCpeAction(
      parsed.data.deviceId,
      parsed.data.action,
      parsed.data.payload ?? {}
    );

    await createAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      action: "settings_updated",
      targetType: "cpe_device",
      targetId: parsed.data.deviceId,
      metadata: {
        action: `cpe_${parsed.data.action}`,
        executed: outcome.executed,
        queued: outcome.queued,
      },
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return NextResponse.json(outcome, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal mengirim perintah ke ONT", 502);
  }
}
