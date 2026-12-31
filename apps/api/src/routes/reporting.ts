import { CANCELLED, INVOICE_STATE, REFUNDED } from "../lib/invoiceState.ts";
import { Router } from "express";
import { z } from "zod";
import { can, h, teamOnly, userId } from "../lib/context.ts";
import { forbidden, notFound } from "../lib/errors.ts";
import { getSettings } from "../lib/settings.ts";
import { wholeCompany } from "../lib/accounts.ts";
import { addDays, periodBounds, todayIn } from "../lib/dates.ts";
import ExcelJS from "exceljs";
import { ENTRY_STATUS, KIND_SQL, TAG_SQL, entryStatus, byTeam, fillsSheets, sumStats, timesheetStats, type Scope } from "../services/reporting.ts";

/** Timesheet reporting carried over from the old EPM: team and sheet reporting, attendance, the master report, unfilled sheets and per-person reports. */
export const reportingRouter = Router();
const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const filters = z.object({
  from: date.optional(), to: date.optional(), userId: uuid.optional(),
  // These filters accept several values at once (comma-separated), matched with ANY(...).
  teamId: z.string().optional(), departmentId: z.string().optional(), managerId: z.string().optional(),
  projectId: z.string().optional(), clientId: z.string().optional(), status: z.string().optional(),
  activityTypeId: z.string().optional(), category: z.string().optional(), search: z.string().optional(),
  offline: z.string().optional(), includeInactive: z.enum(["1"]).optional(),
  invoiceState: z.string().optional(),
  page: z.coerce.number().int().min(0).optional(), size: z.coerce.number().int().min(10).max(500).optional(),
  group: z.enum(["day"]).optional(),
  // Timesheet lists count plain employees' sheets by default (the people with expected hours); "everyone" adds TLs, PMs and others.
  who: z.enum(["employees", "everyone"]).optional(),
});

/** Split a comma-separated filter value into an array (or null when empty), for the multi-select filters. */
const csv = (v?: string): string[] | null => { const a = (v ?? "").split(",").map((x) => x.trim()).filter(Boolean); return a.length ? a : null; };
/** An Account Manager reports on the people who work on their projects. */
const ownAccounts = (req: any, ids?: string[]): string[] => (ids ? ids.filter((x) => req.user.accountPeople.includes(x)) : req.user.accountPeople);
/** Who the signed-in person may report on: everyone (reports.view or approve_all), the people who report to them (TLs), or only themselves. */
function scopeFor(req: any, q: z.infer<typeof filters>): Scope {
  const all = can(req, "reports.view") || can(req, "time.approve_all");
  // team / department / reporting-manager are multi-select: each is a comma-separated list matched with ANY(...).
  const base: Scope = { teamIds: csv(q.teamId), departmentIds: csv(q.departmentId), userIds: q.userId ? [q.userId] : undefined, managerIds: csv(q.managerId), includeInactive: !!q.includeInactive };
  if (all && req.user!.accountLimited) return { ...base, userIds: ownAccounts(req, base.userIds) };
  if (all) return base;
  if (can(req, "time.approve_team")) return { ...base, managerIds: [userId(req)] };
  return { ...base, userIds: [userId(req)] };
}
async function window(req: any, db: any) {
  const s = await getSettings(db);
  const today = todayIn(s.locale.timezone);
  const q = filters.parse(req.query);
  const month = periodBounds(today, "month");
  const from = q.from ?? month.start, to = q.to ?? today;
  if (to < from) throw forbidden("The end date is before the start date");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) throw forbidden("Pick a range of up to 13 months");
  return { s, today, q, from, to };
}

/** Team reporting: expected vs logged hours, billable/in-house/no work, leave, unfilled and utilization for each team, with each person below. */
reportingRouter.get("/reporting/utilization", h(async (req, db) => {
  const { s, today, q, from, to } = await window(req, db);
  const people = await timesheetStats(db, s, from, to, today, scopeFor(req, q));
  // Approved hours by tag (Billable, In-House, Product-Lab, No Work…) for the same people, for one card per tag.
  const tags = people.length ? (await wholeCompany(db, () => db.query(
    `SELECT ${TAG_SQL} AS tag, ${KIND_SQL} AS category, sum(e.minutes)::int AS minutes
     FROM time_entries e JOIN sheets s ON s.id = e.sheet_id JOIN projects p ON p.id = e.project_id LEFT JOIN activity_types a ON a.id = e.activity_type_id
     WHERE e.user_id = ANY($1) AND e.date BETWEEN $2 AND $3 AND ${ENTRY_STATUS} = 'approved' GROUP BY 1, 2`, [people.map((x) => x.user_id), from, to]))).rows : [];
  // People in these results who have since been deactivated, with their hours (for the note above the cards).
  const left = people.length ? (await wholeCompany(db, () => db.query(
    `SELECT u.id AS user_id, u.name, coalesce(u.last_working_day, u.inactive_from, u.deactivated_at::date, (SELECT max(x.date) FROM time_entries x WHERE x.user_id = u.id)) AS since,
       sum(e.minutes)::int AS minutes
     FROM time_entries e JOIN users u ON u.id = e.user_id
     WHERE e.user_id = ANY($1) AND e.date BETWEEN $2 AND $3 AND u.status = 'disabled' GROUP BY u.id, u.name ORDER BY 4 DESC`, [people.map((x) => x.user_id), from, to]))).rows : [];
  return { from, to, totals: sumStats(people), teams: byTeam(people), people, tags, left };
}));

/** Day-by-day utilization for charts (company or the scoped people). */
reportingRouter.get("/reporting/trend", h(async (req, db) => {
  const { s, today, q, from, to } = await window(req, db);
  const people = await timesheetStats(db, s, from, to, today, scopeFor(req, q), true);
  const days = new Map<string, { date: string; expected: number; logged: number; approved: number; pending: number; present: number; absent: number; leave: number }>();
  for (const p of people) for (const c of p.days ?? []) {
    const d = days.get(c.date) ?? { date: c.date, expected: 0, logged: 0, approved: 0, pending: 0, present: 0, absent: 0, leave: 0 };
    d.expected += c.expected; d.logged += c.logged; d.approved += c.approved; d.pending += c.pending;
    if (["present", "wfh"].includes(c.status)) d.present++;
    if (c.status === "absent") d.absent++;
    if (["leave", "half_leave", "short_leave"].includes(c.status)) d.leave++;
    days.set(c.date, d);
  }
  return { from, to, days: [...days.values()] };
}));

/** Attendance: every person × every day, marked present, WFH, leave (full, half, short), holiday, absent or weekend. */
reportingRouter.get("/reporting/attendance", h(async (req, db) => {
  const { s, today, q, from, to } = await window(req, db);
  const people = await timesheetStats(db, s, from, to, today, scopeFor(req, q), true);
  return {
    from, to,
    events: (await db.query("SELECT title, kind, start_date, end_date FROM events WHERE start_date <= $2 AND end_date >= $1 ORDER BY start_date", [from, to])).rows,
    people: people.map((p) => ({
      user_id: p.user_id, name: p.name, team_name: p.team_name, department_name: p.department_name, employee_code: p.employee_code,
      present_days: p.present_days, absent_days: p.absent_days, leave_days: p.leave_days, wfh_days: p.wfh_days, working_days: p.working_days, expected: p.expected, logged: p.logged,
      days: (p.days ?? []).map((c) => ({ date: c.date, status: c.status, expected: c.expected, logged: c.logged, leave: c.leave, holiday: c.holiday, wfh: c.wfh })),
    })),
  };
}));

/** Unfilled sheets: each past working day someone owed hours but didn't submit, with their TL, team and department. */
reportingRouter.get("/reporting/unfilled", h(async (req, db) => {
  const { s, today, q, from, to } = await window(req, db);
  const people = await timesheetStats(db, s, from, addDays(today, -1) < to ? addDays(today, -1) : to, today, scopeFor(req, q), true);
  const rows = people.flatMap((p) => (p.days ?? []).filter((c) => p.unfilled_days.includes(c.date)).map((c) => ({
    user_id: p.user_id, name: p.name, team_name: p.team_name, department_name: p.department_name, lead_name: p.lead_name, date: c.date,
    expected: c.expected, logged: c.logged, missing: Math.max(0, c.expected - c.logged), sheet: c.sheet,
  })));
  return { from, to, rows: rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.name.localeCompare(b.name))), people: people.filter((p) => p.unfilled_days.length).map((p) => ({ user_id: p.user_id, name: p.name, team_name: p.team_name, lead_name: p.lead_name, days: p.unfilled_days.length, missing: p.unfilled })) };
}));

/**
 * Master reporting: every sheet entry with every filter (person, team, department, reporting manager, project, client, status,
 * work type, kind of work, offline), totals by kind and status, and groupings for the charts.
 */
reportingRouter.get("/reporting/entries", h(async (req, db, res) => {
  const { s, today, q, from, to } = await window(req, db);
  const sc = scopeFor(req, q);
  const where = [
    "e.date BETWEEN $1 AND $2",
    "($3::uuid[] IS NULL OR e.user_id = ANY($3))", "($4::uuid[] IS NULL OR u.team_id = ANY($4))", "($5::uuid[] IS NULL OR u.department_id = ANY($5))",
    "($6::uuid[] IS NULL OR u.id IN (SELECT reports_under(m) FROM unnest($6) m) OR u.id = ANY($6))",
    "($7::uuid[] IS NULL OR e.project_id = ANY($7))", "($8::uuid[] IS NULL OR p.client_id = ANY($8))", `($9::text[] IS NULL OR ${ENTRY_STATUS} = ANY($9))`,
    "($10::uuid[] IS NULL OR e.activity_type_id = ANY($10))",
    "($11::text[] IS NULL OR (CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END) = ANY($11))",
    "($12::text IS NULL OR e.description ILIKE $12 OR p.name ILIKE $12 OR u.name ILIKE $12 OR c.name ILIKE $12)",
    "($13::boolean IS NULL OR e.offline = $13)",
    `($14::text[] IS NULL OR ${INVOICE_STATE} = ANY($14))`,
    // Employees only unless "everyone" is picked, or one person is picked by name (then show that person, whatever their role).
    ...(q.who !== "everyone" && !q.userId ? [fillsSheets("u")] : []),
  ].join(" AND ");
  // Offline/tracked is multi too: picking both (or neither) means no filter; one value filters to it.
  const off = csv(q.offline);
  const args = [from, to, sc.userIds ?? null, sc.teamIds ?? null, sc.departmentIds ?? null, sc.managerIds ?? null, csv(q.projectId), csv(q.clientId), csv(q.status),
    csv(q.activityTypeId), csv(q.category), q.search ? `%${q.search}%` : null, off && off.length === 1 ? off[0] === "1" : null, csv(q.invoiceState)];
  // The list is paged on the server so it stays quick however many entries there are; the Excel export takes everything.
  const xlsx = String(req.query.format ?? "") === "xlsx";
  const size = q.size ?? 50, page = q.page ?? 0;
  const FROM = `FROM time_entries e JOIN sheets s ON s.id = e.sheet_id JOIN users u ON u.id = e.user_id LEFT JOIN teams t ON t.id = u.team_id
    LEFT JOIN departments d ON d.id = u.department_id JOIN projects p ON p.id = e.project_id JOIN clients c ON c.id = p.client_id
    LEFT JOIN activity_types a ON a.id = e.activity_type_id LEFT JOIN tasks tk ON tk.id = e.task_id LEFT JOIN project_trackers tr ON tr.id = e.tracker_id`;
  const SELECT = `SELECT e.id, e.sheet_id, e.review, e.review_note, (SELECT name FROM users rv WHERE rv.id = e.reviewed_by) AS reviewed_by_name, e.date, e.minutes, e.description, e.source, e.offline, e.offline_reason, s.status, s.submitted_at, s.decided_at, (SELECT name FROM users x WHERE x.id = s.decided_by) AS decided_by_name,
       u.id AS user_id, u.name AS user_name, t.name AS team_name, d.name AS department_name, p.id AS project_id, p.name AS project_name, p.type AS project_type, p.status AS project_status,
       c.name AS client_name, a.name AS activity, CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END AS category, tk.title AS task, tr.label AS tracker,
       (SELECT name FROM users x WHERE x.id = coalesce(u.reporting_manager_id, t.lead_user_id)) AS manager_name, ${INVOICE_STATE} AS invoice_state`;
  // group=day pages by person and day (one sheet), so a day's entries are never split across pages.
  const byDay = q.group === "day" && !xlsx;
  let days: any[] | undefined, dayTotal: number | undefined, rows: any[];
  if (byDay) {
    days = (await db.query(
      `SELECT e.sheet_id, e.date, u.id AS user_id, u.name AS user_name, coalesce(t.name, d.name) AS team_name, s.status, s.submitted_at, s.decided_at,
         (SELECT name FROM users x WHERE x.id = s.decided_by) AS decided_by_name, sum(e.minutes)::int AS minutes, count(*)::int AS entries
       ${FROM} WHERE ${where}
       GROUP BY e.sheet_id, e.date, u.id, u.name, t.name, d.name, s.status, s.submitted_at, s.decided_at, s.decided_by
       ORDER BY e.date DESC, u.name, e.sheet_id LIMIT ${size} OFFSET ${page * size}`, args)).rows;
    dayTotal = (await db.query(`SELECT count(DISTINCT e.sheet_id)::int AS n ${FROM} WHERE ${where}`, args)).rows[0].n;
    rows = days.length
      ? (await db.query(`${SELECT} ${FROM} WHERE ${where} AND e.sheet_id = ANY($15::uuid[]) ORDER BY e.date DESC, u.name, e.created_at`, [...args, days.map((x) => x.sheet_id)])).rows
      : [];
  } else {
    rows = (await db.query(`${SELECT} ${FROM} WHERE ${where} ORDER BY e.date DESC, u.name, e.id LIMIT ${xlsx ? 100000 : size} OFFSET ${xlsx ? 0 : page * size}`, args)).rows;
  }
  const total = (await db.query(`SELECT count(*)::int AS n ${FROM} WHERE ${where}`, args)).rows[0].n as number;
  // Hours in these results by people who have since been deactivated: they count (they worked them), and the page
  // says so, because other tools (like the old EPM) leave them out and their totals come out lower.
  const left = (await db.query(
    `SELECT u.id AS user_id, u.name, coalesce(u.last_working_day, u.inactive_from, u.deactivated_at::date, (SELECT max(x.date) FROM time_entries x WHERE x.user_id = u.id)) AS since, sum(e.minutes)::int AS minutes
     ${FROM} WHERE ${where} AND u.status = 'disabled' GROUP BY u.id, u.name ORDER BY 4 DESC`, args)).rows;
  const sums = (await db.query(
    `SELECT CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END AS category, ${ENTRY_STATUS} AS status,
       -- The tag the hours were logged under (work type, or the internal project's tag), so new tags like Product-Lab get their own card.
       ${TAG_SQL} AS tag,
       sum(e.minutes)::int AS minutes, count(*)::int AS entries,
       coalesce(sum(e.minutes) FILTER (WHERE e.offline),0)::int AS offline,
       coalesce(sum(e.minutes) FILTER (WHERE ${REFUNDED}),0)::int AS refunded, coalesce(sum(e.minutes) FILTER (WHERE ${CANCELLED}),0)::int AS cancelled
     ${FROM} WHERE ${where} GROUP BY 1, 2, 3`, args)).rows;
  if (xlsx) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Timesheets");
    ws.columns = [
      { header: "Date", key: "date", width: 12 }, { header: "Employee", key: "user_name", width: 22 }, { header: "Team", key: "team_name", width: 16 },
      { header: "Reporting manager", key: "manager_name", width: 20 }, { header: "Client", key: "client_name", width: 22 }, { header: "Project", key: "project_name", width: 28 },
      { header: "Task", key: "task", width: 24 }, { header: "Work type", key: "activity", width: 16 }, { header: "Kind", key: "category", width: 10 },
      { header: "Hours", key: "hours", width: 8 }, { header: "What was done", key: "description", width: 50 }, { header: "Tracked", key: "tracked", width: 16 },
      { header: "Sheet status", key: "status", width: 12 }, { header: "Invoice", key: "invoice", width: 14 },
    ];
    ws.getRow(1).font = { bold: true };
    const label: Record<string, string> = { approved: "Approved", submitted: "Waiting", draft: "Draft", rejected: "Sent back" };
    for (const r of rows) ws.addRow({ ...r, hours: Math.round((r.minutes / 60) * 100) / 100, tracked: r.offline ? "Offline" : r.tracker ? `Tracking ID ${r.tracker}` : r.source === "eszy" ? "Tracked here" : r.source, status: label[r.status] ?? r.status, invoice: ({ refunded: "Refunded", cancelled: "Cancelled invoice", invoiced: "Invoiced", not_invoiced: "Not invoiced" } as any)[r.invoice_state], category: r.category === "inhouse" ? "In-house" : r.category === "no_work" ? "No work" : "Billable" });
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="timesheets-${from}-to-${to}.xlsx"`);
    res.send(Buffer.from(buf));
    return;
  }
  // Expected hours, unfilled sheets and leave for the people in the filter (not narrowed by project, client or work type).
  const people = await timesheetStats(db, s, from, to, today, sc);
  const totals = sumStats(people);
  // All six chart groupings in one pass over the entries (grouping sets) instead of six queries.
  const KIND = "CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END";
  const grouped = (await db.query(
    `SELECT CASE WHEN GROUPING(u.id) = 0 THEN 'person' WHEN GROUPING(p.id) = 0 THEN 'project' WHEN GROUPING(c.id) = 0 THEN 'client'
         WHEN GROUPING(t.id) = 0 THEN 'team' WHEN GROUPING(a.id) = 0 THEN 'activity' ELSE 'date' END AS g,
       coalesce(u.id::text, p.id::text, c.id::text, CASE WHEN GROUPING(t.id) = 0 THEN coalesce(t.id::text, 'none') END,
         CASE WHEN GROUPING(a.id) = 0 THEN coalesce(a.id::text, 'none') END) AS key,
       coalesce(u.name, p.name, c.name, CASE WHEN GROUPING(t.id) = 0 THEN coalesce(t.name, 'No team') END,
         CASE WHEN GROUPING(a.id) = 0 THEN coalesce(a.name, 'No work type') END) AS label,
       e.date, sum(e.minutes)::int AS minutes,
       sum(e.minutes) FILTER (WHERE ${ENTRY_STATUS} = 'approved' AND ${KIND} = 'billable')::int AS billable,
       coalesce(sum(e.minutes) FILTER (WHERE NOT p.is_internal), 0)::int AS client_minutes,
       sum(e.minutes) FILTER (WHERE NOT p.is_internal AND ${ENTRY_STATUS} = 'approved' AND ${KIND} = 'billable')::int AS client_billable
     ${FROM} WHERE ${where}
     GROUP BY GROUPING SETS ((u.id, u.name), (p.id, p.name), (c.id, c.name), (t.id, t.name), (a.id, a.name), (e.date))`, args)).rows;
  // Clients count only client projects: in-house, Product-Lab and no-work projects are the company's own work.
  const top = (g: string) => grouped.filter((r: any) => r.g === g)
    .map((r: any) => g === "client" ? { ...r, minutes: r.client_minutes, billable: r.client_billable } : r)
    .filter((r: any) => r.minutes > 0).sort((x: any, y: any) => y.minutes - x.minutes).slice(0, 25)
    .map((r: any) => ({ key: r.key, label: r.label, minutes: r.minutes, billable: r.billable }));
  return {
    from, to, rows, total, page, size, truncated: false, sums, days, day_total: dayTotal, left,
    stats: { expected: (totals as any).expected ?? 0, unfilled_minutes: (totals as any).unfilled ?? 0, unfilled_sheets: totals.unfilled_sheets, leave: (totals as any).leave ?? 0, people: people.length, utilization: totals.utilization },
    groups: {
      person: top("person"), project: top("project"), client: top("client"), team: top("team"), activity: top("activity"),
      date: grouped.filter((r: any) => r.g === "date").sort((x: any, y: any) => (x.date < y.date ? -1 : 1)).map((r: any) => ({ key: r.date, label: r.date, minutes: r.minutes })),
    },
  };
}));

/** One person's report: their numbers, each day, each project and work type, and every entry. */
reportingRouter.get("/reporting/person/:id", h(async (req, db) => {
  const id = uuid.parse(req.params.id);
  const { s, today, from, to } = await window(req, db);
  const all = can(req, "reports.view") || can(req, "time.approve_all") || (can(req, "users.view") && !teamOnly(req));
  if (req.user!.accountLimited && !ownAccounts(req).includes(id)) throw forbidden("You can see reports for the people on your projects");
  if (!all && id !== userId(req)) {
    const reports = (await db.query("SELECT 1 FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = $1 AND u.id IN (SELECT reports_under($2))", [id, userId(req)])).rowCount;
    if (!reports) throw forbidden("You can only see reports for yourself and the people who report to you");
  }
  const [stats] = await timesheetStats(db, s, from, to, today, { userIds: [id], includeInactive: true }, true);
  if (!stats) throw notFound("This person doesn't fill timesheets");
  const entries = (await db.query(
    `SELECT e.id, e.sheet_id, e.review, e.review_note, e.date, e.minutes, e.description, e.source, e.offline, e.offline_reason, s.status, (SELECT name FROM users x WHERE x.id = s.decided_by) AS decided_by_name,
       p.id AS project_id, p.name AS project_name, c.name AS client_name,
       a.name AS activity, CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END AS category, tk.title AS task, tr.label AS tracker,
       ${INVOICE_STATE} AS invoice_state
     FROM time_entries e JOIN sheets s ON s.id = e.sheet_id JOIN projects p ON p.id = e.project_id JOIN clients c ON c.id = p.client_id
     LEFT JOIN activity_types a ON a.id = e.activity_type_id LEFT JOIN tasks tk ON tk.id = e.task_id LEFT JOIN project_trackers tr ON tr.id = e.tracker_id
     WHERE e.user_id = $1 AND e.date BETWEEN $2 AND $3 ORDER BY e.date DESC, p.name`, [id, from, to])).rows;
  const byProject = Object.values(entries.reduce((m: any, e: any) => {
    const k = e.project_id; m[k] ??= { project_id: k, project_name: e.project_name, client_name: e.client_name, minutes: 0, billable: 0, inhouse: 0, no_work: 0, approved: 0, refunded: 0, cancelled: 0 };
    m[k].minutes += e.minutes; m[k][e.category] += e.minutes; if (e.status === "approved") m[k].approved += e.minutes;
    if (e.invoice_state === "refunded") m[k].refunded += e.minutes; if (e.invoice_state === "cancelled") m[k].cancelled += e.minutes; return m;
  }, {})).sort((a: any, b: any) => b.minutes - a.minutes);
  const byActivity = Object.values(entries.reduce((m: any, e: any) => {
    const k = e.activity ?? "No work type"; m[k] ??= { activity: k, category: e.category, minutes: 0 }; m[k].minutes += e.minutes; return m;
  }, {})).sort((a: any, b: any) => b.minutes - a.minutes);
  return { from, to, stats, entries, byProject, byActivity };
}));

/** Morning standup, built from yesterday's approved and submitted sheets, grouped into billable, in-house and other work. */
reportingRouter.get("/reporting/standup", h(async (req, db) => {
  const s = await getSettings(db);
  const today = todayIn(s.locale.timezone);
  const q = z.object({ date: date.optional(), teamId: uuid.optional() }).parse(req.query);
  let d = q.date ?? addDays(today, -1);
  if (!q.date) { for (let i = 0; i < 7 && !s.policies.workingDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay()); i++) d = addDays(d, -1); }
  const sc = scopeFor(req, { teamId: q.teamId } as any);
  const rows = (await db.query(
    `SELECT u.id AS user_id, u.name, t.name AS team_name, p.name AS project_name, c.name AS client_name, a.name AS activity,
       CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END AS category, sum(e.minutes)::int AS minutes,
       string_agg(DISTINCT nullif(e.description, ''), '; ') AS notes
     FROM time_entries e JOIN sheets s ON s.id = e.sheet_id AND s.status IN ('submitted','approved') JOIN users u ON u.id = e.user_id LEFT JOIN teams t ON t.id = u.team_id
     JOIN projects p ON p.id = e.project_id JOIN clients c ON c.id = p.client_id LEFT JOIN activity_types a ON a.id = e.activity_type_id
     WHERE e.date = $1 AND ($2::uuid[] IS NULL OR u.id = ANY($2)) AND ($3::uuid[] IS NULL OR u.team_id = ANY($3)) AND ($4::uuid[] IS NULL OR u.id IN (SELECT reports_under(m) FROM unnest($4) m) OR u.id = ANY($4))
     GROUP BY 1,2,3,4,5,6,7 ORDER BY 3 NULLS LAST, 2, 8 DESC`, [d, sc.userIds ?? null, sc.teamIds ?? null, sc.managerIds ?? null])).rows;
  const plans = (await db.query("SELECT st.user_id, st.today, st.blockers FROM standups st WHERE st.date = $1", [today])).rows;
  return { date: d, rows, plans };
}));

/** Leave credits: each person's balances with probation and notice dates, and paid/unpaid leave taken this year. */
reportingRouter.get("/reporting/leave-credits", h(async (req, db) => {
  if (!can(req, "leave.manage") && !can(req, "reports.view")) throw forbidden();
  const s = await getSettings(db);
  const today = todayIn(s.locale.timezone);
  const q = z.object({ year: z.coerce.number().int().optional() }).parse(req.query);
  const year = q.year ?? Number(today.slice(0, 4));
  const from = `${year}-01-01`, to = `${year}-12-31` < today ? `${year}-12-31` : today;
  const limited = req.user!.accountLimited && !can(req, "leave.manage") ? ownAccounts(req) : undefined;
  const stats = from <= to ? await timesheetStats(db, s, from, to, today, { userIds: limited, includeInactive: true }) : [];
  const people = (await db.query(
    `SELECT u.id, u.name, u.employee_code, u.employment_status, u.joined_on, u.probation_ends_on, u.notice_starts_on, u.last_working_day, t.name AS team_name,
       coalesce((SELECT json_agg(json_build_object('leave_type_id', b.leave_type_id, 'name', lt.name, 'paid', lt.paid, 'credited', b.credited_days, 'carried', b.carried_days, 'used', b.used_days) ORDER BY lt.name)
         FROM leave_balances b JOIN leave_types lt ON lt.id = b.leave_type_id WHERE b.user_id = u.id AND b.year = $1), '[]') AS balances,
       (SELECT coalesce(sum(r.unpaid_days),0) FROM leave_requests r WHERE r.user_id = u.id AND r.status = 'approved' AND extract(year FROM r.start_date) = $1) AS unpaid_days,
       (SELECT coalesce(sum(r.days),0) FROM leave_requests r WHERE r.user_id = u.id AND r.status = 'approved' AND extract(year FROM r.start_date) = $1) AS taken_days,
       (SELECT count(*)::int FROM leave_requests r WHERE r.user_id = u.id AND r.status = 'pending') AS pending_requests
     FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.status <> 'invited' AND ($2::uuid[] IS NULL OR u.id = ANY($2)) ORDER BY u.name`, [year, limited ?? null])).rows;
  const by = new Map(stats.map((x) => [x.user_id, x]));
  return {
    year, dailyMinutes: s.policies.dailyMinimumMinutes,
    people: people.map((p: any) => ({ ...p, expected: by.get(p.id)?.expected ?? null, logged: by.get(p.id)?.logged ?? null, leave_minutes: by.get(p.id)?.leave ?? null })),
  };
}));

/**
 * Leave reporting: for the people in scope, leave taken in the period by type (full, half and short), WFH, pending requests
 * and unpaid days, each request, and days per month. A request counts in the period its start date falls in.
 */
reportingRouter.get("/reporting/leave", h(async (req, db) => {
  const { s, q, from, to } = await window(req, db);
  const all = can(req, "reports.view") || can(req, "time.approve_all") || can(req, "leave.manage");
  const base: Scope = { teamIds: csv(q.teamId), departmentIds: csv(q.departmentId), userIds: q.userId ? [q.userId] : undefined, managerIds: csv(q.managerId), includeInactive: !!q.includeInactive };
  if (req.user!.accountLimited && !can(req, "leave.manage")) base.userIds = ownAccounts(req, base.userIds);
  const sc: Scope = all ? base : can(req, "leave.approve_team") || can(req, "time.approve_team") ? { ...base, managerIds: [userId(req)] } : { ...base, userIds: [userId(req)] };
  const extra = z.object({ leaveTypeId: uuid.optional(), leaveStatus: z.enum(["pending", "approved", "rejected", "cancelled"]).optional() }).parse(req.query);
  const people = (await db.query(
    `SELECT u.id, u.name, u.employee_code, u.employment_status, t.name AS team_name, d.name AS department_name,
       (SELECT name FROM users x WHERE x.id = coalesce(u.reporting_manager_id, t.lead_user_id)) AS manager_name
     FROM users u LEFT JOIN teams t ON t.id = u.team_id LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.status <> 'invited' AND ($5 OR u.status = 'active')
       AND ($1::uuid[] IS NULL OR u.id = ANY($1)) AND ($2::uuid[] IS NULL OR u.team_id = ANY($2)) AND ($3::uuid[] IS NULL OR u.department_id = ANY($3))
       AND ($4::uuid[] IS NULL OR u.id IN (SELECT reports_under(m) FROM unnest($4) m) OR u.id = ANY($4))
     ORDER BY u.name`, [sc.userIds ?? null, sc.teamIds ?? null, sc.departmentIds ?? null, sc.managerIds ?? null, !!sc.includeInactive])).rows;
  const ids = people.map((p: any) => p.id);
  const types = (await db.query("SELECT id, name, paid FROM leave_types ORDER BY active DESC, name")).rows;
  const requests = ids.length ? (await db.query(
    `SELECT r.id, r.user_id, u.name AS user_name, t.name AS team_name, r.leave_type_id, lt.name AS type_name, lt.paid, r.start_date, r.end_date, r.days, r.part, r.half_day,
       r.short_minutes, r.unpaid_days, r.reason, r.status, r.created_at, r.decided_at, dc.name AS decided_by_name
     FROM leave_requests r JOIN users u ON u.id = r.user_id LEFT JOIN teams t ON t.id = u.team_id JOIN leave_types lt ON lt.id = r.leave_type_id LEFT JOIN users dc ON dc.id = r.decided_by
     WHERE r.user_id = ANY($1) AND r.start_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR r.leave_type_id = $4) AND ($5::text IS NULL OR r.status = $5)
     ORDER BY r.start_date DESC, u.name`, [ids, from, to, extra.leaveTypeId ?? null, extra.leaveStatus ?? null])).rows : [];
  const wfh = ids.length ? (await db.query(
    `SELECT w.user_id, count(*) FILTER (WHERE w.kind = 'full')::int AS full_days, count(*) FILTER (WHERE w.kind = 'half')::int AS half_days,
       coalesce(sum(w.minutes) FILTER (WHERE w.kind = 'hours'),0)::int AS hour_minutes
     FROM wfh_requests w WHERE w.status = 'approved' AND w.user_id = ANY($1) AND w.date BETWEEN $2 AND $3 GROUP BY w.user_id`, [ids, from, to])).rows : [];
  const wfhBy = new Map(wfh.map((w: any) => [w.user_id, w]));
  const part = (r: any) => (r.short_minutes ? "short" : r.part === "first_half" || r.part === "second_half" || r.half_day ? "half" : "full");
  const rows = people.map((p: any) => {
    const mine = requests.filter((r: any) => r.user_id === p.id);
    const ok = mine.filter((r: any) => r.status === "approved");
    const byType: Record<string, number> = {};
    for (const r of ok) byType[r.leave_type_id] = (byType[r.leave_type_id] ?? 0) + Number(r.days);
    const w: any = wfhBy.get(p.id) ?? {};
    return {
      ...p, by_type: byType,
      days: ok.reduce((a: number, r: any) => a + Number(r.days), 0),
      full: ok.filter((r: any) => part(r) === "full").length, half: ok.filter((r: any) => part(r) === "half").length, short: ok.filter((r: any) => part(r) === "short").length,
      unpaid: ok.reduce((a: number, r: any) => a + Number(r.unpaid_days ?? 0), 0),
      pending: mine.filter((r: any) => r.status === "pending").length, rejected: mine.filter((r: any) => r.status === "rejected").length,
      wfh_days: (w.full_days ?? 0) + (w.half_days ?? 0) / 2, wfh_hours: w.hour_minutes ?? 0,
    };
  });
  const months: Record<string, any> = {};
  for (const r of requests.filter((x: any) => x.status === "approved")) {
    const m = String(r.start_date).slice(0, 7);
    months[m] ??= { month: m, days: 0 };
    months[m].days += Number(r.days);
    months[m][r.leave_type_id] = (months[m][r.leave_type_id] ?? 0) + Number(r.days);
  }
  const approved = requests.filter((r: any) => r.status === "approved");
  return {
    from, to, types, people: rows, requests: requests.map((r: any) => ({ ...r, kind: part(r) })), byMonth: Object.values(months).sort((a: any, b: any) => a.month.localeCompare(b.month)),
    totals: {
      days: approved.reduce((a: number, r: any) => a + Number(r.days), 0), requests: requests.length,
      pending: requests.filter((r: any) => r.status === "pending").length, unpaid: approved.reduce((a: number, r: any) => a + Number(r.unpaid_days ?? 0), 0),
      people_on_leave: new Set(approved.map((r: any) => r.user_id)).size, wfh_days: rows.reduce((a: number, r: any) => a + r.wfh_days, 0),
      half: approved.filter((r: any) => part(r) === "half").length, short: approved.filter((r: any) => part(r) === "short").length,
    },
    dailyMinutes: s.policies.dailyMinimumMinutes,
  };
}));

/**
 * A report that fits what the person does, for their page: the people under them if they lead anyone, the projects they run
 * as PM or TL, the leads they brought and converted if they sell, and the invoices and payments they handled if they bill.
 * Only the parts the viewer is allowed to see are filled in.
 */
reportingRouter.get("/reporting/person/:id/role", h(async (req, db) => {
  const id = uuid.parse(req.params.id);
  const { s, today, from, to } = await window(req, db);
  const all = can(req, "reports.view") || can(req, "time.approve_all") || (can(req, "users.view") && !teamOnly(req));
  if (req.user!.accountLimited && !ownAccounts(req).includes(id)) throw forbidden("You can see reports for the people on your projects");
  if (!all && id !== userId(req)) {
    const reports = (await db.query("SELECT 1 FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = $1 AND u.id IN (SELECT reports_under($2))", [id, userId(req)])).rowCount;
    if (!reports) throw forbidden("You can only see reports for yourself and the people who report to you");
  }
  const u = (await db.query(
    `SELECT u.id, u.name, u.designation, coalesce((SELECT array_agg(r.key) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '{}') AS role_keys,
       coalesce((SELECT array_agg(r.name ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '{}') AS role_names,
       coalesce((SELECT array_agg(DISTINCT p) FROM user_roles ur JOIN roles r ON r.id = ur.role_id, unnest(r.permissions) p WHERE ur.user_id = u.id), '{}') AS perms
     FROM users u WHERE u.id = $1`, [id])).rows[0];
  if (!u) throw notFound();
  const perms = new Set<string>(u.perms);
  const money = can(req, "money.view");
  const sections: any[] = [];

  // People under them: who reports to them, and (for a PM or manager) who reports to the TLs under them, up to 4 levels.
  // Only people who fill sheets have hours; leads in between are shown as their own rows with their people's totals.
  const tree = (await db.query(
    `WITH RECURSIVE tree AS (
       SELECT u.id, 1 AS depth, NULL::uuid AS via FROM users u LEFT JOIN teams t ON t.id = u.team_id
       WHERE u.status = 'active' AND u.id <> $1 AND (u.reporting_manager_id = $1 OR (u.reporting_manager_id IS NULL AND t.lead_user_id = $1) OR t.manager_user_id = $1)
       UNION
       SELECT u.id, tree.depth + 1, coalesce(tree.via, tree.id) FROM tree
       JOIN users u ON u.status = 'active' AND u.id <> $1
       LEFT JOIN teams t ON t.id = u.team_id
       WHERE tree.depth < 4 AND (u.reporting_manager_id = tree.id OR (u.reporting_manager_id IS NULL AND t.lead_user_id = tree.id)))
     SELECT DISTINCT ON (id) id, depth, via FROM tree ORDER BY id, depth`, [id])).rows;
  if (tree.length) {
    const ids = tree.map((r: any) => r.id);
    const rows = await timesheetStats(db, s, from, to, today, { userIds: ids });
    const names = (await db.query("SELECT u.id, u.name, u.designation, t.name AS team_name FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = ANY($1)", [ids])).rows;
    const nm = new Map(names.map((x: any) => [x.id, x]));
    const pos = new Map(tree.map((r: any) => [r.id, r]));
    const fillers = new Set(rows.map((r: any) => r.user_id ?? r.id));
    const pending = (await db.query("SELECT count(*)::int AS n FROM sheets WHERE status = 'submitted' AND user_id = ANY($1)", [ids])).rows[0].n;
    const leavePending = (await db.query("SELECT count(*)::int AS n FROM leave_requests WHERE status = 'pending' AND user_id = ANY($1)", [ids])).rows[0].n;
    const people = rows.map((r: any) => {
      const uid = r.user_id ?? r.id; const p: any = pos.get(uid);
      const lead = p?.via ? nm.get(p.via) : null;
      return { ...r, ...nm.get(uid), user_id: uid, unfilled_sheets: r.unfilled_days?.length ?? 0, direct: p?.depth === 1, under_id: p?.via ?? null, under_name: lead?.name ?? null };
    }).sort((a: any, b: any) => (a.utilization ?? 0) - (b.utilization ?? 0));
    // Leads under them who don't fill sheets themselves (TLs under a PM, etc.), with their people's totals.
    const leads = tree.filter((r: any) => r.depth === 1 && !fillers.has(r.id)).map((r: any) => {
      const mine = people.filter((p: any) => p.under_id === r.id);
      const t: any = sumStats(mine);
      return { user_id: r.id, ...nm.get(r.id), people: mine.length, expected: t.expected, leave: t.leave, logged: t.logged, approved: t.approved, billable: t.billable,
        pending: t.pending, unfilled_sheets: t.unfilled_sheets, utilization: t.utilization, fill_rate: t.fill_rate };
    }).filter((l: any) => l.people > 0).sort((a: any, b: any) => b.people - a.people);
    if (people.length || leads.length) sections.push({
      kind: "team", title: leads.length ? "Their team, through their Team Leads" : "Their team",
      totals: sumStats(people), pendingSheets: pending, pendingLeave: leavePending, people, leads,
    });
  }

  // Projects they run as PM or Team Lead: hours in these dates (approved, billable, waiting), people, tasks and the client cap.
  const CAT = "CASE WHEN e.category IS NOT NULL THEN e.category WHEN p.is_internal THEN 'inhouse' ELSE coalesce(a.category, 'billable') END";
  const projects = (await db.query(
    `WITH mine AS (
       SELECT p.id, bool_or(p.pm_user_id = $1 OR m.role = 'pm') AS is_pm FROM projects p
       LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $1 AND m.role IN ('pm','tl')
       WHERE p.status <> 'ended' AND (p.pm_user_id = $1 OR m.user_id IS NOT NULL) GROUP BY p.id),
     hrs AS (
       SELECT e.project_id, sum(e.minutes)::int AS minutes,
         coalesce(sum(e.minutes) FILTER (WHERE ${entryStatus("sh")} = 'approved'),0)::int AS approved,
         coalesce(sum(e.minutes) FILTER (WHERE ${entryStatus("sh")} = 'submitted'),0)::int AS waiting,
         coalesce(sum(e.minutes) FILTER (WHERE ${entryStatus("sh")} = 'approved' AND ${CAT} = 'billable'),0)::int AS billable,
         count(DISTINCT e.user_id)::int AS people_logged
       FROM time_entries e JOIN sheets sh ON sh.id = e.sheet_id JOIN projects p ON p.id = e.project_id LEFT JOIN activity_types a ON a.id = e.activity_type_id
       WHERE e.project_id IN (SELECT id FROM mine) AND e.date BETWEEN $2 AND $3 GROUP BY 1),
     used AS (SELECT project_id, sum(minutes)::int AS minutes FROM time_entries WHERE project_id IN (SELECT id FROM mine) GROUP BY 1),
     tk AS (SELECT project_id, count(*) FILTER (WHERE status <> 'done')::int AS open_tasks, count(*) FILTER (WHERE status <> 'done' AND due_date < $4)::int AS late_tasks,
              count(*) FILTER (WHERE status = 'done' AND updated_at::date BETWEEN $2 AND $3)::int AS done_tasks
            FROM tasks WHERE project_id IN (SELECT id FROM mine) GROUP BY 1)
     SELECT p.id, p.name, p.status, coalesce(nullif(c.company,''), c.name) AS client_name, CASE WHEN mine.is_pm THEN 'pm' ELSE 'tl' END AS as_role,
       st.name AS stage_name, p.delivery_date, p.client_cap_minutes AS cap_minutes, coalesce(used.minutes,0) AS used_minutes,
       coalesce(hrs.minutes,0) AS minutes, coalesce(hrs.approved,0) AS approved, coalesce(hrs.waiting,0) AS waiting, coalesce(hrs.billable,0) AS billable,
       coalesce(hrs.people_logged,0) AS people_logged, coalesce(tk.open_tasks,0) AS open_tasks, coalesce(tk.late_tasks,0) AS late_tasks, coalesce(tk.done_tasks,0) AS done_tasks,
       (SELECT count(*)::int FROM project_members pm WHERE pm.project_id = p.id) AS people
     FROM mine JOIN projects p ON p.id = mine.id JOIN clients c ON c.id = p.client_id LEFT JOIN project_stages st ON st.id = p.stage_id
     LEFT JOIN hrs ON hrs.project_id = p.id LEFT JOIN used ON used.project_id = p.id LEFT JOIN tk ON tk.project_id = p.id
     ORDER BY coalesce(hrs.minutes,0) DESC, p.name`, [id, from, to, today])).rows;
  if (projects.length) {
    const sum = (k: string) => projects.reduce((a: number, p: any) => a + Number(p[k] ?? 0), 0);
    const worked = projects.filter((p: any) => p.minutes > 0);
    // Who logged the hours on their projects in these dates.
    const people = (await db.query(
      `SELECT u.id AS user_id, u.name, u.designation, sum(e.minutes)::int AS minutes, coalesce(sum(e.minutes) FILTER (WHERE ${entryStatus("sh")} = 'approved'),0)::int AS approved,
         count(DISTINCT e.project_id)::int AS projects
       FROM time_entries e JOIN sheets sh ON sh.id = e.sheet_id JOIN users u ON u.id = e.user_id
       WHERE e.project_id = ANY($1) AND e.date BETWEEN $2 AND $3 GROUP BY u.id ORDER BY minutes DESC LIMIT 50`, [worked.map((p: any) => p.id), from, to])).rows;
    sections.push({
      kind: "projects", title: "Projects they run",
      // The table lists projects with hours in these dates first; quiet ones are counted but only the first 200 are sent.
      rows: projects.slice(0, Math.max(200, worked.length)), people,
      totals: {
        projects: projects.length, as_pm: projects.filter((p: any) => p.as_role === "pm").length, as_tl: projects.filter((p: any) => p.as_role === "tl").length,
        with_hours: worked.length, minutes: sum("minutes"), approved: sum("approved"), billable: sum("billable"), waiting: sum("waiting"),
        open_tasks: sum("open_tasks"), late_tasks: sum("late_tasks"), done_tasks: sum("done_tasks"),
        over_cap: projects.filter((p: any) => p.cap_minutes && p.used_minutes > p.cap_minutes).length,
      },
    });
  }

  // Sales: projects they sold, called or estimated (how the old EPM tracked sales), plus leads, calls and conversions.
  const sold = (await db.query(
    `SELECT p.id, p.name, p.status, p.created_at, coalesce(nullif(c.company,''), c.name) AS client_name,
       p.sales_user_id = $1 AS sold, p.caller_user_id = $1 AS called, p.estimator_user_id = $1 AS estimated,
       (SELECT coalesce(sum(e.minutes),0)::int FROM time_entries e WHERE e.project_id = p.id AND e.date BETWEEN $2 AND $3) AS minutes,
       (SELECT coalesce(sum(i.subtotal_minor),0)::bigint FROM invoices i WHERE i.project_id = p.id AND i.issue_date BETWEEN $2 AND $3 AND i.status IN ('unpaid','partially_paid','paid')) AS invoiced_minor
     FROM projects p JOIN clients c ON c.id = p.client_id
     WHERE NOT p.is_internal AND p.system_kind IS NULL AND (p.sales_user_id = $1 OR p.caller_user_id = $1 OR p.estimator_user_id = $1)
     ORDER BY p.created_at DESC`, [id, from, to])).rows;
  const sales = perms.has("leads.create") || perms.has("leads.view_all") || u.role_keys.some((k: string) => k.startsWith("sales"));
  // Others only get this section when they did sales work (brought, converted or called a lead, or sold a project).
  const leadCount = sales || sold.length ? 1 : (await db.query(
    `SELECT (SELECT count(*) FROM leads WHERE (bringer_id = $1 AND created_at::date BETWEEN $2 AND $3) OR (converter_id = $1 AND converted_at::date BETWEEN $2 AND $3))
          + (SELECT count(*) FROM lead_calls WHERE caller_id = $1 AND called_at::date BETWEEN $2 AND $3) AS n`, [id, from, to])).rows[0].n;
  if (sales || sold.length || Number(leadCount) > 0) {
    const l = (await db.query(
      `SELECT count(*) FILTER (WHERE bringer_id = $1 AND created_at::date BETWEEN $2 AND $3)::int AS brought,
         count(*) FILTER (WHERE converter_id = $1 AND converted_at::date BETWEEN $2 AND $3)::int AS converted,
         count(*) FILTER (WHERE (bringer_id = $1 OR caller_id = $1) AND lost_at::date BETWEEN $2 AND $3)::int AS lost,
         count(*) FILTER (WHERE caller_id = $1 AND status NOT IN ('converted','lost','onboarded','rejected'))::int AS open_assigned,
         count(*) FILTER (WHERE (caller_id = $1 OR bringer_id = $1) AND next_follow_up_at < now() AND status NOT IN ('converted','lost','onboarded','rejected'))::int AS overdue,
         coalesce(sum(estimated_value_minor) FILTER (WHERE converter_id = $1 AND converted_at::date BETWEEN $2 AND $3),0)::bigint AS converted_value_minor
       FROM leads`, [id, from, to])).rows[0];
    const calls = (await db.query(
      `SELECT outcome, count(*)::int AS n FROM lead_calls WHERE caller_id = $1 AND called_at::date BETWEEN $2 AND $3 GROUP BY outcome`, [id, from, to])).rows;
    const recent = (await db.query(
      `SELECT id, title, company, status, created_at, converted_at, CASE WHEN converter_id = $1 THEN 'converted' WHEN bringer_id = $1 THEN 'brought' ELSE 'calling' END AS how
       FROM leads WHERE bringer_id = $1 OR caller_id = $1 OR converter_id = $1 ORDER BY greatest(created_at, coalesce(converted_at, created_at)) DESC LIMIT 8`, [id])).rows;
    const inRange = (p: any) => { const d = new Date(p.created_at).toISOString().slice(0, 10); return d >= from && d <= to; };
    const soldRows = sold.map((p: any) => ({ ...p, invoiced_minor: money ? p.invoiced_minor : null, is_new: inRange(p) }));
    sections.push({
      kind: "sales", title: sales ? "Sales" : "Sales calls and estimates",
      totals: {
        ...l, converted_value_minor: money ? l.converted_value_minor : null, calls: calls.reduce((a, c) => a + c.n, 0),
        projects_sold: sold.filter((p: any) => p.sold).length, projects_called: sold.filter((p: any) => p.called).length, projects_estimated: sold.filter((p: any) => p.estimated).length,
        new_projects: soldRows.filter((p: any) => p.is_new && p.sold).length, active_projects: sold.filter((p: any) => p.sold && p.status === "active").length,
        project_minutes: sold.reduce((a: number, p: any) => a + p.minutes, 0),
        project_invoiced_minor: money ? sold.reduce((a: number, p: any) => a + Number(p.invoiced_minor), 0) : null,
      },
      calls, recent,
      // Projects started in these dates first, then by hours (up to 1,000).
      projects: soldRows.sort((a: any, b: any) => Number(b.is_new) - Number(a.is_new) || b.minutes - a.minutes).slice(0, 1000),
    });
  }

  // Billing: invoices they raised and payments they recorded.
  if (perms.has("invoices.manage") || perms.has("payments.record")) {
    const b = (await db.query(
      `SELECT (SELECT count(*)::int FROM audit_log WHERE user_id = $1 AND action IN ('invoice.create','invoice.issue') AND at::date BETWEEN $2 AND $3) AS invoices,
         (SELECT count(*)::int FROM payments WHERE recorded_by = $1 AND received_on BETWEEN $2 AND $3) AS payments,
         (SELECT coalesce(sum(amount_minor),0)::bigint FROM payments WHERE recorded_by = $1 AND received_on BETWEEN $2 AND $3) AS collected_minor,
         (SELECT count(*)::int FROM invoices WHERE status IN ('unpaid','partially_paid') AND due_date < $4) AS overdue_company`, [id, from, to, today])).rows[0];
    sections.push({ kind: "billing", title: "Billing", totals: { ...b, collected_minor: money ? b.collected_minor : null } });
  }

  // HR: people and leave they look after.
  if (perms.has("users.manage") || perms.has("leave.manage")) {
    const h2 = (await db.query(
      `SELECT (SELECT count(*)::int FROM users WHERE status = 'active') AS headcount,
         (SELECT count(*)::int FROM users WHERE joined_on BETWEEN $1 AND $2) AS joined,
         (SELECT count(*)::int FROM users WHERE employment_status = 'notice') AS on_notice,
         (SELECT count(*)::int FROM users WHERE employment_status = 'provisional' AND status = 'active') AS provisional,
         (SELECT count(*)::int FROM leave_requests WHERE status = 'pending') AS leave_pending,
         (SELECT count(*)::int FROM leave_requests WHERE decided_by = $3 AND decided_at::date BETWEEN $1 AND $2) AS leave_decided`, [from, to, id])).rows[0];
    sections.push({ kind: "hr", title: "People and leave", totals: h2 });
  }
  return { from, to, user: { id: u.id, name: u.name, designation: u.designation, roles: u.role_names }, sections };
}));
