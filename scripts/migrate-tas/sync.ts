/**
 * Brings what changed in the old EPM (Laravel, MySQL) since the first import into the eszy company, without
 * touching the old EPM (it reads a copy) and without duplicating anything already in eszy.
 *
 *   MYSQL_URL=mysql://user:pass@host:3306/epm \
 *   MIGRATION_DATABASE_URL=postgres://eszy_owner:...@host/eszy \
 *   pnpm tsx scripts/migrate-tas/sync.ts --slug techarchsoftwares [--since 2026-11-27] [--dry-run]
 *
 * - People: new people are added (with their old password, roles, team and reporting manager); people deactivated
 *   in the old EPM are deactivated here. Nobody else's password, roles or settings are changed.
 * - Clients, projects and tasks: new ones are added; projects get their latest status and anyone newly assigned.
 *   Records are matched to what's already here (clients by name, projects by name and creation time, tasks by
 *   title) and remembered in import_links, so the next sync matches them straight away.
 * - Sheets: every person-day the old EPM has for a date from --since on (default: a week before the latest day
 *   already here), or that it changed since then, is replaced with the old EPM's version: entries, status, approver
 *   and times. Days with hours already on an invoice in eszy are left alone.
 * - Leave and WFH requests from --since on: new ones are added, changed statuses are updated.
 * Everything runs in one transaction as eszy_app (row-level security keeps it to this company). --dry-run counts
 * what would change and writes nothing.
 */
import mysql from "mysql2/promise";
import pg from "pg";
import { creditLeave } from "../../packages/db/src/provision";

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "true" : all[i + 1]] : [])).filter((x) => x.length));
const SLUG = args.slug ?? "techarchsoftwares";
const DRY = args["dry-run"] === "true";
if (!process.env.MYSQL_URL || !process.env.MIGRATION_DATABASE_URL) throw new Error("Set MYSQL_URL and MIGRATION_DATABASE_URL");
if (args.since && !/^\d{4}-\d{2}-\d{2}$/.test(args.since)) throw new Error("--since takes a date like 2026-11-27");

const report: Record<string, number> = {};
const notes: string[] = [];
const count = (k: string, n = 1) => (report[k] = (report[k] ?? 0) + n);

// ---- the same readings of old EPM data as the first import (scripts/migrate-tas/migrate.ts) ----
const roleKeyFor = (name: string): string => {
  const n = name.toLowerCase();
  if (/super|admin|owner|director|ceo/.test(n)) return "admin";
  if (/bill|account|finance/.test(n)) return "billing_manager";
  if (/hr|human/.test(n)) return "hr";
  if (/sales.*(tl|lead|head|manager)|bd.*(head|manager)/.test(n)) return "sales_tl";
  if (/sales|bd|business dev/.test(n)) return "sales";
  if (/project manager|\bpm\b/.test(n)) return "project_manager";
  if (/\btl\b|team lead|lead/.test(n)) return "team_lead";
  return "employee";
};
const hhmm = (s: string | null | undefined) => {
  if (!s) return 0;
  const m = /^(\d{1,3}):(\d{2})/.exec(String(s));
  return m ? Number(m[1]) * 60 + Number(m[2]) : Math.round(Number(s) * 60) || 0;
};
const json = <T>(v: unknown, fallback: T): T => {
  if (v == null || v === "") return fallback;
  let x: unknown = v;
  for (let i = 0; i < 3 && typeof x === "string"; i++) { try { x = JSON.parse(x); } catch { return (i ? x : fallback) as T; } }
  return (x ?? fallback) as T;
};
const ids = (v: unknown): number[] => { const x = json<unknown>(v, null); return (Array.isArray(x) ? x : x == null ? [] : [x]).map(Number).filter((n) => Number.isFinite(n) && n > 0); };
const catFor = (name: string) => (/no[\s-]?work|idle/i.test(name) ? "no_work" : /non[\s-]?billable|in[\s-]?house|product|internal|meeting|training|learning/i.test(name) ? "inhouse" : "billable");
const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? "").slice(0, 10));
const sheetStatus = (s: string) => (/approv/i.test(s) ? "approved" : /reject/i.test(s) ? "rejected" : /pend|submit|backdat/i.test(s) ? "submitted" : "draft");
/**
 * The old EPM approves and rejects each entry; eszy keeps that on the entry (review) and gives the day one status:
 * approved when every entry is, waiting while any entry is, sent back when the rest were rejected.
 */
const dayStatus = (st: string[]) => (st.every((x) => x === "approved") ? "approved" : st.some((x) => x === "submitted") ? "submitted" : st.some((x) => x === "rejected") ? "rejected" : st.some((x) => x === "approved") ? "submitted" : "draft");
const leaveStatus = (s: string) => (/approv/i.test(s) ? "approved" : /reject|declin/i.test(s) ? "rejected" : /cancel/i.test(s) ? "cancelled" : "pending");
const projStatus = (s: unknown) => { const st = String(s ?? "").toLowerCase(); return /complete|closed|done|ended/.test(st) ? "ended" : /hold|pause/.test(st) ? "paused" : "active"; };

async function tableExists(my: mysql.Connection, t: string) { const [r] = await my.query("SHOW TABLES LIKE ?", [t]); return (r as any[]).length > 0; }
async function rows(my: mysql.Connection, sql: string, params: unknown[] = []) { const [r] = await my.query(sql, params); return r as any[]; }

async function main() {
  const my = await mysql.createConnection({ uri: process.env.MYSQL_URL!, dateStrings: true });
  const pgc = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await pgc.connect();
  await pgc.query("BEGIN");
  await pgc.query("SET LOCAL ROLE eszy_app");
  try {
    const tid = (await pgc.query("SELECT id FROM tenants WHERE slug = $1", [SLUG])).rows[0]?.id as string | undefined;
    if (!tid) throw new Error(`No company ${SLUG}. Run the first import (import-tas) instead.`);
    await pgc.query("SELECT set_config('app.tenant_id', $1, true)", [tid]);
    const q = (sql: string, p: unknown[] = []) => pgc.query(sql, p);
    const since = args.since ?? (await q("SELECT to_char(coalesce(max(date), current_date) - 7, 'YYYY-MM-DD') AS d FROM sheets")).rows[0].d as string;
    console.log(`Syncing changes from ${since} on${DRY ? " (dry run)" : ""}.`);

    // import_links remembers which old record each eszy record came from.
    const links = new Map<string, string>((await q("SELECT kind, old_id, new_id FROM import_links")).rows.map((r) => [`${r.kind}:${r.old_id}`, r.new_id]));
    const link = async (kind: string, oldId: number, newId: string) => {
      if (links.get(`${kind}:${oldId}`) === newId) return;
      links.set(`${kind}:${oldId}`, newId);
      await q("INSERT INTO import_links (tenant_id, kind, old_id, new_id) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, kind, old_id) DO UPDATE SET new_id = EXCLUDED.new_id", [tid, kind, oldId, newId]);
    };
    const lookup = async (table: string, name: string, extra: Record<string, unknown> = {}): Promise<string | null> => {
      const n = String(name ?? "").trim();
      if (!n) return null;
      const found = (await q(`SELECT id FROM ${table} WHERE lower(name) = lower($1)`, [n])).rows[0];
      if (found) return found.id as string;
      const cols = ["tenant_id", "name", ...Object.keys(extra)];
      return (await q(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`, [tid, n, ...Object.values(extra)])).rows[0].id as string;
    };

    // ---------- departments and teams (by name) ----------
    const deptMap = new Map<number, string>();
    if (await tableExists(my, "departments")) for (const d of await rows(my, "SELECT * FROM departments")) deptMap.set(Number(d.id), (await lookup("departments", d.name))!);
    const teamMap = new Map<number, string>();
    for (const t of await rows(my, "SELECT * FROM teams")) {
      const found = (await q("SELECT id FROM teams WHERE lower(name) = lower($1)", [t.name])).rows[0]?.id;
      if (found) teamMap.set(Number(t.id), found);
      else { teamMap.set(Number(t.id), (await q("INSERT INTO teams (tenant_id, name, department_id) VALUES ($1,$2,$3) RETURNING id", [tid, t.name, deptMap.get(Number(t.department_id)) ?? null])).rows[0].id); count("new teams"); }
    }

    // ---------- people (by email) ----------
    const roleIds = Object.fromEntries((await q("SELECT key, id FROM roles")).rows.map((r) => [r.key, r.id]));
    const roleMap = new Map<number, string>((await rows(my, "SELECT * FROM roles")).map((r) => [Number(r.id), roleKeyFor(`${r.name} ${r.role_label ?? r.label ?? ""}`)]));
    const here = new Map<string, { id: string; status: string }>((await q("SELECT lower(email) AS e, id, status FROM users")).rows.map((r) => [r.e, { id: r.id, status: r.status }]));
    const oldUsers = await rows(my, "SELECT * FROM users");
    const userMap = new Map<number, string>();
    const added: any[] = [];
    for (const u of oldUsers) {
      const email = String(u.email ?? "").toLowerCase();
      if (!email) continue;
      const inactive = !!u.inactive_at || String(u.is_active ?? "1") === "0";
      const cur = here.get(email);
      if (cur) {
        userMap.set(Number(u.id), cur.id);
        // Deactivated in the old EPM since the import: deactivate here too (never the other way round).
        if (inactive && cur.status === "active") {
          await q("UPDATE users SET status = 'disabled', deactivated_at = coalesce($2::timestamptz, now()), inactive_from = $3, employment_status = 'inactive' WHERE id = $1",
            [cur.id, u.inactive_date ?? null, u.inactive_date ? day(u.inactive_date) : null]);
          notes.push(`deactivated ${u.name}`);
          count("people deactivated");
        }
        continue;
      }
      const hash = u.password ? String(u.password).replace(/^\$2y\$/, "$2b$") : null;
      const id = (await q(
        "INSERT INTO users (tenant_id, email, name, password_hash, status, team_id, phone, joined_on, created_at, address, emergency_contact_phone, date_of_birth, employee_code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::timestamptz, now()),$10,$11,$12,$13) RETURNING id",
        [tid, email, u.name, hash, inactive ? "disabled" : "active", teamMap.get(ids(u.team_id)[0]) ?? null, u.phone_num ?? "", u.created_at ? day(u.created_at) : null, u.created_at ?? null,
          u.address ?? "", u.emergency_phone_num ?? "", u.dob ? day(u.dob) : null, u.employee_id ? String(u.employee_id) : null],
      )).rows[0].id as string;
      userMap.set(Number(u.id), id);
      const dept = deptMap.get(Number(u.department_id));
      if (dept) await q("UPDATE users SET department_id = $2 WHERE id = $1", [id, dept]);
      const keys = new Set(ids(u.role_id).map((r) => roleMap.get(Number(r)) ?? "employee"));
      if (keys.size === 0) keys.add("employee"); else if (keys.size > 1) keys.delete("employee");
      for (const k of keys) if (roleIds[k]) await q("INSERT INTO user_roles (tenant_id, user_id, role_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [tid, id, roleIds[k]]);
      await creditLeave(pgc as any, tid, id);
      added.push(u);
      notes.push(`added ${u.name} (${email})`);
      count("new people");
    }
    for (const u of added) {
      const mgr = userMap.get(Number(u.reporting_manager_id)) ?? userMap.get(Number(u.tl_id));
      if (mgr) await q("UPDATE users SET reporting_manager_id = $2 WHERE id = $1", [userMap.get(Number(u.id)), mgr]);
    }

    // ---------- clients (linked, else by name) ----------
    const clientMap = new Map<number, string>();
    const clientTable = (await tableExists(my, "clients_master")) ? "clients_master" : "clients";
    const byName = new Map<string, string[]>();
    for (const r of (await q("SELECT id, lower(name) AS n FROM clients ORDER BY created_at")).rows) byName.set(r.n, [...(byName.get(r.n) ?? []), r.id]);
    const taken = new Set(links.size ? [...links.entries()].filter(([k]) => k.startsWith("client:")).map(([, v]) => v) : []);
    for (const c of await rows(my, `SELECT * FROM ${clientTable} ORDER BY id`)) {
      const name = String(c.client_name ?? c.name ?? "Client");
      let id = links.get(`client:${c.id}`);
      if (!id) id = (byName.get(name.toLowerCase()) ?? []).find((x) => !taken.has(x));
      if (!id) {
        id = (await q("INSERT INTO clients (tenant_id, name, company, email, phone, address, country) VALUES ($1,$2,$3,$4,$5,$6,'US') RETURNING id",
          [tid, name, c.company_name ?? "", c.client_email ?? "", c.client_number ?? c.contact_detail ?? "", c.company_address ?? ""])).rows[0].id as string;
        notes.push(`new client ${name}`);
        count("new clients");
      }
      taken.add(id);
      clientMap.set(Number(c.id), id);
      await link("client", Number(c.id), id);
    }
    const fallbackClient = async () => (await q("SELECT id FROM clients WHERE name = 'Imported (no client)' LIMIT 1")).rows[0]?.id
      ?? (await q("INSERT INTO clients (tenant_id, name) VALUES ($1,'Imported (no client)') RETURNING id", [tid])).rows[0].id;

    // ---------- projects (linked, else by name and creation time, else by name and client) ----------
    const sourceMap = new Map<number, string>(), accountMap = new Map<number, string>(), commMap = new Map<number, string>();
    if (await tableExists(my, "project_source")) for (const r of await rows(my, "SELECT * FROM project_source")) sourceMap.set(Number(r.id), (await lookup("project_sources", r.source_name ?? r.name))!);
    if (await tableExists(my, "project_accounts")) for (const r of await rows(my, "SELECT * FROM project_accounts")) accountMap.set(Number(r.id), (await lookup("project_accounts", r.account_name ?? r.name, { source_id: sourceMap.get(Number(r.source_id)) ?? null }))!);
    if (await tableExists(my, "communication_type")) for (const r of await rows(my, "SELECT * FROM communication_type")) commMap.set(Number(r.id), (await lookup("communication_types", r.medium ?? r.name ?? r.type ?? r.communication_type))!);
    const projectMap = new Map<number, string>();
    const projTable = (await tableExists(my, "projects_master")) ? "projects_master" : "projects";
    const relByProject = new Map<number, any>(((await tableExists(my, "project_relations")) ? await rows(my, "SELECT * FROM project_relations") : []).map((r) => [Number(r.project_id), r]));
    const tagNames = new Map<number, string>((await tableExists(my, "tagsactivity")) ? (await rows(my, "SELECT * FROM tagsactivity")).map((t) => [Number(t.id), String(t.name ?? t.tag_name ?? Object.values(t)[1] ?? "")]) : []);
    const takenP = new Set([...links.entries()].filter(([k]) => k.startsWith("project:")).map(([, v]) => v));
    for (const p of await rows(my, `SELECT * FROM ${projTable} ORDER BY id`)) {
      const rel = relByProject.get(Number(p.id));
      const name = String(p.project_name ?? `Project ${p.id}`);
      const clientId = clientMap.get(Number(p.client_id ?? rel?.client_id)) ?? (await fallbackClient());
      let id = links.get(`project:${p.id}`);
      if (!id && p.created_at) id = (await q("SELECT id FROM projects WHERE lower(name) = lower($1) AND created_at = $2::timestamptz AND NOT (id = ANY($3)) LIMIT 1", [name, p.created_at, [...takenP]])).rows[0]?.id;
      if (!id) id = (await q("SELECT id FROM projects WHERE lower(name) = lower($1) AND client_id = $2 AND NOT (id = ANY($3)) ORDER BY created_at LIMIT 1", [name, clientId, [...takenP]])).rows[0]?.id;
      const status = projStatus(p.project_status);
      if (id) {
        // Keep the project's eszy set-up; follow the old EPM's status (ended/paused/active) only.
        const r = await q("UPDATE projects SET status = $2 WHERE id = $1 AND status <> $2 AND status <> 'awaiting_payment' RETURNING id", [id, status]);
        if (r.rowCount) count("project status changes");
      } else {
        const hours = Number(p.project_hours ?? p.total_hours ?? 0) || 0;
        const budget = Math.round((Number(String(p.project_budget ?? p.budget ?? "0").replace(/[^0-9.]/g, "")) || 0) * 100);
        const tag = tagNames.get(Number(p.project_tag_activity)) ?? "";
        const internal = /in-?house|product|no work/i.test(tag);
        id = (await q(
          `INSERT INTO projects (tenant_id, client_id, name, type, billing_type, invoicing, hourly_rate_minor, status, sales_user_id, created_at, description, is_internal, internal_tag, currency, estimator_user_id, caller_user_id)
           VALUES ($1,$2,$3,'hourly','postpaid','one_time',$4,$5,$6, coalesce($7::timestamptz, now()), $8, $9, $10, 'USD', $11, $12) RETURNING id`,
          [tid, clientId, name, internal ? 0 : hours > 0 && budget > 0 ? Math.round(budget / hours) : 0, status, userMap.get(Number(rel?.sales_person_id ?? p.sales_team_id)) ?? null, p.created_at ?? null,
            String(p.project_description ?? ""), internal, internal ? tag : "", userMap.get(Number(rel?.project_estimation_by)) ?? null, userMap.get(Number(rel?.project_call_by)) ?? null],
        )).rows[0].id as string;
        await q("UPDATE projects SET client_cap_minutes = $2, invoice_mode = 'manual', start_date = coalesce(start_date, $3::date) WHERE id = $1", [id, !internal && hours > 0 ? Math.round(hours * 60) : null, p.created_at ? day(p.created_at) : null]);
        const accounts = [...new Set([...ids(rel?.tracking_id), ...ids(rel?.account_id)].map((a) => accountMap.get(a)).filter(Boolean))] as string[];
        await q("UPDATE projects SET source_id = $2, account_id = $3, communication_type_ids = $4 WHERE id = $1",
          [id, sourceMap.get(Number(rel?.source_id ?? rel?.tracking_source_id)) ?? null, accounts[0] ?? null, [...new Set(ids(rel?.communication_id).map((c) => commMap.get(c)).filter(Boolean))]]);
        for (const accId of accounts) await q("INSERT INTO project_trackers (tenant_id, project_id, account_id, label) VALUES ($1,$2,$3,'Imported contract')", [tid, id, accId]);
        notes.push(`new project ${name}`);
        count("new projects");
      }
      takenP.add(id);
      projectMap.set(Number(p.id), id);
      await link("project", Number(p.id), id);
      // Newly assigned people join (nobody is removed: eszy may have changed the team since).
      for (const a of ids(rel?.assignees)) {
        const uid = userMap.get(Number(a));
        if (uid && (await q("INSERT INTO project_members (tenant_id, project_id, user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id", [tid, id, uid])).rowCount) count("people added to projects");
      }
    }
    for (const t of ["project_user", "project_manager_project"]) {
      if (!(await tableExists(my, t))) continue;
      for (const m of await rows(my, `SELECT * FROM ${t}`)) {
        const pid = projectMap.get(Number(m.project_id)), uid = userMap.get(Number(m.user_id ?? m.project_manager_id));
        if (pid && uid && (await q("INSERT INTO project_members (tenant_id, project_id, user_id, role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING user_id", [tid, pid, uid, t === "project_manager_project" ? "pm" : "member"])).rowCount) count("people added to projects");
      }
    }

    // ---------- tasks (linked, else by project and title) ----------
    const taskMap = new Map<number, string>();
    // Two tasks can share a title in a project: each old task takes a different one.
    const takenT = new Set([...links.entries()].filter(([k]) => k.startsWith("task:")).map(([, v]) => v));
    if (await tableExists(my, "tasks")) {
      for (const t of await rows(my, "SELECT * FROM tasks ORDER BY id")) {
        const pid = projectMap.get(Number(t.project_id));
        if (!pid) continue;
        const title = String(t.title ?? t.name ?? `Task ${t.id}`);
        let id = links.get(`task:${t.id}`) ?? (await q("SELECT id FROM tasks WHERE project_id = $1 AND title = $2 AND NOT (id = ANY($3)) ORDER BY created_at LIMIT 1", [pid, title, [...takenT]])).rows[0]?.id;
        if (!id) {
          id = (await q("INSERT INTO tasks (tenant_id, project_id, title, status) VALUES ($1,$2,$3,$4) RETURNING id", [tid, pid, title,
            /done|complete/i.test(String(t.status)) ? "done" : /progress/i.test(String(t.status)) ? "in_progress" : /review|qa/i.test(String(t.status)) ? "review" : "todo"])).rows[0].id as string;
          count("new tasks");
        }
        takenT.add(id);
        taskMap.set(Number(t.id), id);
        await link("task", Number(t.id), id);
      }
    }

    // ---------- sheets: replace each changed person-day with the old EPM's version ----------
    const changed = await rows(my, "SELECT * FROM performa_sheets WHERE work_date >= ? OR updated_at >= ? OR created_at >= ? ORDER BY id", [since, since, since]);
    // Every row of a touched person-day (an older row of the same day must come along, or the day would lose it).
    const dayKeys = new Set<string>();
    for (const s of changed) {
      const items: any[] = (() => { const d = json<any>(s.data, null); return Array.isArray(d) ? d : d ? [d] : []; })();
      for (const e of items) dayKeys.add(`${s.user_id}|${day(e.date ?? s.work_date)}`);
    }
    const dates = [...new Set([...dayKeys].map((k) => k.split("|")[1]))].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const all = dates.length ? await rows(my, "SELECT * FROM performa_sheets WHERE work_date IN (?) ORDER BY id", [dates]) : [];
    type Day = { uid: string; date: string; status: string; by: string | null; created: string | null; updated: string | null; items: any[]; statuses: string[] };
    const days = new Map<string, Day>();
    for (const s of all) {
      const uid = userMap.get(Number(s.user_id));
      if (!uid) continue;
      const items: any[] = (() => { const d = json<any>(s.data, null); return Array.isArray(d) ? d : d ? [d] : []; })();
      for (const e of items) {
        const date = day(e.date ?? s.work_date);
        if (!dayKeys.has(`${s.user_id}|${date}`)) continue;
        const key = `${uid}|${date}`;
        const st = sheetStatus(String(s.status ?? e.status ?? ""));
        const d = days.get(key) ?? { uid, date, status: st, by: null, created: null, updated: null, items: [], statuses: [] };
        d.by = userMap.get(Number(s.approve_rejected_by)) ?? d.by;
        if (s.created_at && (!d.created || s.created_at < d.created)) d.created = s.created_at;
        if (s.updated_at && (!d.updated || s.updated_at > d.updated)) d.updated = s.updated_at;
        d.items.push({ ...e, __status: st });
        d.statuses.push(st);
        d.status = dayStatus(d.statuses);
        days.set(key, d);
      }
    }
    for (const d of days.values()) {
      const cur = (await q("SELECT id FROM sheets WHERE user_id = $1 AND date = $2", [d.uid, d.date])).rows[0];
      if (cur && (await q("SELECT 1 FROM time_entries WHERE sheet_id = $1 AND invoice_id IS NOT NULL LIMIT 1", [cur.id])).rowCount) {
        notes.push(`left alone (hours invoiced in eszy): sheet ${d.date} of ${oldUsers.find((u) => userMap.get(Number(u.id)) === d.uid)?.name ?? d.uid}`);
        count("sheets left alone (invoiced)");
        continue;
      }
      const entries: any[] = [];
      for (const e of d.items) {
        const pid = projectMap.get(Number(e.project_id)), minutes = hhmm(e.time);
        if (!pid || !minutes) { count("sheet entries skipped"); continue; }
        entries.push({ e, pid, minutes });
      }
      if (!entries.length) continue;
      const submitted = d.status !== "draft" ? d.created : null;
      const decided = ["approved", "rejected"].includes(d.status) ? d.updated ?? d.created : null;
      let sheetId: string;
      if (cur) {
        sheetId = cur.id;
        await q("DELETE FROM time_entries WHERE sheet_id = $1", [sheetId]); // its allocations go with it
        await q(`UPDATE sheets SET status = $2, decided_by = $3, submitted_at = CASE WHEN $2 <> 'draft' THEN coalesce($4::timestamptz, submitted_at, now()) END,
                   decided_at = CASE WHEN $2 IN ('approved','rejected') THEN coalesce($5::timestamptz, decided_at, now()) END WHERE id = $1`,
          [sheetId, d.status, d.by, submitted, decided]);
        count("sheets updated");
      } else {
        sheetId = (await q(`INSERT INTO sheets (tenant_id, user_id, date, status, submitted_at, decided_by, decided_at)
             VALUES ($1,$2,$3,$4, CASE WHEN $4 <> 'draft' THEN coalesce($6::timestamptz, now()) END, $5, CASE WHEN $4 IN ('approved','rejected') THEN coalesce($7::timestamptz, $6::timestamptz, now()) END) RETURNING id`,
          [tid, d.uid, d.date, d.status, d.by, submitted, decided])).rows[0].id;
        count("new sheets");
      }
      for (const { e, pid, minutes } of entries) {
        await q("INSERT INTO project_members (tenant_id, project_id, user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [tid, pid, d.uid]);
        const tracked = String(e.is_tracking ?? "").toLowerCase() === "yes";
        const offlineReason = !tracked && e.not_tracked_reason ? String(e.not_tracked_reason) : "";
        const actName = String(e.activity_type ?? "").trim();
        const activity = actName ? await lookup("activity_types", actName, { category: catFor(actName) }) : null;
        await q("INSERT INTO time_entries (tenant_id, sheet_id, user_id, project_id, task_id, date, minutes, description, source, activity_type_id, offline, offline_reason, category, review) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
          [tid, sheetId, d.uid, pid, taskMap.get(Number(e.task_id)) ?? null, d.date, minutes, String(e.narration ?? ""), tracked ? "Upwork" : "eszy", activity, !!offlineReason, offlineReason,
            actName && catFor(actName) === "no_work" ? "no_work" : null, e.__status === "approved" || e.__status === "rejected" ? e.__status : null]);
        count("sheet entries");
      }
      if (d.status === "approved") {
        await q(`INSERT INTO time_allocations (tenant_id, entry_id, billing_line_id, minutes)
                 SELECT e.tenant_id, e.id, bl.id, e.minutes FROM time_entries e LEFT JOIN billing_lines bl ON bl.project_id = e.project_id WHERE e.sheet_id = $1`, [sheetId]);
      }
    }

    // ---------- leave and WFH from --since on ----------
    if (await tableExists(my, "leavespolicy")) {
      const typeIds = new Map<string, string>((await q("SELECT id, lower(name) AS name FROM leave_types")).rows.map((r) => [r.name, r.id]));
      const leaveType = async (name: string, paid: boolean) => {
        const k = (name || "Leave").toLowerCase();
        if (!typeIds.has(k)) typeIds.set(k, (await q("INSERT INTO leave_types (tenant_id, name, yearly_days, paid) VALUES ($1,$2,0,$3) RETURNING id", [tid, name || "Leave", paid])).rows[0].id);
        return typeIds.get(k)!;
      };
      const matchedLeave = new Set<string>();
      for (const l of await rows(my, "SELECT * FROM leavespolicy WHERE end_date >= ? OR start_date >= ? OR updated_at >= ? ORDER BY id", [since, since, since])) {
        const uid = userMap.get(Number(l.user_id));
        if (!uid) continue;
        const start = day(l.start_date), end0 = day(l.end_date || l.start_date), end = end0 < start ? start : end0;
        const half = !!l.halfday_period || /half/i.test(String(l.leave_type));
        const status = leaveStatus(String(l.status));
        if (["yes", "1", "true"].includes(String(l.is_wfh).toLowerCase()) || /wfh|work from home/i.test(String(l.leave_type))) {
          const cur = (await q("SELECT id, status FROM wfh_requests WHERE user_id = $1 AND date = $2 ORDER BY created_at DESC LIMIT 1", [uid, start])).rows[0];
          if (cur) { if (cur.status !== status) { await q("UPDATE wfh_requests SET status = $2 WHERE id = $1", [cur.id, status]); count("WFH statuses updated"); } }
          else { await q("INSERT INTO wfh_requests (tenant_id, user_id, date, kind, reason, status) VALUES ($1,$2,$3,$4,$5,$6)", [tid, uid, start, half ? "half" : "full", l.reason ?? "", status]); count("new WFH requests"); }
          continue;
        }
        const isShort = /short/i.test(String(l.leave_type));
        const period = String(l.halfday_period ?? "").toLowerCase();
        const part = isShort ? "short" : half && start === end ? (/after|second|pm/.test(period) ? "second_half" : "first_half") : "full";
        const typeId = await leaveType(String(l.leave_type ?? "Leave"), Number(l.unpaid_days ?? 0) === 0);
        // The old EPM can hold the same request twice (e.g. a cancelled and an approved one): each old row matches a
        // different eszy request, preferring one with the same status, so runs don't flip statuses back and forth.
        const cur = (await q("SELECT id, status FROM leave_requests WHERE user_id = $1 AND start_date = $2 AND end_date = $3 AND leave_type_id = $4 AND part = $5 AND NOT (id = ANY($7)) ORDER BY (status = $6) DESC, created_at LIMIT 1",
          [uid, start, end, typeId, part, status, [...matchedLeave]])).rows[0];
        if (cur) matchedLeave.add(cur.id);
        if (cur) {
          if (cur.status !== status) { await q("UPDATE leave_requests SET status = $2, decided_by = coalesce($3, decided_by) WHERE id = $1", [cur.id, status, userMap.get(Number(l.approved_bymanager)) ?? null]); count("leave statuses updated"); }
          continue;
        }
        const days = Number(l.deducted_days ?? l.paid_days ?? 0) || (half ? 0.5 : 1);
        await q("INSERT INTO leave_requests (tenant_id, user_id, leave_type_id, start_date, end_date, half_day, days, reason, status, decided_by, part, short_minutes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
          [tid, uid, typeId, start, end, half && start === end, days, l.reason ?? "", status, userMap.get(Number(l.approved_bymanager)) ?? null, part, isShort && Number(l.total_hours) > 0 ? Math.round(Number(l.total_hours) * 60) : null]);
        count("new leave requests");
      }
    }

    if (DRY) { await pgc.query("ROLLBACK"); console.log("DRY RUN: nothing was written."); }
    else await pgc.query("COMMIT");
    console.table(report);
    for (const n of notes.slice(0, 60)) console.log(`- ${n}`);
    if (notes.length > 60) console.log(`… and ${notes.length - 60} more`);
  } catch (e) {
    await pgc.query("ROLLBACK");
    throw e;
  } finally {
    await my.end();
    await pgc.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
