import bcrypt from "bcryptjs";
import pg from "pg";
import { loadEnv } from "./load-env.ts";

/**
 * For local testing only: gives every user the same password (admin@123 unless another is passed), so you can sign in
 * as anyone to check what each role sees. Invited people are made active so they can sign in too.
 *
 *   pnpm db:dev-passwords            -> admin@123
 *   pnpm db:dev-passwords Secret#1   -> Secret#1
 *
 * Refuses to run when NODE_ENV is production, or when DATABASE_URL doesn't point at this machine.
 */
loadEnv();
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
const password = process.argv[2] || "admin@123";
const local = /@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/|host=\/|localhost/.test(url) || url.includes("/tmp");
if (process.env.NODE_ENV === "production" || !local) {
  console.error("Refusing: this only runs against a local database, never production.");
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const hash = await bcrypt.hash(password, 11);
  const r = await client.query("UPDATE users SET password_hash = $1, status = CASE WHEN status = 'invited' THEN 'active' ELSE status END WHERE status <> 'disabled'", [hash]);
  console.log(`Set the password of ${r.rowCount} users to "${password}". Sign in with any of their work emails.`);
} finally {
  await client.end();
}
