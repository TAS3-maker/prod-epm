import type { Db } from "../../../../packages/db/src/index.ts";
import { audit, notify } from "../lib/audit.ts";
import { userId } from "../lib/context.ts";
import { badRequest, forbidden } from "../lib/errors.ts";

/**
 * A client's account manager: the person who does their billing. It can be anyone who can create invoices (an Account
 * Manager, Billing Manager, Admin or the owner). An Account Manager also gets the client in their accounts, as they
 * only see what they are given.
 */
const BILLS = `u.status <> 'disabled' AND (u.is_owner OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND 'invoices.manage' = ANY(r.permissions)))`;
const IS_AM = (u: string) => `EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ${u} AND r.key = 'account_manager')`;

export const billingPeople = async (db: Db) => (await db.query(
  `SELECT u.id, u.name, ${IS_AM("u.id")} AS am,
     coalesce((SELECT string_agg(r.name, ', ' ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), CASE WHEN u.is_owner THEN 'Owner' END) AS roles
   FROM users u WHERE ${BILLS} ORDER BY am DESC, u.name`)).rows as { id: string; name: string; am: boolean; roles: string | null }[];

export async function checkBillingPerson(db: Db, id: string) {
  if (!(await db.query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${BILLS}`, [id])).rowCount) throw badRequest("Pick an account manager who can do billing");
}

/** True when this company sets the account manager per project (on the Account Manager role) instead of on the whole client. */
export const accountManagerPerProject = async (db: Db): Promise<boolean> =>
  (await db.query("SELECT 'clients.am_per_project' = ANY(permissions) AS on FROM roles WHERE key = 'account_manager'")).rows[0]?.on ?? false;

/** Sets a project's account manager (used when managers are per project). Mirrors setClientManager, scoped to the project. */
export async function setProjectManager(db: Db, req: any, projectId: string, uid: string | null, decided = false) {
  const before = (await db.query(`SELECT u.id, u.name FROM projects p JOIN users u ON u.id = p.account_manager_id WHERE p.id = $1 AND ${BILLS}`, [projectId])).rows[0] ?? null;
  if (uid !== (before?.id ?? null) && req.user.accountLimited && !decided) throw forbidden("Ask a Billing Manager or an Admin to change who manages this project");
  if (uid) await checkBillingPerson(db, uid);
  await db.query("UPDATE projects SET account_manager_id = $2 WHERE id = $1", [projectId, uid]);
  if (uid) await db.query(
    `INSERT INTO account_access (tenant_id, user_id, project_id, created_by) SELECT $1, $2, $3, $4 WHERE ${IS_AM("$2::uuid")} ON CONFLICT DO NOTHING`,
    [req.tenant.id, uid, projectId, userId(req)]);
  if (uid === (before?.id ?? null)) return;
  const name = uid ? (await db.query("SELECT name FROM users WHERE id = $1", [uid])).rows[0].name : null;
  await audit(db, req, "project.account_manager", "project", projectId, { changes: { account_manager: [before?.name ?? null, name] } });
}

/** Who does this client's billing now: the one saved on the client or, from before that was saved, the only Account Manager given the client. */
export async function clientManager(db: Db, clientId: string): Promise<{ id: string; name: string } | null> {
  const saved = (await db.query(`SELECT u.id, u.name FROM clients c JOIN users u ON u.id = c.account_manager_id WHERE c.id = $1 AND ${BILLS}`, [clientId])).rows[0];
  if (saved) return saved;
  const given = (await db.query(`SELECT u.id, u.name FROM account_access a JOIN users u ON u.id = a.user_id WHERE a.client_id = $1 AND ${BILLS} AND ${IS_AM("u.id")}`, [clientId])).rows;
  return given.length === 1 ? given[0] : null;
}

/** Sets the client's account manager. Someone who had the client before keeps seeing it, until it's taken out of their accounts in People. */
export async function setClientManager(db: Db, req: any, clientId: string, uid: string | null, decided = false) {
  const before = await clientManager(db, clientId);
  if (uid !== (before?.id ?? null) && req.user.accountLimited && !decided) throw forbidden("Ask a Billing Manager or an Admin to change who manages this client");
  if (uid) await checkBillingPerson(db, uid);
  await db.query("UPDATE clients SET account_manager_id = $2 WHERE id = $1", [clientId, uid]);
  if (uid) await db.query(
    `INSERT INTO account_access (tenant_id, user_id, client_id, created_by) SELECT $1, $2, $3, $4 WHERE ${IS_AM("$2::uuid")} ON CONFLICT DO NOTHING`,
    [req.tenant.id, uid, clientId, userId(req)]);
  if (uid === (before?.id ?? null)) return;
  const name = uid ? (await db.query("SELECT name FROM users WHERE id = $1", [uid])).rows[0].name : null;
  await audit(db, req, "client.account_manager", "client", clientId, { changes: { account_manager: [before?.name ?? null, name] } });
}

/** A won lead got its client: the client takes the account manager picked when the lead was won, unless it already has one. */
export async function managerFromLead(db: Db, req: any, lead: { id: string; title: string; account_manager_id: string | null }, clientId: string) {
  // Per-project companies keep the account manager on the project (set when it's created from the lead), not on the client.
  if (await accountManagerPerProject(db)) return;
  const has = await clientManager(db, clientId);
  const uid = has?.id ?? lead.account_manager_id;
  if (!uid) return;
  if (!has) {
    // An Account Manager can finish onboarding a lead someone else will bill: the choice was made when it was won.
    await setClientManager(db, req, clientId, uid, true);
  }
  if (uid !== lead.account_manager_id) await db.query("UPDATE leads SET account_manager_id = $2 WHERE id = $1", [lead.id, uid]);
  await tellManager(db, req, uid, lead.title, clientId);
}
export async function tellManager(db: Db, req: any, uid: string, title: string, clientId: string) {
  if (uid === userId(req)) return;
  const c = (await db.query("SELECT name FROM clients WHERE id = $1", [clientId])).rows[0];
  await notify(db, [uid], { kind: "lead.converted", title: `New deal for ${c?.name ?? "your client"}: ${title}`, body: "You're the account manager, so its billing is yours.", link: `/clients/${clientId}` });
}
