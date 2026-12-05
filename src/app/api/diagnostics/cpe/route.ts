import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { errorResponse } from "@/lib/api/helpers";
import { rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { lookupCpeDevices } from "@/lib/genieacs/client";
import type { CpeSearchMode } from "@/lib/genieacs/types";

const STAFF_ROLES = ["noc", "owner", "admin", "agent"];

// GET /api/diagnostics/cpe?q=<pppoe|wan|serial>&mode=<all|pppoe|wan|serial>
export async function GET(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!STAFF_ROLES.includes(actor.role)) {
    return errorResponse("Forbidden: Fitur diagnostik khusus staf dan teknisi", 403);
  }

  const rl = rateLimit(`cpe-lookup:${actor.id}`, { windowMs: 60_000, max: 60 });
  if (!rl.success) return rateLimitResponse(rl.reset);

  const searchParams = req.nextUrl.searchParams;
  const q = (searchParams.get("q") || "").trim().slice(0, 120);
  const rawMode = (searchParams.get("mode") || "all").trim();
  const mode: CpeSearchMode = ["all", "pppoe", "wan", "serial"].includes(rawMode)
    ? (rawMode as CpeSearchMode)
    : "all";

  try {
    const result = await lookupCpeDevices(q, mode, q ? 25 : 12);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal memeriksa perangkat pelanggan", 500);
  }
}
