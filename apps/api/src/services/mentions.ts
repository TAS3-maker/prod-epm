import { userId } from "../lib/context.ts";
import { notify } from "../lib/audit.ts";
import { masked } from "../lib/contacts.ts";

export type Target = { project_id?: string; client_id?: string; lead_id?: string };

/**
 * The people tagged in a text as "@Full Name". The longest name wins, so "@Asha Rao" isn't also taken for someone
 * called Asha. Ids are the people picked from the list: they tell two people with the same name apart.
 */
export function mentionsIn(users: { id: string; name: string }[], text: string, picked: string[] = []): string[] {
  let rest = text.toLowerCase();
  const names = [...new Set(users.map((u) => u.name?.trim().toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const out: string[] = [];
  for (const n of names) {
    // "@Ann" isn't found inside "@Anna", nor in an email address like sue@ann.com.
    const re = new RegExp(`(?<![\\p{L}\\p{N}._-])@${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu");
    if (!re.test(rest)) continue;
    rest = rest.replace(re, " ");
    const same = users.filter((u) => u.name?.trim().toLowerCase() === n).map((u) => u.id);
    const chosen = same.filter((x) => picked.includes(x));
    out.push(...(chosen.length ? chosen : same));
  }
  return out;
}
/** Everyone who can be tagged. Someone who hasn't signed in yet finds it waiting. */
export const taggable = async (db: any) => (await db.query("SELECT id, name FROM users WHERE status <> 'disabled'")).rows as { id: string; name: string }[];

/** Only the paragraphs that name the person: a long description or a note with logins isn't copied into their Inbox. */
const about = (text: string, name: string) => {
  const hit = text.split(/\n\s*\n/).filter((p) => p.toLowerCase().includes(`@${name.trim().toLowerCase()}`));
  return (hit.length ? hit.join("\n\n") : text).slice(0, 2000);
};

/**
 * Puts mentions written outside comments in people's Inbox. Give the text as it was before an edit, so only people who
 * are newly tagged hear about it. "source" says where it was written, e.g. "task details".
 */
export async function saveMentions(req: any, db: any, t: Target & { task_id?: string }, source: string, text: string | null | undefined, before?: string | null) {
  if (!text?.includes("@") || text === before) return;
  const users = await taggable(db), me = userId(req);
  const had = new Set(mentionsIn(users, before ?? ""));
  const fresh = mentionsIn(users, text).filter((x) => !had.has(x));
  if (!fresh.length) return;
  const [table, col, id] = t.project_id ? ["projects", "name", t.project_id] : t.client_id ? ["clients", "name", t.client_id] : ["leads", "title", t.lead_id];
  const place = (await db.query(`SELECT ${col} AS name FROM ${table} WHERE id = $1`, [id])).rows[0]?.name ?? "";
  for (const u of fresh) {
    const body = about(text, users.find((x) => x.id === u)!.name);
    const item = (await db.query(
      `INSERT INTO inbox_items (tenant_id, user_id, kind, source, body, created_by, project_id, task_id, client_id, lead_id) VALUES ($1,$2,'mention',$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [req.tenant.id, u, source, body, me, t.project_id ?? null, t.task_id ?? null, t.client_id ?? null, t.lead_id ?? null])).rows[0];
    await notify(db, [u], { kind: "comment.mention", inAppOnly: u === me, title: `${u === me ? "You mentioned yourself" : `${req.user.name} mentioned you`} in the ${source} of ${place}`, body: (t.lead_id ? masked(body) : body).slice(0, 200), link: `/inbox?c=${item.id}` });
  }
}
