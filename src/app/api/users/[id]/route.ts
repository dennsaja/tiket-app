import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { errorResponse } from "@/lib/api/helpers";
import { updateUserSchema } from "@/lib/validations";
import { createAuditLog, getClientIp } from "@/lib/audit";
import bcrypt from "bcryptjs";

// GET /api/users/[id]
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return errorResponse("Unauthorized", 401);

  const { id } = await params;
  const userRole = (session.user as any).role;
  const currentUserId = session.user.id!;

  // Users can only view their own profile
  if (userRole === "user" && id !== currentUserId) {
    return errorResponse("Forbidden", 403);
  }

  const user = await db.query.users.findFirst({
    where: eq(users.id, id),
    columns: {
      id: true,
      name: true,
      username: true,
      email: true,
      role: true,
      avatarUrl: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      departmentId: true,
    },
    with: { department: true },
  });

  if (!user) return errorResponse("User not found", 404);
  return NextResponse.json(user);
}

// PATCH /api/users/[id]
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return errorResponse("Unauthorized", 401);

  const { id } = await params;
  const userRole = (session.user as any).role;
  const currentUserId = session.user.id!;

  // Only NOC and Owner can update other users; users can update own basic info & password
  const isOwnProfile = id === currentUserId;
  const isManager = userRole === "noc" || userRole === "owner";
  if (!isOwnProfile && !isManager) {
    return errorResponse("Forbidden: Akses ditolak", 403);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  // Non-managers cannot change role, active status, username, or admin-reset password
  if (!isManager) {
    delete body.role;
    delete body.isActive;
    delete body.resetPassword;
    delete body.username;
    delete body.departmentId;
  }

  const parsed = updateUserSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(
      `Validation error: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
      422
    );
  }

  const user = await db.query.users.findFirst({ where: eq(users.id, id) });
  if (!user || user.deletedAt) return errorResponse("User not found", 404);

  const {
    currentPassword,
    newPassword,
    resetPassword,
    email,
    username,
    ...rest
  } = parsed.data;

  const updates: Record<string, any> = { ...rest, updatedAt: new Date() };
  let auditAction: "user_updated" | "password_changed" | "password_reset" = "user_updated";
  const changedFields = Object.keys(rest);

  // 1. Self password change (requires currentPassword verification)
  if (newPassword !== undefined) {
    if (!isOwnProfile && !isManager) {
      return errorResponse("Forbidden", 403);
    }
    if (!currentPassword) {
      return errorResponse("Kata sandi saat ini wajib diisi", 422);
    }
    if (!user.passwordHash || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return errorResponse("Kata sandi saat ini tidak sesuai", 400);
    }
    updates.passwordHash = await bcrypt.hash(newPassword, 12);
    updates.loginAttempts = 0;
    updates.lockedUntil = null;
    auditAction = "password_changed";
    changedFields.push("password");
  }

  // 2. Manager password reset (NOC / Owner only)
  if (resetPassword !== undefined && isManager) {
    updates.passwordHash = await bcrypt.hash(resetPassword, 12);
    updates.loginAttempts = 0;
    updates.lockedUntil = null;
    auditAction = "password_reset";
    changedFields.push("password_reset");
  }

  // 3. Email uniqueness check
  if (email !== undefined) {
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail !== user.email.toLowerCase()) {
      if (!isManager && !currentPassword) {
        return errorResponse("Kata sandi saat ini diperlukan untuk mengubah email", 422);
      }
      if (!isManager && currentPassword && (!user.passwordHash || !(await bcrypt.compare(currentPassword, user.passwordHash)))) {
        return errorResponse("Kata sandi saat ini tidak sesuai", 400);
      }
      const dupEmail = await db.query.users.findFirst({
        where: and(eq(users.email, normalizedEmail), ne(users.id, id)),
        columns: { id: true },
      });
      if (dupEmail) return errorResponse("Alamat email sudah digunakan akun lain", 409);
      updates.email = normalizedEmail;
      changedFields.push("email");
    }
  }

  // 4. Username uniqueness check (Manager)
  if (username !== undefined && isManager) {
    if (username === null || username === "") {
      updates.username = null;
      changedFields.push("username");
    } else if (username !== user.username) {
      const dupUsername = await db.query.users.findFirst({
        where: and(eq(users.username, username), ne(users.id, id)),
        columns: { id: true },
      });
      if (dupUsername) return errorResponse("Username sudah digunakan akun lain", 409);
      updates.username = username;
      changedFields.push("username");
    }
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, id))
    .returning({
      id: users.id,
      name: users.name,
      username: users.username,
      email: users.email,
      phone: users.phone,
      role: users.role,
      isActive: users.isActive,
    });

  await createAuditLog({
    actorId: currentUserId,
    actorEmail: session.user.email,
    action: auditAction,
    targetType: "user",
    targetId: id,
    metadata: { changes: changedFields },
    ipAddress: getClientIp(req),
  });

  return NextResponse.json(updated);
}

// DELETE /api/users/[id] — deactivate (soft delete)
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return errorResponse("Unauthorized", 401);

  const userRole = (session.user as any).role;
  if (userRole !== "noc" && userRole !== "owner") return errorResponse("Forbidden", 403);

  const { id } = await params;

  if (id === session.user.id) {
    return errorResponse("Tidak dapat menonaktifkan akun Anda sendiri", 400);
  }

  await db.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.id, id));

  await createAuditLog({
    actorId: session.user.id,
    actorEmail: session.user.email,
    action: "user_deactivated",
    targetType: "user",
    targetId: id,
    ipAddress: getClientIp(req),
  });

  return NextResponse.json({ success: true });
}
