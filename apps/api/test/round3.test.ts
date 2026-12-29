import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { todayIn, addDays } from "../src/lib/dates";
import { withPlatform, withTenant } from "@eszy/db";
import { pool } from "../src/lib/context";

/** Round 3: the rest of the old EPM (employees, clients, project assignment, reporting, notes, accessory requests). */
const app = createApp();
const today = todayIn("Asia/Kolkata");
const T = "round3";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put" | "patch" | "delete", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const login = async (email: string): Promise<Who> => {
  const r = await api("post", "/auth/login").send({ email, password: "password123" });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { token: r.body.accessToken, id: r.body.user.id };
};
let owner: Who, tl: Who, emp: Who;
const ids: Record<string, string> = {};
const lastWorkday = (n: number) => { let d = addDays(today, n); while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, -1); return d; };

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Three", slug: T, name: "Ora", email: "ora@r3.test", password: "password123", seats: 30 });
  owner = await login("ora@r3.test");
  // This file checks kinds of work that come from the detailed work types (Masters).
  await api("put", "/settings", owner).send({ policies: { workTypeMode: "detailed" } });
  const roles = (await api("get", "/roles", owner)).body as any[];
  const role = (k: string) => roles.find((r) => r.key === k).id;
  // An admin can set the password directly instead of inviting.
  const t = await api("post", "/users", owner).send({ name: "Tom Lead", email: "tom@r3.test", roleIds: [role("team_lead"), role("employee")], password: "password123", employeeCode: "R3-001", joinedOn: addDays(today, -300) });
  expect(t.status, JSON.stringify(t.body)).toBe(200);
  expect(t.body.inviteUrl).toBeNull();
  tl = await login("tom@r3.test");
  ids.team = (await api("post", "/teams", owner).send({ name: "Web", leadUserId: tl.id })).body.id;
  const e = await api("post", "/users", owner).send({ name: "Ema Emp", email: "ema@r3.test", roleIds: [role("employee")], password: "password123", teamId: ids.team,
    employeeCode: "R3-002", employmentStatus: "provisional", designation: "Developer", joinedOn: addDays(today, -60) });
  expect(e.status, JSON.stringify(e.body)).toBe(200);
  emp = await login("ema@r3.test");
});

describe("employees", () => {
  it("keeps employee ID, employment status, designation and reporting manager", async () => {
    await api("put", `/users/${emp.id}`, owner).send({ reportingManagerId: tl.id }).expect(200);
    const u = (await api("get", `/users/${emp.id}`, owner)).body;
    expect(u).toMatchObject({ employee_code: "R3-002", employment_status: "provisional", designation: "Developer", reporting_manager_name: "Tom Lead" });
  });
  it("rejects a duplicate employee ID", async () => {
    const r = await api("put", `/users/${tl.id}`, owner).send({ employeeCode: "R3-002" });
    expect(r.status).toBe(409);
  });
});

describe("clients and projects", () => {
  it("stores Upwork hiring details on a client and returns a full client page", async () => {
    const c = await api("post", "/clients", owner).send({ name: "Mia", company: "BrightCart", clientType: "upwork", hiringId: "UPW-77", contactName: "Mia Chen", country: "US" });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    ids.client = c.body.id;
    ids.internalClient = (await api("post", "/clients", owner).send({ name: "Us", country: "IN" })).body.id;
    const d = (await api("get", `/clients/${ids.client}`, owner)).body;
    expect(d).toMatchObject({ client_type: "upwork", hiring_id: "UPW-77", contact_name: "Mia Chen" });
    expect(d.totals).toBeDefined();
    await api("post", `/clients/${ids.client}/comments`, owner).send({ body: "Prefers Slack" }).expect(200);
  });
  it("assigns a TL when the project is created, and the TL assigns members", async () => {
    const p = await api("post", "/projects", owner).send({
      clientId: ids.client, name: "Store", type: "hourly", billingType: "postpaid", hourlyRateMinor: 2000, tlIds: [tl.id], tags: ["shopify"],
      billingLines: [{ label: "Budget", minutes: 100 * 60, amountMinor: 200000 }],
    });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    ids.project = p.body.project.id;
    let a = (await api("get", "/assignments", tl)).body.projects.find((x: any) => x.id === ids.project);
    expect(a.tls.map((x: any) => x.id)).toEqual([tl.id]);
    expect(a.members).toEqual([]);
    await api("put", `/projects/${ids.project}/members`, tl).send({ memberIds: [emp.id] }).expect(200);
    a = (await api("get", "/assignments", tl)).body.projects.find((x: any) => x.id === ids.project);
    expect(a.members.map((x: any) => x.id)).toEqual([emp.id]);
    // A TL can't change the TLs.
    expect((await api("put", `/projects/${ids.project}/members`, tl).send({ memberIds: [emp.id], tlIds: [] })).status).toBe(403);
    const internal = await api("post", "/projects", owner).send({ clientId: ids.internalClient, name: "Internal", type: "hourly", billingType: "postpaid", hourlyRateMinor: 0, isInternal: true, memberIds: [emp.id, tl.id] });
    ids.internal = internal.body.project.id;
  });
  it("sets a Project Lead, who joins the project and shows on its activity", async () => {
    const r = await api("put", `/projects/${ids.project}/members`, owner).send({ memberIds: [emp.id], leadUserId: emp.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = (await api("get", `/projects/${ids.project}`, owner)).body;
    expect(p.lead_user_id ?? p.project?.lead_user_id).toBe(emp.id);
    const act = (await api("get", `/projects/${ids.project}/activity`, owner)).body as any[];
    expect(act.find((a) => a.action === "project.team" && a.data?.lead)?.data.lead).toEqual([null, "Ema Emp"]);
    // A Team Lead can't choose the Project Lead.
    expect((await api("put", `/projects/${ids.project}/members`, tl).send({ memberIds: [emp.id], leadUserId: null })).status).toBe(403);
    // A new lead who wasn't on the project is added to it.
    await api("put", `/projects/${ids.project}/members`, owner).send({ memberIds: [emp.id], leadUserId: tl.id }).expect(200);
    const m = (await api("get", `/projects/${ids.project}`, owner)).body;
    expect((m.members ?? m.project?.members).map((x: any) => x.id)).toContain(tl.id);
    await api("put", `/projects/${ids.project}/members`, owner).send({ memberIds: [emp.id], leadUserId: null }).expect(200);
  });
  it("transfers a project's TL to someone else", async () => {
    const r = await api("post", "/assignments/transfer", owner).send({ fromUserId: tl.id, toUserId: owner.id, role: "tl", projectIds: [ids.project] });
    expect(r.body.moved).toBe(1);
    await api("post", "/assignments/transfer", owner).send({ fromUserId: owner.id, toUserId: tl.id, role: "tl", projectIds: [ids.project] }).expect(200);
  });
  it("keeps task details and statuses", async () => {
    const t = await api("post", `/projects/${ids.project}/tasks`, owner).send({ title: "Checkout", assigneeIds: [emp.id], priority: "high", description: "Validate cards", status: "in_progress", estimatedMinutes: 600 });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    await api("put", `/tasks/${t.body.id}`, emp).send({ status: "review" }).expect(200);
    const list = (await api("get", `/projects/${ids.project}/tasks`, owner)).body;
    expect(list[0]).toMatchObject({ status: "review", priority: "high", description: "Validate cards" });
  });
});

describe("reporting", () => {
  it("splits hours into billable, in-house and no work, and counts unfilled days", async () => {
    const acts = (await api("get", "/lists/activity-types", owner)).body as any[];
    const dev = acts.find((a) => a.name === "Development").id;
    const idle = (await api("post", "/lists/activity-types", owner).send({ name: "Waiting for client", category: "no_work" })).body.id;
    const d = lastWorkday(-1);
    const save = await api("put", "/sheets/day", emp).send({ date: d, entries: [
      { projectId: ids.project, minutes: 300, activityTypeId: dev, description: "Cart" },
      { projectId: ids.project, minutes: 60, activityTypeId: idle },
      { projectId: ids.internal, minutes: 150, description: "Training" },
    ] });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    await api("post", "/sheets/day/submit", emp).send({ date: d }).expect(200);
    const sheet = (await api("get", "/approvals/sheets", tl)).body.find((s: any) => s.date === d);
    await api("post", `/approvals/sheets/${sheet.id}/approve`, tl).expect(200);

    const r = await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const me = r.body.people.find((p: any) => p.user_id === emp.id);
    expect(me).toMatchObject({ expected: 510, billable: 300, no_work: 60, inhouse: 150, approved: 510, unfilled: 0 });
    // Tom is a Team Lead, but he can log hours and is a member of the Internal project, so he fills sheets too.
    expect(r.body.people.find((p: any) => p.user_id === tl.id)).toMatchObject({ expected: 510 });
    // Being the TL of a project counts as being on it too: off Internal, Tom still leads Store.
    await api("put", `/projects/${ids.internal}/members`, owner).send({ memberIds: [emp.id] }).expect(200);
    const off = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body;
    expect(off.people.find((p: any) => p.user_id === tl.id)).toMatchObject({ expected: 510 });
    await api("put", `/projects/${ids.internal}/members`, owner).send({ memberIds: [emp.id, tl.id] }).expect(200);
    // An employee who isn't on any project doesn't fill sheets yet either.
    const roles = (await api("get", "/roles", owner)).body as any[];
    const nb = await api("post", "/users", owner).send({ name: "Nia New", email: "nia@r3.test", roleIds: [roles.find((x) => x.key === "employee").id], password: "password123", joinedOn: addDays(today, -30) });
    expect(nb.status, JSON.stringify(nb.body)).toBe(200);
    const nia = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people.map((p: any) => p.name);
    expect(nia).not.toContain("Nia New");
    await api("put", `/projects/${ids.internal}/members`, owner).send({ memberIds: [emp.id, tl.id, nb.body.user?.id ?? nb.body.id] }).expect(200);
    expect((await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people.map((p: any) => p.name)).toContain("Nia New");
    await api("put", `/projects/${ids.internal}/members`, owner).send({ memberIds: [emp.id, tl.id] }).expect(200);
  });
  it("lets a TL see only their people, and an employee only themself", async () => {
    const d = lastWorkday(-1);
    const asEmp = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, emp)).body.people;
    expect(asEmp.map((p: any) => p.user_id)).toEqual([emp.id]);
    const asTl = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, tl)).body.people.map((p: any) => p.user_id).sort();
    expect(asTl).toEqual([emp.id, tl.id].sort());
    expect((await api("get", `/reporting/person/${tl.id}`, emp)).status).toBe(403);
  });
  it("returns attendance, unfilled sheets, the master report and a person report", async () => {
    const d = lastWorkday(-1);
    const att = (await api("get", `/reporting/attendance?from=${d}&to=${d}`, owner)).body;
    expect(att.people.find((p: any) => p.user_id === emp.id).days[0].status).toBe("present");
    // The Team Lead is on a project, so he has attendance and shows as unfilled until he fills his sheet.
    expect(att.people.find((p: any) => p.user_id === tl.id)).toBeDefined();
    const un = (await api("get", `/reporting/unfilled?from=${d}&to=${d}`, owner)).body;
    expect(un.rows.map((r: any) => r.user_id)).toContain(tl.id);
    // Top clients count client projects only, not the company's own in-house work.
    const all = (await api("get", `/reporting/entries?from=${d}&to=${d}`, owner)).body;
    expect(all.groups.client.map((c: any) => c.key)).toEqual([ids.client]);
    const m = (await api("get", `/reporting/entries?from=${d}&to=${d}&category=no_work`, owner)).body;
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0].minutes).toBe(60);
    const p = (await api("get", `/reporting/person/${emp.id}?from=${d}&to=${d}`, owner)).body;
    expect(p.entries).toHaveLength(3);
    expect(p.byProject[0].project_name).toBe("Store");
    const o = (await api("get", `/users/${emp.id}/overview?from=${d}&to=${d}`, owner)).body;
    expect(o.projects.map((x: any) => x.name).sort()).toEqual(["Internal", "Store"]);
    expect(o.stats.billable).toBe(300);
  });
  it("lists employees' timesheets only, unless Everyone is picked or the person is picked by name", async () => {
    const d = lastWorkday(-1);
    const save = await api("put", "/sheets/day", tl).send({ date: d, entries: [{ projectId: ids.internal, minutes: 120, description: "Code review" }] });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    const who = async (extra: string) => new Set(((await api("get", `/reporting/entries?from=${d}&to=${d}${extra}`, owner)).body.rows as any[]).map((r) => r.user_id));
    // On a project, the Team Lead's sheets count like an employee's.
    expect((await who("")).has(tl.id)).toBe(true);
    // With "Fills a daily timesheet" switched off, he's left out unless Everyone is picked or he's picked by name.
    const tid = (await withPlatform(pool, (db) => db.query("SELECT id FROM tenants WHERE slug = $1", [T]))).rows[0].id;
    const sw = (v: string | null) => withTenant(pool, tid, (db) => db.query("UPDATE users SET permission_overrides = CASE WHEN $2::text IS NULL THEN permission_overrides - 'own_timesheet' ELSE permission_overrides || jsonb_build_object('own_timesheet', $2::text) END WHERE id = $1", [tl.id, v]));
    await sw("view");
    try {
      const employees = await who("");
      expect(employees.has(emp.id)).toBe(true);
      expect(employees.has(tl.id)).toBe(false);
      expect((await who("&who=everyone")).has(tl.id)).toBe(true);
      expect((await who(`&userId=${tl.id}`)).has(tl.id)).toBe(true);
    } finally { await sw(null); }
  });
  it("counts someone made inactive without a leaving date up to their last day with hours", async () => {
    const d = lastWorkday(-1);
    const tid = (await withPlatform(pool, (db) => db.query("SELECT id FROM tenants WHERE slug = $1", [T]))).rows[0].id;
    const set = (status: string) => withTenant(pool, tid, (db) => db.query("UPDATE users SET status = $2, inactive_from = NULL, last_working_day = NULL, deactivated_at = NULL WHERE id = $1", [emp.id, status]));
    await set("disabled");
    try {
      const r = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body;
      const me = r.people.find((p: any) => p.user_id === emp.id);
      // Same hours as All timesheets shows for that day.
      const sums = (await api("get", `/reporting/entries?from=${d}&to=${d}&who=everyone&userId=${emp.id}`, owner)).body.sums;
      expect(me?.logged).toBe(sums.reduce((a: number, x: any) => a + x.minutes, 0));
      expect(me.logged).toBeGreaterThan(0);
      // A later day (after their last hours) has nothing expected of them.
      const later = (await api("get", `/reporting/utilization?from=${today}&to=${today}`, owner)).body.people.find((p: any) => p.user_id === emp.id);
      expect(later?.expected ?? 0).toBe(0);
    } finally { await set("active"); }
  });
  it("lets an approver change an entry and send an approved sheet back", async () => {
    const d = lastWorkday(-1);
    const sheet = (await api("get", `/approvals/sheets?status=approved&from=${d}&to=${d}`, owner)).body.find((s: any) => s.user_id === emp.id);
    const e = sheet.entries.find((x: any) => x.minutes === 60);
    // The company default lets only an Admin change approved sheets: the TL can't.
    expect((await api("patch", `/approvals/entries/${e.id}`, tl).send({ minutes: 90 })).status).toBe(403);
    const ch = await api("patch", `/approvals/entries/${e.id}`, owner).send({ minutes: 90, description: "Waited for the client's reply" });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    expect(ch.body).toMatchObject({ minutes: 90, description: "Waited for the client's reply" });
    // The edit shows on the project's activity, under Changes.
    const act = (await api("get", `/projects/${ids.project}/activity`, owner)).body as any[];
    expect(act.find((a) => a.action === "entry.update")).toMatchObject({ kind: "change", who: "Ora", data: expect.objectContaining({ person: "Ema Emp", changes: expect.objectContaining({ minutes: [60, 90] }) }) });
    const me = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people.find((p: any) => p.user_id === emp.id);
    expect(me).toMatchObject({ approved: 540, no_work: 90 });
    // Sending the approved day back takes its hours out of the approved totals until it's approved again.
    await api("post", "/approvals/sheets/bulk", owner).send({ ids: [sheet.id], action: "reject", note: "Split the waiting time by project" }).expect(200);
    const back = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people.find((p: any) => p.user_id === emp.id);
    expect(back).toMatchObject({ approved: 0 });
    expect((await api("get", `/sheets/day?date=${d}`, emp)).body.sheet.status).toBe("rejected");
    // Back as it was for the tests below.
    await api("patch", `/approvals/entries/${e.id}`, owner).send({ minutes: 60 }).expect(409);
    const re = await api("post", "/sheets/day/submit", emp).send({ date: d });
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    await api("patch", `/approvals/entries/${e.id}`, owner).send({ minutes: 60 }).expect(200);
    // Submitted again, the day waits for the approver (it doesn't approve itself from the old approvals).
    expect((await api("get", `/sheets/day?date=${d}`, emp)).body.sheet.status).toBe("submitted");
    await api("post", `/approvals/sheets/${sheet.id}/approve`, owner).expect(200);
  });
  it("counts a short leave as a few hours off the day", async () => {
    const types = (await api("get", "/leave/types", emp)).body as any[];
    const d = lastWorkday(-2);
    const r = await api("post", "/leave/requests", emp).send({ leaveTypeId: types[0].id, startDate: d, endDate: d, part: "short", shortMinutes: 120, reason: "Bank" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Number(r.body.days)).toBe(0.2);
    await api("post", `/leave/requests/${r.body.id}/approve`, tl).expect(200);
    const day = (await api("get", `/sheets/day?date=${d}`, emp)).body;
    expect(day.expected.minutes).toBe(390);
  });
  it("adds up two half days on one day (morning and afternoon) to a full day off", async () => {
    // The old EPM let people take a morning and an afternoon half day on the same date; imports keep both.
    const d = lastWorkday(-3);
    const tid = (await withPlatform(pool, (db) => db.query("SELECT id FROM tenants WHERE slug = $1", [T]))).rows[0].id;
    await withTenant(pool, tid, async (db) => {
      const lt = (await db.query("SELECT id FROM leave_types ORDER BY name LIMIT 1")).rows[0].id;
      for (let i = 0; i < 2; i++)
        await db.query("INSERT INTO leave_requests (tenant_id, user_id, leave_type_id, start_date, end_date, half_day, days, status) VALUES ($1,$2,$3,$4,$4,true,0.5,'approved')", [tid, emp.id, lt, d]);
    });
    expect((await api("get", `/sheets/day?date=${d}`, emp)).body.expected.minutes).toBe(0);
    const un = (await api("get", `/reporting/unfilled?from=${d}&to=${d}`, owner)).body;
    expect(un.rows.map((r: any) => r.user_id)).not.toContain(emp.id);
    const me = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people.find((p: any) => p.user_id === emp.id);
    expect(me).toMatchObject({ expected: 0, leave: 510, leave_days: 1, unfilled: 0 });
  });
  it("still counts someone who has since left for the days before they left", async () => {
    // The old EPM drops a deactivated person's past hours from its totals; eszy keeps the days they worked.
    const d = lastWorkday(-6); // not -5: on a Wednesday that is the day with two half days above
    const tid = (await withPlatform(pool, (db) => db.query("SELECT id FROM tenants WHERE slug = $1", [T]))).rows[0].id;
    const set = (status: string, from: string | null) => withTenant(pool, tid, (db) => db.query("UPDATE users SET status = $2, inactive_from = $3 WHERE id = $1", [emp.id, status, from]));
    await set("disabled", lastWorkday(-1));
    try {
      const people = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people;
      expect(people.find((p: any) => p.user_id === emp.id)).toMatchObject({ expected: 510 });
      // All timesheets says how much of its total is by people who have since left.
      const y = lastWorkday(-1);
      const left = (await api("get", `/reporting/entries?from=${y}&to=${y}&who=everyone`, owner)).body.left;
      expect(left).toEqual([expect.objectContaining({ user_id: emp.id, name: "Ema Emp", since: lastWorkday(-1) })]);
      // Reports → Teams and Sheets show the same note.
      expect((await api("get", `/reporting/utilization?from=${y}&to=${y}`, owner)).body.left).toEqual([expect.objectContaining({ user_id: emp.id, since: lastWorkday(-1) })]);
      // Reports tag their name: anyone signed in can see who was deactivated and since when.
      const gone = (await api("get", "/users/deactivated", tl)).body;
      expect(gone).toEqual([expect.objectContaining({ id: emp.id, since: lastWorkday(-1) })]);
      await set("disabled", addDays(d, -1));
      const later = (await api("get", `/reporting/utilization?from=${d}&to=${d}`, owner)).body.people;
      expect(later.find((p: any) => p.user_id === emp.id)?.expected ?? 0).toBe(0);
    } finally { await set("active", null); }
  });
});

describe("notes and accessory requests", () => {
  it("keeps private and shared notes", async () => {
    await api("post", "/notes", emp).send({ body: "Remember the demo" }).expect(200);
    expect((await api("post", "/notes", emp).send({ body: "For all", visibility: "everyone" })).status).toBe(403);
    await api("post", "/notes", owner).send({ title: "Policy", body: "Office closes at 7", visibility: "everyone" }).expect(200);
    const mine = (await api("get", "/notes", emp)).body.map((n: any) => n.body).sort();
    expect(mine).toEqual(["Office closes at 7", "Remember the demo"]);
    expect((await api("get", "/notes", tl)).body.map((n: any) => n.body)).toEqual(["Office closes at 7"]);
  });
  it("lets an employee ask for an accessory and HR answer", async () => {
    const r = await api("post", "/asset-requests", emp).send({ kind: "new", category: "Monitor", details: "Second screen for design work", priority: "low" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await api("post", `/asset-requests/${r.body.id}/decide`, owner).send({ status: "done", response: "On your desk" }).expect(200);
    const mine = (await api("get", "/asset-requests", emp)).body;
    expect(mine[0]).toMatchObject({ status: "done", response: "On your desk" });
  });
});
