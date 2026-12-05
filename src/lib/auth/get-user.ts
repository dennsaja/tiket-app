import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { getMobileUserFromRequest } from "./mobile";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export interface UnifiedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  avatarUrl?: string | null;
}

/**
 * Universal authentication helper that resolves user identity from either:
 * 1. Mobile app `Authorization: Bearer <token>`
 * 2. Web browser NextAuth session cookie
 */
export async function getAuthUser(req: NextRequest): Promise<UnifiedUser | null> {
  // 1. Check Mobile Bearer Token
  const mobileUser = await getMobileUserFromRequest(req);
  if (mobileUser) {
    const current = await db.query.users.findFirst({ where: eq(users.id, mobileUser.id), columns: { id: true, name: true, email: true, role: true, avatarUrl: true, isActive: true, deletedAt: true } });
    if (!current || !current.isActive || current.deletedAt) return null;
    return { id: current.id, name: current.name, email: current.email, role: current.role, avatarUrl: current.avatarUrl };
  }
  if (req.headers.has("authorization")) return null;

  // 2. Check NextAuth Web Session
  const session = await auth();
  if (session?.user?.id) {
    return {
      id: session.user.id,
      name: session.user.name || "User",
      email: session.user.email || "",
      avatarUrl: session.user.image,
      role: (session.user as any).role || "user",
    };
  }

  return null;
}
