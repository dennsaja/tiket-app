import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { promises as fs } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { applicationRoot } from "@/lib/runtime/paths";
import type { StoredMobileIconMeta } from "@/app/api/admin/mobile-console/icon/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const row = await db.query.systemSettings.findFirst({
      where: eq(systemSettings.key, "android_custom_icon_v1"),
    });
    if (!row?.value) return new NextResponse(null, { status: 404 });
    const meta = JSON.parse(row.value) as StoredMobileIconMeta;
    const safeName = path.basename(meta.fileName || "");
    if (!safeName) return new NextResponse(null, { status: 404 });
    const filePath = path.join(applicationRoot(), "uploads", "mobile-icons", safeName);
    const bytes = await fs.readFile(filePath).catch(() => null);
    if (!bytes) return new NextResponse(null, { status: 404 });
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": meta.mimeType || "image/png",
        "Content-Length": String(bytes.length),
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
