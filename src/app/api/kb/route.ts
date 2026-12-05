import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/get-user";
import { db } from "@/lib/db";
import { kbArticles } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";
import { errorResponse } from "@/lib/api/helpers";
import { slugify } from "@/lib/utils";
import { z } from "zod";

const createArticleSchema = z.object({
  title: z.string().trim().min(3, "Judul minimal 3 karakter").max(500),
  content: z.string().trim().min(10, "Isi panduan minimal 10 karakter").max(50000),
  excerpt: z.string().trim().max(500).optional().nullable(),
  categoryId: z.string().trim().optional().nullable(),
  status: z.enum(["draft", "published", "archived"]).default("published"),
});

// GET /api/kb — List published articles (or all for managers)
export async function GET(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);

  const isEditor = ["noc", "owner", "admin"].includes(actor.role);
  const includeAll = isEditor && req.nextUrl.searchParams.get("all") === "true";

  const articles = await db.query.kbArticles.findMany({
    where: includeAll ? undefined : eq(kbArticles.status, "published"),
    with: {
      category: { columns: { id: true, name: true } },
      author: { columns: { id: true, name: true } },
    },
    orderBy: [desc(kbArticles.updatedAt)],
    limit: 100,
  });

  return NextResponse.json({ articles });
}

// POST /api/kb — Create article (NOC / Owner / Admin)
export async function POST(req: NextRequest) {
  const actor = await getAuthUser(req);
  if (!actor) return errorResponse("Unauthorized", 401);
  if (!["noc", "owner", "admin"].includes(actor.role)) {
    return errorResponse("Forbidden: Hanya pengelola yang dapat menulis panduan", 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = createArticleSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues.map((i) => i.message).join(", "), 422);
  }

  const baseSlug = slugify(parsed.data.title) || "panduan";
  const slug = `${baseSlug}-${Date.now().toString(36)}`;

  const [created] = await db
    .insert(kbArticles)
    .values({
      title: parsed.data.title,
      slug,
      content: parsed.data.content,
      excerpt: parsed.data.excerpt || parsed.data.content.slice(0, 160),
      categoryId: parsed.data.categoryId || null,
      status: parsed.data.status,
      authorId: actor.id,
      publishedAt: parsed.data.status === "published" ? new Date() : null,
    })
    .returning();

  return NextResponse.json(created, { status: 201 });
}
