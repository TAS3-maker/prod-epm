import { randomUUID } from "node:crypto";
import type { Db } from "../../../../packages/db/src/index.ts";
import type { UserCtx } from "./context.ts";

/**
 * Account Managers work like a Billing Manager, for some clients, projects, teams or departments only. The limit is kept by
 * the database (row-level security, migration 036): once limitToAccounts has run, every query of the request sees only
 * their projects and what hangs on them, so routes don't need their own checks.
 */
export async function limitToAccounts(db: Db, user: UserCtx, on = true) {
  const a = (await db.query(
    `WITH p AS (SELECT account_projects($1) AS id),
       c AS (SELECT client_id AS id FROM account_access WHERE user_id = $1 AND client_id IS NOT NULL UNION SELECT pr.client_id FROM projects pr JOIN p ON p.id = pr.id)
     SELECT coalesce((SELECT string_agg(id::text, ',') FROM p), '') AS projects, coalesce((SELECT string_agg(id::text, ',') FROM c), '') AS clients,
       ARRAY(SELECT m.user_id FROM project_members m JOIN p ON p.id = m.project_id UNION SELECT e.user_id FROM time_entries e JOIN p ON p.id = e.project_id
         UNION SELECT reports_under($1) UNION SELECT $1::uuid) AS people`, [user.id])).rows[0];
  user.accountPeople = a.people;
  if (on) await db.query("SELECT set_config('app.scope_projects', $1, true), set_config('app.scope_clients', $2, true), set_config('app.scope_user', $3, true)", [a.projects, a.clients, user.id]);
}

const limitedUser = async (db: Db): Promise<string | null> => (await db.query("SELECT nullif(current_setting('app.scope_user', true), '') AS u")).rows[0].u;

/**
 * Runs fn with the whole company in view, for numbers that are wrong in part: a plan's project count, or whether a
 * person's day is filled. What it returns must not name other accounts or show their money.
 */
export async function wholeCompany<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  const uid = await limitedUser(db);
  if (!uid) return fn();
  await db.query("SELECT set_config('app.scope_user', '', true)");
  // Put back even when fn fails: an import carries on with its next row after an error.
  const restore = () => db.query("SELECT set_config('app.scope_user', $1, true)", [uid]);
  let out: T;
  try { out = await fn(); } catch (e) { await restore().catch(() => {}); throw e; }
  await restore();
  return out;
}

/**
 * The id for a new client or project. When an Account Manager adds it, it becomes theirs straight away: kept in their
 * access list (so it can be taken away again later) and visible for the rest of this request.
 */
export async function newAccountId(db: Db, kind: "client" | "project", clientId?: string): Promise<string> {
  const id = randomUUID();
  const uid = await limitedUser(db);
  if (!uid) return id;
  await db.query(`SELECT set_config('app.scope_${kind}s', concat_ws(',', nullif(current_setting('app.scope_${kind}s', true), ''), $1::text), true)`, [id]);
  pending.set(db, [...(pending.get(db) ?? []), { uid, id, kind, clientId }]);
  return id;
}
const pending = new WeakMap<Db, { uid: string; id: string; kind: "client" | "project"; clientId?: string }[]>();
/** Call once the row from newAccountId is saved. A project under a client they were given needs no entry of its own. */
export async function keepNewAccount(db: Db, id: string) {
  const n = (pending.get(db) ?? []).find((x) => x.id === id);
  if (!n) return;
  pending.delete(db);
  if (n.kind === "project" && n.clientId && (await db.query("SELECT 1 FROM account_access WHERE user_id = $1 AND client_id = $2", [n.uid, n.clientId])).rowCount) return;
  await db.query(`INSERT INTO account_access (tenant_id, user_id, ${n.kind}_id, created_by) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $1) ON CONFLICT DO NOTHING`, [n.uid, id]);
}

/** Drops Account Managers who don't handle this project, so a notice about its money doesn't reach them. Without a project, drops them all. */
export async function handlesProject(db: Db, ids: (string | null | undefined)[], projectId: string | null): Promise<string[]> {
  const list = [...new Set(ids.filter(Boolean) as string[])];
  if (!list.length) return [];
  return (await db.query("SELECT x AS id FROM unnest($1::uuid[]) x WHERE NOT account_limited(x) OR ($2::uuid IS NOT NULL AND $2 IN (SELECT account_projects(x)))", [list, projectId])).rows.map((r) => r.id);
}
