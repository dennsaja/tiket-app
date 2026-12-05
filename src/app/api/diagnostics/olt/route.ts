import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { errorResponse } from "@/lib/api/helpers";
import { rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { lookupOltOnus } from "@/lib/olt-snmp/client";

const STAFF_ROLES = ["noc", "owner", "admin", "agent"];

// GET /api/diagnostics/olt?q=<sn|name|mac|pppoe>&oltId=<all|id>&refresh=1
export async function GET(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!STAFF_ROLES.includes(actor.role)) {
    return errorResponse("Forbidden: Fitur diagnostik OLT khusus staf dan teknisi", 403);
  }

  const rl = rateLimit(`olt-lookup:${actor.id}`, { windowMs: 60_000, max: 45 });
  if (!rl.success) return rateLimitResponse(rl.reset);

  const searchParams = req.nextUrl.searchParams;
  const q = (searchParams.get("q") || "").trim().slice(0, 120);
  const oltId = (searchParams.get("oltId") || "all").trim();
  const forceRefresh = searchParams.get("refresh") === "1" || searchParams.get("refresh") === "true";

  try {
    const result = await lookupOltOnus(q, oltId, forceRefresh);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err: any) {
    return errorResponse(err?.message || "Gagal membaca data OLT SNMP", 500);
  }
}
