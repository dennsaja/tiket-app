import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Pool } from "pg";
import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { auditAndCleanProductionData } from "@/lib/production/production-mode";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  userFindFirst: vi.fn(),
  systemSettingsFindFirst: vi.fn(),
  updateSetWhereReturning: vi.fn(),
  auditLog: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  auth: mocks.auth,
}));

vi.mock("@/lib/audit", () => ({
  createAuditLog: mocks.auditLog,
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({ success: true, remaining: 3, reset: Date.now() + 60000 }),
  rateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      users: { findFirst: mocks.userFindFirst },
      systemSettings: { findFirst: mocks.systemSettingsFindFirst },
    },
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: "u-new", name: "User", email: "user@example.com", createdAt: new Date() }]),
      })),
    })),
    update: vi.fn(() => ({
      set: (values: unknown) => ({
        where: () => ({
          returning: () => mocks.updateSetWhereReturning(values),
        }),
      }),
    })),
  },
}));

import { POST as registerPost } from "@/app/api/auth/register/route";
import { PATCH as userPatch } from "@/app/api/users/[id]/route";

describe("Production mode hardening & bug fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("audits and removes unused demo accounts & categories while keeping active workspace safe", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("SELECT t.* FROM tickets")) return { rows: [] };
      if (sql.includes("FROM users u")) {
        return { rows: [{ id: "demo-user-1", email: "user@helpdesk.local", name: "Demo User", role: "user" }] };
      }
      if (sql.includes("FROM categories c")) {
        return { rows: [{ id: "cat-demo-1", name: "Hardware" }] };
      }
      if (sql.includes("SELECT value FROM system_settings WHERE key = 'allow_registration'")) {
        return { rows: [{ value: "true" }] };
      }
      if (sql.includes("SELECT 1 FROM production_cleanup_archive")) return { rowCount: 0, rows: [] };
      if (sql.startsWith("DELETE FROM categories")) return { rowCount: 1, rows: [] };
      if (sql.startsWith("DELETE FROM users")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    });
    const release = vi.fn();
    const pool = { connect: async () => ({ query, release }) } as unknown as Pool;

    const dryRun = await auditAndCleanProductionData(pool, false);
    expect(dryRun.isClean).toBe(false);
    expect(dryRun.demoAccountsRemovable).toHaveLength(1);
    expect(dryRun.demoCategoriesRemovable).toHaveLength(1);
    expect(dryRun.allowRegistration).toBe(true);

    const applied = await auditAndCleanProductionData(pool, true);
    expect(applied.applied).toBe(true);
    expect(applied.allowRegistration).toBe(false);
    expect(applied.removed).toMatchObject({ tickets: 0, accounts: 1, categories: 1 });
    expect(query).toHaveBeenCalledWith("COMMIT");
    expect(release).toHaveBeenCalledTimes(4);
  });

  it("blocks public self-registration when allow_registration is false or unset", async () => {
    mocks.systemSettingsFindFirst.mockResolvedValueOnce(undefined);
    const req1 = new NextRequest("https://helpdesk.test/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: "Anon", email: "anon@example.com", password: "Password123" }),
      headers: { "content-type": "application/json" },
    });
    expect((await registerPost(req1)).status).toBe(403);

    mocks.systemSettingsFindFirst.mockResolvedValueOnce({ value: "false" });
    const req2 = new NextRequest("https://helpdesk.test/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: "Anon", email: "anon@example.com", password: "Password123" }),
      headers: { "content-type": "application/json" },
    });
    expect((await registerPost(req2)).status).toBe(403);
  }, 15000);

  it("verifies currentPassword and actually hashes newPassword in PATCH /api/users/[id]", async () => {
    const oldHash = await bcrypt.hash("OldPass123", 10);
    let savedValues: any = null;

    mocks.auth.mockResolvedValue({
      user: { id: "u-tech-1", email: "uqi@helpdesk.local", role: "agent" },
    });
    mocks.userFindFirst.mockResolvedValue({
      id: "u-tech-1",
      email: "uqi@helpdesk.local",
      username: "uqi",
      passwordHash: oldHash,
      deletedAt: null,
    });
    mocks.updateSetWhereReturning.mockImplementation(async (values: any) => {
      savedValues = values;
      return [{ id: "u-tech-1", name: "Uqi", email: "uqi@helpdesk.local", role: "agent", isActive: true }];
    });

    // Wrong current password must be rejected with 400
    const badReq = new NextRequest("https://helpdesk.test/api/users/u-tech-1", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword: "WrongPassword", newPassword: "NewPassword123" }),
      headers: { "content-type": "application/json" },
    });
    const badRes = await userPatch(badReq, { params: Promise.resolve({ id: "u-tech-1" }) });
    expect(badRes.status).toBe(400);
    expect(savedValues).toBeNull();

    // Valid current password must update passwordHash cleanly
    const goodReq = new NextRequest("https://helpdesk.test/api/users/u-tech-1", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword: "OldPass123", newPassword: "NewPassword123" }),
      headers: { "content-type": "application/json" },
    });
    const goodRes = await userPatch(goodReq, { params: Promise.resolve({ id: "u-tech-1" }) });
    expect(goodRes.status).toBe(200);
    expect(typeof savedValues?.passwordHash).toBe("string");
    expect(await bcrypt.compare("NewPassword123", savedValues.passwordHash)).toBe(true);
  }, 15000);
});
