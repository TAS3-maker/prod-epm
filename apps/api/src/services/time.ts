import type { Db } from "../../../../packages/db/src/index.ts";
import type { CompanySettings } from "../../../../packages/shared/src/index.ts";
import { formatMinutes } from "../../../../packages/shared/src/index.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { dayOfWeek, periodBounds } from "../lib/dates.ts";

export interface EntryInput { projectId: string; taskId?: string | null; minutes: number; description: string; source: string; activityTypeId?: string | null; category?: "billable" | "inhouse" | "no_work" | null; trackerId?: string | null; offline?: boolean; offlineReason?: string; nonprojectActivityId?: string | null; relatedProjectId?: string | null }

/** Project cap = total minutes of all its billing lines. Null when a postpaid project has no lines yet. */
export async function projectCap(db: Db, projectId: string): Promise<number | null> {
  const r = (await db.query("SELECT count(*)::int AS n, coalesce(sum(minutes),0)::int AS m FROM billing_lines WHERE project_id = $1", [projectId])).rows[0];
  return r.n ? r.m : null;
}

/** Minutes already logged on a project (all sheets except rejected ones being edited), optionally within dates. */
export async function loggedMinutes(db: Db, projectId: string, opts: { excludeSheetId?: string; from?: string; to?: string; userId?: string } = {}) {
  const r = (
    await db.query(
      `SELECT coalesce(sum(e.minutes),0)::int AS m FROM time_entries e
       WHERE e.project_id = $1 AND ($2::uuid IS NULL OR e.sheet_id <> $2) AND ($3::date IS NULL OR e.date >= $3) AND ($4::date IS NULL OR e.date <= $4)
         AND ($5::uuid IS NULL OR e.user_id = $5)`,
      [projectId, opts.excludeSheetId ?? null, opts.from ?? null, opts.to ?? null, opts.userId ?? null],
    )
  ).rows[0];
  return r.m as number;
}

/**
 * What's left on a project: overall and in the period that contains `date`. The period limit is the employee hour
 * authorization; when it applies to each employee (not the team), pass the person to get their own hours.
 */
export async function projectRemaining(db: Db, project: any, date: string, weekStartsOn: number, excludeSheetId?: string, userId?: string) {
  // The project's total cap: fixed price has billing lines; hourly uses the overall client cap. Retainer has no total.
  const cap = (await projectCap(db, project.id)) ?? (project.type === "hourly" ? project.client_cap_minutes ?? null : null);
  const used = await loggedMinutes(db, project.id, { excludeSheetId });
  let periodCap: number | null = null, periodUsed = 0, period: { start: string; end: string } | null = null;
  if (project.billing_cap_minutes && project.billing_period) {
    period = periodBounds(date, project.billing_period, weekStartsOn);
    periodCap = project.billing_cap_minutes;
    periodUsed = await loggedMinutes(db, project.id, { excludeSheetId, from: period.start, to: period.end, userId: project.auth_scope === "per_employee" ? userId : undefined });
  }
  // A retainer's cap is the hours its fee covers each period (week or month retainers only).
  let retainerCap: number | null = null, retainerUsed = 0, retainerPeriod: { start: string; end: string } | null = null;
  if (project.type === "retainer" && project.retainer_kind === "hours" && project.retainer_minutes && (project.invoice_frequency === "week" || project.invoice_frequency === "month")) {
    retainerPeriod = periodBounds(date, project.invoice_frequency, weekStartsOn);
    retainerCap = project.retainer_minutes;
    retainerUsed = await loggedMinutes(db, project.id, { excludeSheetId, from: retainerPeriod.start, to: retainerPeriod.end });
  }
  return {
    projectCap: cap, projectUsed: used, projectLeft: cap === null ? null : cap - used,
    periodCap, periodUsed, periodLeft: periodCap === null ? null : periodCap - periodUsed, period,
    retainerCap, retainerUsed, retainerLeft: retainerCap === null ? null : retainerCap - retainerUsed, retainerPeriod,
  };
}

/**
 * A project's hours split into tasks: the cap (all billing lines, extra hours included), how much is already given to tasks,
 * and what's left to give out. Projects without a cap have no limit.
 */
export async function taskBudget(db: Db, projectId: string, excludeTaskId?: string) {
  // The billing cap when there is one; otherwise the task hours the PM set for the project.
  const cap = (await projectCap(db, projectId)) ?? (await db.query("SELECT task_budget_minutes FROM projects WHERE id = $1", [projectId])).rows[0]?.task_budget_minutes ?? null;
  const allocated = Number((await db.query(
    "SELECT coalesce(sum(estimated_minutes),0) AS m FROM tasks WHERE project_id = $1 AND ($2::uuid IS NULL OR id <> $2)", [projectId, excludeTaskId ?? null])).rows[0].m);
  return { cap, allocated, available: cap === null ? null : Math.max(0, cap - allocated) };
}

async function getOrCreateSheet(db: Db, tenantId: string, userId: string, date: string) {
  await db.query("INSERT INTO sheets (tenant_id, user_id, date) VALUES ($1,$2,$3) ON CONFLICT (user_id, date) DO NOTHING", [tenantId, userId, date]);
  return (await db.query("SELECT * FROM sheets WHERE user_id = $1 AND date = $2 FOR UPDATE", [userId, date])).rows[0];
}

/**
 * Saves a person's daily sheet. Hours past the project cap or the billing cap are blocked,
 * so nobody works unpaid hours by accident. Approved or submitted sheets can't be changed.
 */
/** The company's hidden internal client: internal work and non-project time hang on it. */
export async function systemClientId(db: Db, tenantId: string): Promise<string> {
  const c = (await db.query("SELECT id FROM clients WHERE is_system LIMIT 1")).rows[0];
  if (c) return c.id;
  return (await db.query("INSERT INTO clients (tenant_id, name, company, country, is_system, status) VALUES ($1,'Internal','', 'IN', true, 'inactive') RETURNING id", [tenantId])).rows[0].id;
}

/**
 * The company's hidden "Non-project time" project (and the hidden internal client it hangs on), created on first use.
 * Everyone can log on it without being a member; it has no caps and is never billed.
 */
export async function nonProjectId(db: Db, tenantId: string): Promise<string> {
  const p = (await db.query("SELECT id FROM projects WHERE system_kind = 'nonproject'")).rows[0];
  if (p) return p.id;
  const c = { id: await systemClientId(db, tenantId) };
  return (await db.query(
    `INSERT INTO projects (tenant_id, client_id, name, type, billing_type, hourly_rate_minor, is_internal, status, system_kind, allow_offline_hours, description)
     VALUES ($1,$2,'Non-project time','hourly','postpaid',0,true,'active','nonproject',false,'Time not spent on a project: no work, meetings, research and training. Never billed.')
     ON CONFLICT DO NOTHING RETURNING id`, [tenantId, c.id])).rows[0]?.id ?? (await db.query("SELECT id FROM projects WHERE system_kind = 'nonproject'")).rows[0].id;
}

export async function saveSheet(db: Db, tenantId: string, userId: string, date: string, entries: EntryInput[], settings: CompanySettings, today: string) {
  if (date > today) throw badRequest("You can't fill a sheet for a future date");
  const sheet = await getOrCreateSheet(db, tenantId, userId, date);
  if (sheet.status === "submitted") throw conflict("This sheet is waiting for approval. Ask your TL to send it back to change it.");
  if (sheet.status === "approved") throw conflict("This sheet is approved and locked");
  const total = entries.reduce((a, e) => a + e.minutes, 0);
  if (total > 24 * 60) throw badRequest("A day can't have more than 24 hours");
  // A working day can't go over its hours: 8h 30m in the office, 10h on a WFH day, less with leave. Days off have no limit.
  const exp = settings.policies.dayLimit ? await expectedMinutes(db, userId, date, settings) : { minutes: 0, reason: "" };
  if (settings.policies.dayLimit && exp.minutes > 0 && total > exp.minutes) {
    throw badRequest(`${exp.reason}: a day can have at most ${formatMinutes(exp.minutes)}. You have ${formatMinutes(total)}, so take off ${formatMinutes(total - exp.minutes)}.`, { expected: exp.minutes, logged: total });
  }

  // Non-project time needs an activity; it takes its kind of work (no work or in-house) from it and has no task.
  const np = entries.some((e) => e.nonprojectActivityId) ? await nonProjectId(db, tenantId) : (await db.query("SELECT id FROM projects WHERE system_kind = 'nonproject'")).rows[0]?.id ?? null;
  const npCat = new Map<string, string>();
  for (const e of entries) {
    if (e.nonprojectActivityId && e.projectId !== np) e.projectId = np!;
    if (np && e.projectId === np) {
      if (!e.nonprojectActivityId) throw badRequest("Pick what the non-project time was, e.g. Team meeting or Waiting for client");
      const a = (await db.query("SELECT id, category FROM nonproject_activities WHERE id = $1", [e.nonprojectActivityId])).rows[0];
      if (!a) throw badRequest("That non-project activity isn't in the list");
      npCat.set(e.nonprojectActivityId, a.category);
      e.taskId = null;
      if (e.relatedProjectId) {
        const rp = (await db.query("SELECT id FROM projects WHERE id = $1 AND system_kind IS NULL", [e.relatedProjectId])).rows[0];
        if (!rp) throw badRequest("The related project doesn't exist");
      }
    } else { e.nonprojectActivityId = null; e.relatedProjectId = null; }
  }

  const byProject = new Map<string, number>();
  for (const e of entries) if (e.projectId !== np) byProject.set(e.projectId, (byProject.get(e.projectId) ?? 0) + e.minutes);
  const problems: string[] = [];
  for (const [pid, minutes] of byProject) {
    const p = (
      await db.query(
        `SELECT p.*, EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $2) AS is_member
         FROM projects p WHERE p.id = $1`,
        [pid, userId],
      )
    ).rows[0];
    if (!p) throw notFound("Project not found");
    if (!p.is_member) throw forbidden(`You're not a member of ${p.name}`);
    if (p.time_tracking === false) { problems.push(`Time tracking is off on ${p.name}, so hours can't be logged on it.`); continue; }
    if (p.status !== "active") { problems.push(p.status === "awaiting_payment" ? `${p.name} is waiting for the client's first payment, so it can't take hours yet.` : `${p.name} is ${p.status}, so it can't take new hours.`); continue; }
    const left = await projectRemaining(db, p, date, settings.locale.weekStartsOn, sheet.id, userId);
    // A hard cap blocks logging past the cap; a soft cap lets the hours through and the invoice drops the over-cap part.
    if (p.cap_mode === "hard" && left.projectLeft !== null && minutes > left.projectLeft) {
      problems.push(`${p.name} has ${formatMinutes(Math.max(0, left.projectLeft))} left of its ${formatMinutes(left.projectCap)} project cap. Ask the Billing Manager to add hours.`);
    }
    if (p.cap_mode === "hard" && left.retainerLeft !== null && minutes > left.retainerLeft) {
      problems.push(`${p.name} has ${formatMinutes(Math.max(0, left.retainerLeft))} left of the ${formatMinutes(left.retainerCap)} its retainer covers this ${p.invoice_frequency}.`);
    }
    if (left.periodLeft !== null && minutes > left.periodLeft) {
      problems.push(p.auth_scope === "per_employee"
        ? `You have ${formatMinutes(Math.max(0, left.periodLeft))} left on ${p.name} this ${p.billing_period}: each employee can log ${formatMinutes(left.periodCap)}.`
        : `${p.name} has ${formatMinutes(Math.max(0, left.periodLeft))} left of its ${formatMinutes(left.periodCap)} ${p.billing_period}ly billing cap.`);
    }
  }
  for (const e of entries) {
    const pr = (await db.query("SELECT name, type, is_internal, allow_offline_hours FROM projects WHERE id = $1", [e.projectId])).rows[0];
    if (!pr) throw badRequest("A project on the sheet doesn't exist");
    if (e.projectId === np) { e.category = npCat.get(e.nonprojectActivityId!) as any; e.activityTypeId = null; e.offline = false; e.offlineReason = ""; e.trackerId = null; continue; }
    if (settings.policies.workTypeMode === "simple") {
      // Billable on client projects (in-house allowed too); in-house or no work on internal ones.
      e.category = e.category ?? (pr.is_internal ? "inhouse" : "billable");
      if (pr.is_internal && e.category === "billable") throw badRequest(`${pr.name} is in-house, so its hours can't be billable`);
      if (!pr.is_internal && e.category === "no_work") throw badRequest(`Pick billable or in-house for ${pr.name}`);
    } else {
      e.category = null;
      if (settings.policies.requireActivityType && !e.activityTypeId) throw badRequest("Pick a work type for every entry");
    }
    // Fixed-price projects aren't tracked; hourly ones are, unless offline hours are allowed and a reason is given.
    if (pr.type !== "hourly" || pr.is_internal) { e.offline = false; e.offlineReason = ""; e.trackerId = null; }
    if (e.trackerId) {
      const tr = (await db.query("SELECT project_id FROM project_trackers WHERE id = $1", [e.trackerId])).rows[0];
      if (!tr || tr.project_id !== e.projectId) throw badRequest("A tracking ID doesn't belong to its project");
    }
    if (e.offline) {
      const p = (await db.query("SELECT allow_offline_hours, name FROM projects WHERE id = $1", [e.projectId])).rows[0];
      if (!p.allow_offline_hours) throw badRequest(`${p.name} doesn't allow offline hours`);
      if (!e.offlineReason?.trim()) throw badRequest("Say why the offline hours weren't tracked");
    }
    if (e.taskId) {
      const t = (await db.query("SELECT project_id FROM tasks WHERE id = $1", [e.taskId])).rows[0];
      if (!t || t.project_id !== e.projectId) throw badRequest("A task doesn't belong to its project");
    }
  }
  // Each task has its own cap: its estimated hours. Hours past it need more hours given to the task first.
  const byTask = new Map<string, number>();
  for (const e of entries) if (e.taskId) byTask.set(e.taskId, (byTask.get(e.taskId) ?? 0) + e.minutes);
  for (const [tid, minutes] of byTask) {
    const t = (await db.query(
      `SELECT t.title, t.estimated_minutes, coalesce((SELECT sum(x.minutes) FROM time_entries x WHERE x.task_id = t.id AND x.sheet_id <> $2),0)::int AS used
       FROM tasks t WHERE t.id = $1`, [tid, sheet.id])).rows[0];
    if (t?.estimated_minutes != null && t.used + minutes > t.estimated_minutes) {
      problems.push(`The task "${t.title}" has ${formatMinutes(Math.max(0, t.estimated_minutes - t.used))} left of its ${formatMinutes(t.estimated_minutes)}. Ask your PM to give it more hours.`);
    }
  }
  if (problems.length) throw conflict("Some hours are over a cap", { problems });

  // Entries an approver already ticked keep the tick when they come back unchanged, so after a day is sent back only the
  // rejected or edited entries need looking at again.
  const fp = (x: { project_id?: string; projectId?: string; task_id?: string | null; taskId?: string | null; minutes: number; description: string;
    activity_type_id?: string | null; activityTypeId?: string | null; category?: string | null; offline?: boolean }) =>
    [x.projectId ?? x.project_id, x.taskId ?? x.task_id ?? "", x.minutes, x.description.trim(), x.activityTypeId ?? x.activity_type_id ?? "", x.category ?? "", !!x.offline].join("|");
  const kept = new Map<string, { reviewed_by: string | null }[]>();
  for (const o of (await db.query("SELECT * FROM time_entries WHERE sheet_id = $1 AND review = 'approved'", [sheet.id])).rows) {
    const k = fp(o);
    kept.set(k, [...(kept.get(k) ?? []), o]);
  }
  await db.query("DELETE FROM time_entries WHERE sheet_id = $1", [sheet.id]);
  for (const e of entries) {
    const prev = kept.get(fp(e as any))?.shift();
    await db.query(
      `INSERT INTO time_entries (tenant_id, sheet_id, user_id, project_id, task_id, date, minutes, description, source, activity_type_id, tracker_id, offline, offline_reason, category,
         nonproject_activity_id, related_project_id, review, reviewed_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [tenantId, sheet.id, userId, e.projectId, e.taskId ?? null, date, e.minutes, e.description, e.source || "eszy", e.activityTypeId ?? null, e.trackerId ?? null, !!e.offline, e.offline ? (e.offlineReason ?? "") : "", e.category ?? null,
        e.nonprojectActivityId ?? null, e.relatedProjectId ?? null, prev ? "approved" : null, prev?.reviewed_by ?? null],
    );
  }
  if (sheet.status === "rejected") await db.query("UPDATE sheets SET status = 'draft', decided_by = NULL, decided_at = NULL WHERE id = $1", [sheet.id]);
  return sheet.id as string;
}

type LeaveBit = { half_day: boolean; part?: string | null; short_minutes?: number | null };
/**
 * Minutes of a working day (of `base` minutes) taken by approved leave. Several leaves on one day add up: a full day is
 * all of it, a half day half, a short leave its minutes. So a morning half plus an afternoon half is the whole day.
 */
export function leaveOffMinutes(leaves: LeaveBit[], base: number) {
  let off = 0;
  for (const l of leaves) off += l.part === "short" ? (l.short_minutes ?? 0) : l.half_day ? Math.round(base / 2) : base;
  return Math.min(base, off);
}
/** SQL test: the person's approved leave covers the whole day (a full day, or two half days). */
export const fullyOnLeaveSql = (userCol: string, dateExpr: string) =>
  `((SELECT coalesce(sum(CASE WHEN l.part = 'short' THEN 0 WHEN l.half_day THEN 0.5 ELSE 1 END), 0) FROM leave_requests l
      WHERE l.user_id = ${userCol} AND l.status = 'approved' AND ${dateExpr} BETWEEN l.start_date AND l.end_date) >= 1)`;

/** Hours a person must log on a date: normal day, WFH (full or half), leave, holiday or non-working day. */
export async function expectedMinutes(db: Db, userId: string, date: string, settings: CompanySettings) {
  const pol = settings.policies;
  if (!pol.workingDays.includes(dayOfWeek(date))) return { minutes: 0, reason: "Non-working day" };
  const hol = (await db.query("SELECT name, half_day FROM holidays WHERE date = $1", [date])).rows[0];
  if (hol && !hol.half_day) return { minutes: 0, reason: hol.name ? `Holiday: ${hol.name}` : "Holiday" };
  const leaves = (await db.query("SELECT half_day, part, short_minutes FROM leave_requests WHERE user_id = $1 AND status = 'approved' AND $2 BETWEEN start_date AND end_date", [userId, date])).rows as LeaveBit[];
  const wfh = (await db.query("SELECT kind, minutes FROM wfh_requests WHERE user_id = $1 AND date = $2 AND status = 'approved'", [userId, date])).rows[0];
  let base = pol.dailyMinimumMinutes, reason = "Normal day";
  if (wfh?.kind === "full") { base = pol.wfhFullDayMinutes; reason = "WFH, full day"; }
  if (wfh?.kind === "half") { base = pol.wfhHalfDayMinutes; reason = "WFH, half day"; }
  if (hol?.half_day) { base = Math.round(base / 2); reason = `Half holiday: ${hol.name}`; }
  if (!leaves.length) return { minutes: base, reason };
  const off = leaveOffMinutes(leaves, base);
  if (off >= base) return { minutes: 0, reason: "On leave" };
  if (leaves.length === 1 && leaves[0].part === "short") return { minutes: base - off, reason: `Short leave (${Math.round(off / 6) / 10} h)` };
  if (leaves.length === 1) return { minutes: base - off, reason: "Half-day leave" };
  return { minutes: base - off, reason: `Leave (${Math.round(off / 6) / 10} h off)` };
}

export async function submitSheet(db: Db, userId: string, date: string, settings: CompanySettings) {
  const sheet = (await db.query("SELECT * FROM sheets WHERE user_id = $1 AND date = $2 FOR UPDATE", [userId, date])).rows[0];
  if (!sheet) throw notFound("Save the sheet before submitting it");
  if (!["draft", "rejected"].includes(sheet.status)) throw conflict(`This sheet is already ${sheet.status}`);
  const total = (await db.query("SELECT coalesce(sum(minutes),0)::int AS m FROM time_entries WHERE sheet_id = $1", [sheet.id])).rows[0].m;
  const exp = await expectedMinutes(db, userId, date, settings);
  if (total < exp.minutes) {
    throw badRequest(`${exp.reason}: log at least ${formatMinutes(exp.minutes)}. You have ${formatMinutes(total)}.`, { expected: exp.minutes, logged: total });
  }
  if (total === 0 && exp.minutes === 0) throw badRequest("Add at least one entry before submitting");
  await db.query("UPDATE sheets SET status = 'submitted', submitted_at = now(), reminder_sent_at = NULL WHERE id = $1", [sheet.id]);
  await db.query("UPDATE sheet_requests SET status = 'used' WHERE user_id = $1 AND date = $2 AND status = 'approved'", [userId, date]);
  // Every entry was already approved one by one (e.g. the rejected one was removed): the day needs no second look.
  const r = (await db.query(
    `SELECT count(*) FILTER (WHERE review IS DISTINCT FROM 'approved')::int AS open, (array_agg(reviewed_by) FILTER (WHERE reviewed_by IS NOT NULL))[1] AS by
     FROM time_entries WHERE sheet_id = $1`, [sheet.id])).rows[0];
  if (r.open === 0 && r.by) { await approveSheet(db, sheet.id, r.by); return { ...sheet, status: "approved" }; }
  return sheet;
}

/** Who approves this person's sheet: the Team Lead of their team. */
export async function approverFor(db: Db, userId: string): Promise<string | null> {
  // The person's own reporting manager if set, otherwise their team's TL. People at the top with neither
  // (an HR head, a department manager) go to the company owner, so every sheet has someone to approve it.
  const r = (await db.query("SELECT coalesce(u.reporting_manager_id, t.lead_user_id) AS lead FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = $1", [userId])).rows[0];
  if (r?.lead && r.lead !== userId) return r.lead;
  const owner = (await db.query("SELECT id FROM users WHERE is_owner AND status = 'active' AND id <> $1 ORDER BY created_at LIMIT 1", [userId])).rows[0];
  return owner?.id ?? null;
}

export async function assertCanApprove(db: Db, approver: { id: string; permissions: Set<string> }, ownerId: string) {
  if (approver.permissions.has("time.approve_all")) return;
  const lead = await approverFor(db, ownerId);
  if (!approver.permissions.has("time.approve_team") || lead !== approver.id || ownerId === approver.id) {
    throw forbidden("Only this person's own Team Lead can approve their sheet");
  }
}

/**
 * Approves a submitted sheet and spreads its hours over the project's billing lines in order.
 * Lines with an amount make the hours billable; $0 extra lines make them non-billable.
 * Only a submitted sheet can be approved, so hours are never counted twice.
 */
export async function approveSheet(db: Db, sheetId: string, approverId: string) {
  const sheet = (await db.query("UPDATE sheets SET status = 'approved', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'submitted' RETURNING *", [sheetId, approverId])).rows[0];
  if (!sheet) throw conflict("Only a submitted sheet can be approved");
  // Approving the day approves every entry in it (including any that had been rejected).
  await db.query("UPDATE time_entries SET review = 'approved', review_note = '', reviewed_by = coalesce(CASE WHEN review = 'approved' THEN reviewed_by END, $2) WHERE sheet_id = $1", [sheetId, approverId]);
  const entries = (await db.query("SELECT * FROM time_entries WHERE sheet_id = $1 ORDER BY created_at", [sheetId])).rows;
  for (const e of entries) await allocateEntry(db, e);
  return sheet;
}

export async function allocateEntry(db: Db, e: { id: string; project_id: string; minutes: number; tenant_id: string }) {
  const lines = (
    await db.query(
      `SELECT bl.id, bl.minutes - coalesce((SELECT sum(a.minutes) FROM time_allocations a WHERE a.billing_line_id = bl.id),0) AS left
       FROM billing_lines bl WHERE bl.project_id = $1 ORDER BY bl.position, bl.created_at FOR UPDATE`,
      [e.project_id],
    )
  ).rows;
  let need = e.minutes;
  for (const l of lines) {
    if (need <= 0) break;
    const take = Math.min(need, Number(l.left));
    if (take <= 0) continue;
    await db.query("INSERT INTO time_allocations (tenant_id, entry_id, billing_line_id, minutes) VALUES ($1,$2,$3,$4)", [e.tenant_id, e.id, l.id, take]);
    need -= take;
  }
  if (need > 0) await db.query("INSERT INTO time_allocations (tenant_id, entry_id, billing_line_id, minutes) VALUES ($1,$2,NULL,$3)", [e.tenant_id, e.id, need]);
}

/**
 * Approve or reject single entries of submitted days. Once every entry of a day has a decision the day is settled:
 * all approved -> the day is approved (and billed); any rejected -> the day goes back to the employee.
 * Returns what happened to each day touched.
 */
export async function reviewEntries(db: Db, entryIds: string[], action: "approve" | "reject", note: string, approverId: string) {
  const rows = (await db.query(
    `SELECT e.id, e.sheet_id, s.status, s.user_id FROM time_entries e JOIN sheets s ON s.id = e.sheet_id WHERE e.id = ANY($1::uuid[])`, [entryIds])).rows;
  if (rows.length !== new Set(entryIds).size) throw notFound("Some entries weren't found");
  if (rows.some((r: any) => r.status !== "submitted")) throw conflict("Only entries of a submitted day can be approved or rejected");
  if (action === "reject" && !note.trim()) throw badRequest("Say why the entry is rejected");
  await db.query("UPDATE time_entries SET review = $2, review_note = $3, reviewed_by = $4 WHERE id = ANY($1::uuid[])",
    [entryIds, action === "approve" ? "approved" : "rejected", action === "reject" ? note.trim() : "", approverId]);
  const out: { sheetId: string; userId: string; result: "pending" | "approved" | "rejected" }[] = [];
  for (const sheetId of [...new Set(rows.map((r: any) => r.sheet_id as string))]) {
    const st = (await db.query(
      `SELECT count(*) FILTER (WHERE review IS NULL)::int AS open, count(*) FILTER (WHERE review = 'rejected')::int AS rejected FROM time_entries WHERE sheet_id = $1`, [sheetId])).rows[0];
    const userId = rows.find((r: any) => r.sheet_id === sheetId)!.user_id;
    if (st.open > 0) out.push({ sheetId, userId, result: "pending" });
    else if (st.rejected > 0) { await rejectSheet(db, sheetId, approverId); out.push({ sheetId, userId, result: "rejected" }); }
    else { await approveSheet(db, sheetId, approverId); out.push({ sheetId, userId, result: "approved" }); }
  }
  return out;
}

export async function rejectSheet(db: Db, sheetId: string, approverId: string) {
  const s = (await db.query("UPDATE sheets SET status = 'rejected', decided_by = $2, decided_at = now() WHERE id = $1 AND status IN ('submitted','approved') RETURNING *", [sheetId, approverId])).rows[0];
  if (!s) throw conflict("Only a waiting or approved sheet can be sent back");
  return s;
}

/** An approved backdate request lets someone fill a day older than the edit window, until it expires or is used. */
export async function hasOpenBackdate(db: Db, userId: string, date: string) {
  return !!(await db.query("SELECT 1 FROM sheet_requests WHERE user_id = $1 AND date = $2 AND status = 'approved' AND (expires_at IS NULL OR expires_at > now())", [userId, date])).rowCount;
}

/**
 * Reopening an approved sheet follows the company setting:
 *  none: never; admin: only people who approve every sheet; tl_until_invoiced: the person's TL (or an Admin) until the hours are invoiced.
 * Hours already on an issued invoice stay locked until that invoice is cancelled.
 */
export async function assertCanReopen(db: Db, actor: { id: string; permissions: Set<string> }, sheet: any, setting: "none" | "admin" | "tl_until_invoiced") {
  if (setting === "none") throw forbidden("Your company doesn't allow approved sheets to be changed");
  const isTl = actor.permissions.has("time.approve_team") && (await approverFor(db, sheet.user_id)) === actor.id;
  if (!actor.permissions.has("time.approve_all") && !(setting === "tl_until_invoiced" && isTl)) {
    throw forbidden(setting === "admin" ? "Only an Admin can reopen an approved sheet" : "Only this person's TL or an Admin can reopen it");
  }
  // Postpaid hours are billed by the hour, so once they're on an invoice they stay locked.
  // (Prepaid and fixed-price invoices bill a block or a price, which reopening a sheet doesn't change.)
  const invoiced = (await db.query(
    "SELECT 1 FROM time_entries e JOIN invoices i ON i.id = e.invoice_id AND i.status <> 'cancelled' WHERE e.sheet_id = $1 LIMIT 1", [sheet.id],
  )).rowCount;
  if (invoiced) throw conflict("Some of these hours are on an invoice. Cancel that invoice first.");
}
