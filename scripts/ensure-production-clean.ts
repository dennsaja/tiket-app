import { Pool } from "pg";
import dotenv from "dotenv";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { auditAndCleanProductionData } from "../src/lib/production/production-mode";

dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 8000,
  });

  try {
    const client = await pool.connect();
    try {
      await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS username varchar(50)");
      await client.query("CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users (username)");
      await client.query("ALTER TABLE categories ADD COLUMN IF NOT EXISTS ticket_type varchar(50)");

      // Ensure requested technician accounts exist without overwriting existing passwords
      const defaultHash = await bcrypt.hash("12345678", 12);
      const techAccounts = [
        { username: "uqi", email: "uqi@helpdesk.local", name: "Uqi", role: "agent" },
        { username: "kiky", email: "kiky@helpdesk.local", name: "Kiky", role: "agent" },
        { username: "repan", email: "repan@helpdesk.local", name: "Repan", role: "agent" },
      ];
      for (const acc of techAccounts) {
        const existing = await client.query(
          "SELECT id FROM users WHERE lower(email) = lower($1) OR lower(username) = lower($2) LIMIT 1",
          [acc.email, acc.username]
        );
        if (!existing.rowCount) {
          await client.query(
            `INSERT INTO users (id, username, email, name, password_hash, role, is_active, email_verified, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, true, now(), now(), now())`,
            [randomUUID(), acc.username, acc.email, acc.name, defaultHash, acc.role]
          );
        }
      }
    } finally {
      client.release();
    }

    const result = await auditAndCleanProductionData(pool, true, false);
    console.log(JSON.stringify(result));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Production cleanup hook failed:", error?.code || error?.message || error);
  process.exitCode = 1;
});
