import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export async function GET() {
  try {
    const row = await db.query.systemSettings.findFirst({
      where: eq(systemSettings.key, "allow_registration"),
      columns: { value: true },
    });
    // Default to false in production mode unless explicitly set to "true"
    const allowRegistration = row ? row.value === "true" : false;
    return NextResponse.json(
      { allowRegistration },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch {
    return NextResponse.json({ allowRegistration: false });
  }
}
