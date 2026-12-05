import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { db } from "@/lib/db";
import { kbArticles } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { errorResponse } from "@/lib/api/helpers";
import { z } from "zod";

const patchArticleSchema = z.object({
  title: z.string().trim().min(3).max(500).optional(),
  content: z.string().trim().min(10).max(50000).optional(),
  excerpt: z.string().trim().max(500).nullable().optional(),
  categoryId: z.string().trim().nullable().optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
  action: z.enum(["view", "helpful"]).optional(),
});

// PATCH /api/kb/[id] — Record view/helpful or update article
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = patchArticleSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  if (parsed.data.action === "view") {
    const [updated] = await db
      .update(kbArticles)
      .set({ views: sql`${kbArticles.views} + 1` })
      .where(eq(kbArticles.id, id))
      .returning({ id: kbArticles.id, views: kbArticles.views, helpfulCount: kbArticles.helpfulCount });
    if (!updated) return errorResponse("Artikel tidak ditemukan", 404);
    return NextResponse.json(updated);
  }

  if (parsed.data.action === "helpful") {
    const [updated] = await db
      .update(kbArticles)
      .set({ helpfulCount: sql`${kbArticles.helpfulCount} + 1` })
      .where(eq(kbArticles.id, id))
      .returning({ id: kbArticles.id, views: kbArticles.views, helpfulCount: kbArticles.helpfulCount });
    if (!updated) return errorResponse("Artikel tidak ditemukan", 404);
    return NextResponse.json(updated);
  }

  if (!["noc", "owner", "admin"].includes(actor.role)) {
    return errorResponse("Forbidden", 403);
  }

  const { action: _unused, ...fields } = parsed.data;
  const updates: Record<string, any> = { ...fields, updatedAt: new Date() };
  if (fields.status === "published") {
    updates.publishedAt = new Date();
  }

  const [updated] = await db
    .update(kbArticles)
    .set(updates)
    .where(eq(kbArticles.id, id))
    .returning();

  if (!updated) return errorResponse("Artikel tidak ditemukan", 404);
  return NextResponse.json(updated);
}

// DELETE /api/kb/[id]
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner", "admin"].includes(actor.role)) {
    return errorResponse("Forbidden", 403);
  }

  const { id } = await params;
  await db.delete(kbArticles).where(eq(kbArticles.id, id));
  return NextResponse.json({ success: true });
}
