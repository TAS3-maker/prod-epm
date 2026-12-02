import { z } from "zod";
import { can, userId } from "../lib/context.ts";
import { forbidden, notFound } from "../lib/errors.ts";
import { notify } from "../lib/audit.ts";
import { LEAD_UNREVIEWED } from "../../../../packages/shared/src/index.ts";

/**
 * Comments are the same on projects, clients and leads: @mentions, one level of replies, emoji reactions and the
 * Inbox. This file holds the parts they share, so a comment on a lead behaves exactly like one on a project.
 */
export type Target = { project_id?: string; client_id?: string; lead_id?: string };
const uuid = z.string().uuid();
export const commentInput = z.object({ body: z.string().min(1).max(5000), taskId: uuid.nullable().optional(), parentId: uuid.nullable().optional(), mentionIds: z.array(uuid).max(50).optional() });

/** Reactions on a comment, as a JSON list. */
export const REACTIONS_SQL = `(SELECT coalesce(json_agg(json_build_object('emoji', x.emoji, 'user_id', x.user_id, 'name', xu.name)), '[]') FROM comment_reactions x JOIN users xu ON xu.id = x.user_id WHERE x.comment_id = c.id) AS reactions`;

/** Was this person tagged or replied to anywhere in the thread? Then they may read and answer it. */
export async function invitedTo(req: any, db: any, rootId: string) {
  return !!(await db.query("SELECT 1 FROM inbox_items i JOIN comments x ON x.id = i.comment_id WHERE i.user_id = $1 AND (x.id = $2 OR x.parent_id = $2) LIMIT 1", [userId(req), rootId])).rowCount;
}

/** Whether the person can see what a comment is attached to: the project, the client, or the lead. */
export async function canSee(req: any, db: any, t: Target) {
  const uid = userId(req);
  if (t.project_id) {
    return !!(await db.query(
      `SELECT 1 FROM projects p WHERE p.id = $1 AND ($2 OR p.pm_user_id = $3 OR p.sales_user_id = $3 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $3))`,
      [t.project_id, can(req, "projects.view_all"), uid])).rowCount;
  }
  if (t.client_id) return can(req, "clients.view") || can(req, "projects.view_all") || can(req, "invoices.view");
  if (t.lead_id) {
    const l = (await db.query("SELECT bringer_id, caller_id, status FROM leads WHERE id = $1", [t.lead_id])).rows[0];
    if (!l) return false;
    return can(req, "leads.view_all") || l.bringer_id === uid || l.caller_id === uid || (can(req, "leads.approve") && LEAD_UNREVIEWED.includes(l.status));
  }
  return false;
}

/** Throws unless the person can see the comment's thread (on the record, or because they were brought into it). */
export async function requireThread(req: any, db: any, c: any) {
  if (!c) throw notFound("Comment not found");
  if (await invitedTo(req, db, c.parent_id ?? c.id)) return;
  if (!(await canSee(req, db, c))) throw notFound("Comment not found");
}

/** The name people see for where a comment lives ("Acme · Lead", a task on a project, …). */
async function placeOf(db: any, t: Target, taskId: string | null) {
  if (t.project_id) {
    const p = (await db.query("SELECT name FROM projects WHERE id = $1", [t.project_id])).rows[0];
    const task = taskId ? (await db.query("SELECT title, assignee_id FROM tasks WHERE id = $1", [taskId])).rows[0] ?? null : null;
    return { place: task ? `${task.title} · ${p?.name}` : p?.name ?? "a project", assignee: task?.assignee_id ?? null };
  }
  if (t.client_id) return { place: `client ${(await db.query("SELECT name FROM clients WHERE id = $1", [t.client_id])).rows[0]?.name ?? ""}`.trim(), assignee: null };
  return { place: `lead ${(await db.query("SELECT title FROM leads WHERE id = $1", [t.lead_id])).rows[0]?.title ?? ""}`.trim(), assignee: null };
}

/**
 * Saves a comment or reply and fills everyone's Inbox: the people @mentioned (picked from the list or typed as
 * "@Full Name"), the others in a reply thread, and a task's assignee.
 */
export async function saveComment(req: any, db: any, t: Target, raw: unknown) {
  const b = commentInput.parse(raw);
  const me = userId(req);
  let taskId = t.project_id ? b.taskId ?? null : null;
  let parent: any = null;
  if (b.parentId) {
    parent = (await db.query("SELECT * FROM comments WHERE id = $1", [b.parentId])).rows[0];
    const same = parent && (t.project_id ? parent.project_id === t.project_id : t.client_id ? parent.client_id === t.client_id : parent.lead_id === t.lead_id);
    if (!same) throw notFound("Comment not found");
    if (parent.parent_id) parent = (await db.query("SELECT * FROM comments WHERE id = $1", [parent.parent_id])).rows[0]; // one level of replies
    taskId = parent.task_id;
  }
  if (!(parent && (await invitedTo(req, db, parent.id))) && !(await canSee(req, db, t))) throw forbidden();
  const users = (await db.query("SELECT id, name FROM users WHERE status = 'active'")).rows as { id: string; name: string }[];
  const text = b.body.toLowerCase();
  const known = new Set(users.map((u) => u.id));
  const typed = users.filter((u) => u.name && text.includes(`@${u.name.toLowerCase()}`)).map((u) => u.id);
  const mentioned = [...new Set([...(b.mentionIds ?? []).filter((x) => known.has(x) && text.includes("@")), ...typed])].filter((x) => x !== me);
  const c = (await db.query(
    "INSERT INTO comments (tenant_id, project_id, task_id, client_id, lead_id, parent_id, body, created_by, mentions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
    [req.tenant!.id, t.project_id ?? null, taskId, t.client_id ?? null, t.lead_id ?? null, parent?.id ?? null, b.body, me, mentioned])).rows[0];

  const { place, assignee } = await placeOf(db, t, taskId);
  const link = `/inbox?c=${c.id}`;
  const add = async (ids: string[], kind: "mention" | "reply" | "assigned") => {
    const fresh = [...new Set(ids)].filter((x) => x && x !== me);
    for (const u of fresh) await db.query("INSERT INTO inbox_items (tenant_id, user_id, kind, comment_id) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, comment_id) DO NOTHING", [req.tenant!.id, u, kind, c.id]);
    return fresh;
  };
  const m = await add(mentioned, "mention");
  await notify(db, m, { kind: "comment.mention", title: `${req.user!.name} mentioned you on ${place}`, body: b.body.slice(0, 200), link });
  if (parent) {
    const thread = (await db.query("SELECT DISTINCT created_by FROM comments WHERE (id = $1 OR parent_id = $1) AND created_by IS NOT NULL", [parent.id])).rows.map((r: any) => r.created_by);
    const r = await add(thread.filter((x: string) => !m.includes(x)), "reply");
    await notify(db, r, { kind: "comment.reply", title: `${req.user!.name} replied on ${place}`, body: b.body.slice(0, 200), link });
  }
  if (assignee && !m.includes(assignee)) await add([assignee], "assigned");
  return c;
}

/** Comments on a client or lead for its activity panel, newest first, with replies and reactions. */
export async function commentRows(db: any, col: "client_id" | "lead_id", id: string, limit = 300) {
  return (await db.query(
    `SELECT c.id, 'comment' AS kind, c.body, c.created_at AS at, u.name AS who, c.created_by, c.parent_id, ${REACTIONS_SQL}
     FROM comments c LEFT JOIN users u ON u.id = c.created_by WHERE c.${col} = $1 ORDER BY c.created_at DESC LIMIT $2`, [id, limit])).rows;
}

/** Adds reactions to feed items that aren't comments (sheets, approvals, changes, calls, events), keyed by item id. */
export async function withItemReactions(db: any, items: any[]) {
  const ids = items.filter((x) => x.kind !== "comment").map((x) => String(x.id));
  if (!ids.length) return items;
  const rows = (await db.query(
    "SELECT r.target, r.emoji, r.user_id, u.name FROM activity_reactions r JOIN users u ON u.id = r.user_id WHERE r.target = ANY($1)", [ids])).rows;
  const by = new Map<string, any[]>();
  for (const r of rows) by.set(r.target, [...(by.get(r.target) ?? []), { emoji: r.emoji, user_id: r.user_id, name: r.name }]);
  return items.map((x) => (x.kind === "comment" ? x : { ...x, reactions: by.get(String(x.id)) ?? [] }));
}
