import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { cleanupDemoTickets } from "./demo-tickets";
import { TICKET_TAXONOMY } from "../tickets/taxonomy";

export const LEGACY_DEMO_NON_MANAGER_EMAILS = [
  "user@helpdesk.local",
  "agent@helpdesk.local",
  "agent2@helpdesk.local",
] as const;

export const LEGACY_DEMO_CATEGORY_NAMES = [
  "Hardware",
  "Software",
  "Connectivity",
  "Account Management",
  "Payments",
] as const;

export interface ProductionAuditSummary {
  demoTicketsCount: number;
  demoAccountsRemovable: Array<{ id: string; email: string; name: string; role: string }>;
  demoCategoriesRemovable: Array<{ id: string; name: string }>;
  allowRegistration: boolean;
  isClean: boolean;
  applied?: boolean;
  archiveId?: string | null;
  removed?: {
    tickets: number;
    accounts: number;
    categories: number;
  };
}

const HARDENING_LOCK_KEY = "helpdesk-production-mode-v2";
const REGISTRATION_LOCK_REASON = "production-disable-public-registration-2026-12-v1";

/**
 * Audits and optionally removes leftover demo/seed artifacts in a single safe transaction.
 * Never deletes active NOC/Owner/Admin accounts, real technician accounts (uqi, kiky, repan, etc.),
 * or any account/category referenced by real tickets or work reports.
 */
export async function auditAndCleanProductionData(
  pool: Pool,
  apply = false,
  forceDisableRegistration = false
): Promise<ProductionAuditSummary> {
  // Step 1: Inspect / clean exact legacy demo tickets via existing tested helper
  const ticketCleanup = await cleanupDemoTickets(pool, apply);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [HARDENING_LOCK_KEY]);

    await client.query(`CREATE TABLE IF NOT EXISTS production_cleanup_archive (
      id text PRIMARY KEY,
      reason text NOT NULL,
      snapshot jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);

    // Candidate legacy seed accounts with zero real tickets, reports, or messages
    const { rows: removableAccounts } = await client.query<{
      id: string;
      email: string;
      name: string;
      role: string;
    }>(
      `SELECT u.id, u.email, u.name, u.role
       FROM users u
       WHERE lower(u.email) = ANY($1::text[])
         AND u.role NOT IN ('noc', 'owner', 'admin')
         AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.requester_id = u.id OR t.assignee_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.user_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM ticket_work_reports wr WHERE wr.technician_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM ticket_messages tm WHERE tm.author_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM ticket_status_history tsh WHERE tsh.changed_by_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM ticket_assignment_history tah WHERE tah.assigned_by_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM attachments att WHERE att.uploaded_by_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM kb_articles kb WHERE kb.author_id = u.id)`,
      [[...LEGACY_DEMO_NON_MANAGER_EMAILS]]
    );

    // Candidate legacy English demo categories with zero tickets or KB articles
    const { rows: removableCategories } = await client.query<{
      id: string;
      name: string;
    }>(
      `SELECT c.id, c.name
       FROM categories c
       WHERE c.name = ANY($1::text[])
         AND c.id NOT LIKE 'service-%'
         AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.category_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM kb_articles kb WHERE kb.category_id = c.id)`,
      [[...LEGACY_DEMO_CATEGORY_NAMES]]
    );

    const { rows: regRows } = await client.query<{ value: string | null }>(
      "SELECT value FROM system_settings WHERE key = 'allow_registration' LIMIT 1"
    );
    let allowRegistration = regRows[0]?.value === "true";

    if (!apply) {
      await client.query("ROLLBACK");
      return {
        demoTicketsCount: ticketCleanup.matched,
        demoAccountsRemovable: removableAccounts,
        demoCategoriesRemovable: removableCategories,
        allowRegistration,
        isClean:
          ticketCleanup.matched === 0 &&
          removableAccounts.length === 0 &&
          removableCategories.length === 0 &&
          !allowRegistration,
      };
    }

    let archiveId: string | null = ticketCleanup.archiveId ?? null;
    let deletedAccountsCount = 0;
    let deletedCategoriesCount = 0;

    if (removableAccounts.length > 0 || removableCategories.length > 0) {
      const accountIds = removableAccounts.map((a) => a.id);
      const categoryIds = removableCategories.map((c) => c.id);
      const snapshot = {
        accounts: accountIds.length
          ? (await client.query("SELECT * FROM users WHERE id = ANY($1::text[])", [accountIds])).rows
          : [],
        categories: categoryIds.length
          ? (await client.query("SELECT * FROM categories WHERE id = ANY($1::text[])", [categoryIds])).rows
          : [],
        subcategories: categoryIds.length
          ? (await client.query("SELECT * FROM subcategories WHERE category_id = ANY($1::text[])", [categoryIds])).rows
          : [],
      };
      archiveId = randomUUID();
      await client.query(
        "INSERT INTO production_cleanup_archive (id, reason, snapshot) VALUES ($1, $2, $3::jsonb)",
        [archiveId, "Remove unused legacy demo accounts and categories", JSON.stringify(snapshot)]
      );

      if (categoryIds.length > 0) {
        const delCat = await client.query("DELETE FROM categories WHERE id = ANY($1::text[])", [categoryIds]);
        deletedCategoriesCount = delCat.rowCount ?? 0;
      }
      if (accountIds.length > 0) {
        const delAcc = await client.query("DELETE FROM users WHERE id = ANY($1::text[])", [accountIds]);
        deletedAccountsCount = delAcc.rowCount ?? 0;
      }
    }

    // Ensure official Indonesian ticket taxonomy categories & subcategories exist
    for (const item of TICKET_TAXONOMY) {
      const categoryId = `service-${item.type}`;
      await client.query(
        `INSERT INTO categories (id, name, ticket_type, description, is_active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (id) DO UPDATE SET ticket_type = EXCLUDED.ticket_type`,
        [categoryId, item.name, item.type, `Klasifikasi pekerjaan ${item.name}`]
      );
      for (const [index, subName] of item.items.entries()) {
        await client.query(
          `INSERT INTO subcategories (id, name, category_id, is_active)
           VALUES ($1, $2, $3, true)
           ON CONFLICT (id) DO NOTHING`,
          [`${categoryId}-${index + 1}`, subName, categoryId]
        );
      }
    }

    // Disable public self-registration once on initial production hardening, or when explicitly requested
    const { rowCount: regAlreadyHardened } = await client.query(
      "SELECT 1 FROM production_cleanup_archive WHERE reason = $1",
      [REGISTRATION_LOCK_REASON]
    );

    if (forceDisableRegistration || !regAlreadyHardened) {
      await client.query(
        `INSERT INTO system_settings (id, key, value, description, updated_at)
         VALUES ($1, 'allow_registration', 'false', 'Allow public registration', now())
         ON CONFLICT (key) DO UPDATE SET value = 'false', updated_at = now()`,
        [randomUUID()]
      );
      if (!regAlreadyHardened) {
        await client.query(
          "INSERT INTO production_cleanup_archive (id, reason, snapshot) VALUES ($1, $2, $3::jsonb)",
          [randomUUID(), REGISTRATION_LOCK_REASON, JSON.stringify({ previousAllowRegistration: allowRegistration })]
        );
      }
      allowRegistration = false;
    }

    await client.query("COMMIT");
    return {
      demoTicketsCount: 0,
      demoAccountsRemovable: [],
      demoCategoriesRemovable: [],
      allowRegistration,
      isClean: !allowRegistration,
      applied: true,
      archiveId,
      removed: {
        tickets: ticketCleanup.deleted ?? 0,
        accounts: deletedAccountsCount,
        categories: deletedCategoriesCount,
      },
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
