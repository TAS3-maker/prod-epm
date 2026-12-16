import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 18: Account Managers do a Billing Manager's work, only for the clients, projects, teams or departments they are given. */
const app = createApp();
const T = "round18";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put" | "delete", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const login = async (email: string): Promise<Who> => { const r = await api("post", "/auth/login").send({ email, password: "password123" }); return { token: r.body.accessToken, id: r.body.user.id }; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, boss: Who, am: Who, emp: Who, other: Who;
const id: Record<string, string> = {};
const role = (k: string) => id[`role:${k}`];
const add = async (name: string, email: string, roles: string[], more: object = {}) => {
  const r = await api("post", "/users", owner).send({ name, email, password: "password123", roleIds: roles.map(role), ...more });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return login(email);
};
const give = async (a: object) => { const r = await api("put", `/users/${am.id}`, owner).send({ accountAccess: a }); expect(r.status, JSON.stringify(r.body)).toBe(200); };
const project = async (name: string, clientId: string, who = owner) => {
  const r = await api("post", "/projects", who).send({ name, clientId, type: "fixed", fixedOption: "one_time", priceMinor: 1000_00, estimatedMinutes: 600, startDate: today });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { id: r.body.project.id as string, invoice: r.body.invoices[0]?.id as string };
};
const names = async (path: string, who = am) => { const r = await api("get", path, who); expect(r.status, `${path} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200); return ((Array.isArray(r.body) ? r.body : r.body.invoices ?? r.body.rows) as any[]).map((x) => x.name ?? x.project_name).sort(); };

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Eighteen", slug: T, name: "Opal", email: "opal@r18.test", password: "password123", seats: 20 });
  owner = await login("opal@r18.test");
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${tenants.body.find((t: any) => t.slug === T).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  for (const r of (await api("get", "/roles", owner)).body) id[`role:${r.key}`] = r.id;
  boss = await add("Bea Boss", "bea@r18.test", ["billing_manager"]);
  emp = await add("Ed Emp", "ed@r18.test", ["employee"]);
  other = await add("Olga Other", "olga@r18.test", ["employee"]);
  id.dept = (await api("post", "/departments", owner).send({ name: "Design" })).body.id;
  id.team = (await api("post", "/teams", owner).send({ name: "Web", departmentId: id.dept })).body.id;
  await api("put", `/users/${emp.id}`, owner).send({ teamId: id.team }).expect(200);
  for (const c of ["Acme", "Zeta"]) id[c] = (await api("post", "/clients", owner).send({ name: c, email: `${c.toLowerCase()}@c.test`, country: "US", taxNotRegistered: true })).body.id;
  for (const [k, c] of [["A1", "Acme"], ["A2", "Acme"], ["Z1", "Zeta"], ["Z2", "Zeta"]]) { const x = await project(k, id[c]); id[k] = x.id; id[`inv:${k}`] = x.invoice; }
  await api("put", `/projects/${id.Z1}/members`, owner).send({ memberIds: [emp.id] }).expect(200);
  await api("put", `/projects/${id.A1}/members`, owner).send({ memberIds: [other.id] }).expect(200);
});

describe("adding an Account Manager", () => {
  it("needs a reporting manager", async () => {
    const r = await api("post", "/users", owner).send({ name: "Amy AM", email: "amy@r18.test", password: "password123", roleIds: [role("account_manager")] });
    expect(r.status).toBe(400);
    expect(r.body.error.fields.reportingManagerId[0]).toMatch(/reports to/);
    am = await add("Amy AM", "amy@r18.test", ["account_manager"], { reportingManagerId: boss.id });
    // …and can't lose them later, or be made one without.
    expect((await api("put", `/users/${am.id}`, owner).send({ reportingManagerId: null })).status).toBe(400);
    expect((await api("put", `/users/${other.id}`, owner).send({ roleIds: [role("account_manager")] })).status).toBe(400);
  });
  it("sees nothing until something is given", async () => {
    expect(await names("/projects")).toEqual([]);
    expect(await names("/clients")).toEqual([]);
    expect(await names("/invoices")).toEqual([]);
  });
});

describe("what they see", () => {
  it("a client: all its projects and invoices, and no other client anywhere", async () => {
    await give({ clientIds: [id.Acme] });
    expect(await names("/projects")).toEqual(["A1", "A2"]);
    expect(await names("/clients")).toEqual(["Acme"]);
    expect(await names("/invoices")).toEqual(["A1", "A2"]);
    for (const p of [`/projects/${id.Z1}`, `/clients/${id.Zeta}`, `/invoices/${id["inv:Z1"]}`, `/projects/${id.Z1}/hours`, `/projects/${id.Z1}/activity`, `/projects/${id.Z1}/files`, `/projects/${id.Z1}/tasks`, `/projects/${id.Z1}/notes`])
      expect((await api("get", p, am)).status, p).toBeGreaterThanOrEqual(403);
    // Every list, report, chart and export they can open: no trace of the other client, its projects or invoices.
    const z = (await api("get", `/invoices/${id["inv:Z1"]}`, owner)).body;
    const secret = [id.Zeta, id.Z1, id.Z2, id["inv:Z1"], id["inv:Z2"], '"Zeta"', "zeta@c.test", z.number ?? z.invoice?.number];
    expect(secret.every(Boolean)).toBe(true);
    const q = `from=${today}&to=${today}`;
    for (const p of ["/dashboard", "/dashboard/widgets", "/dashboard/extra", "/charts", "/billing/ready", "/invoices/pending", "/rates/projects", "/rates/clients", `/performance/people?${q}`, `/performance/teams?${q}`, `/performance/sales?${q}`,
      `/reports/hours?${q}`, "/reports/revenue", "/reports/receivables", `/reporting/entries?${q}&who=everyone`, `/reporting/utilization?${q}`, `/reporting/standup?date=${today}`, "/reporting/leave-credits", `/reporting/leave?${q}`,
      "/expenses", "/assignments", "/users", "/org-chart", "/notifications", "/inbox", "/mentionable", "/calendar",
      "/export/clients", "/export/projects", "/export/billing_lines", "/export/invoices", "/export/payments", "/export/time"]) {
      const r = await api("get", p, am);
      if (![200, 400, 403].includes(r.status)) throw new Error(`${p}: ${r.status} ${r.text.slice(0, 200)}`);
      for (const x of secret) expect(r.text ?? "", `${p} shows ${x}`).not.toContain(x);
    }
    expect((await api("get", "/export/clients", am)).text).toContain("Acme");
    // Totals count only their invoices.
    const rev = (await api("get", "/reports/revenue", am)).body[0];
    expect(Number(rev.invoiced_minor)).toBe(2000_00);
    expect(Number((await api("get", "/reports/revenue", boss)).body[0].invoiced_minor)).toBe(4000_00);
    expect((await api("get", "/export/all", am)).status).toBe(403);
    expect((await api("get", "/export/users", am)).status).toBe(403);
  });
  it("a project, a team and a department", async () => {
    await give({ projectIds: [id.Z2] });
    expect(await names("/projects")).toEqual(["Z2"]);
    expect(await names("/clients")).toEqual(["Zeta"]);
    expect(await names("/invoices")).toEqual(["Z2"]);
    await give({ teamIds: [id.team] }); // Ed, in this team, is on Z1
    expect(await names("/projects")).toEqual(["Z1"]);
    await give({ departmentIds: [id.dept], projectIds: [id.A2] });
    expect(await names("/projects")).toEqual(["A2", "Z1"]);
    // Ed joins another project: it's theirs from then on.
    await api("put", `/projects/${id.A1}/members`, owner).send({ memberIds: [other.id, emp.id] }).expect(200);
    expect(await names("/projects")).toEqual(["A1", "A2", "Z1"]);
    await api("put", `/projects/${id.A1}/members`, owner).send({ memberIds: [other.id] }).expect(200);
  });
  it("the people on their projects, with full details; others by name only, and nobody's cost but theirs", async () => {
    await give({ clientIds: [id.Acme] });
    const us = (await api("get", "/users", am)).body as any[];
    expect(us.find((u) => u.id === other.id)).toHaveProperty("email");
    expect(us.find((u) => u.id === emp.id)).not.toHaveProperty("email");
    expect(us.find((u) => u.id === emp.id)).not.toHaveProperty("cost_per_hour_minor");
    expect((await api("get", `/users/${emp.id}`, am)).status).toBe(403);
    expect((await api("get", `/users/${emp.id}/overview`, am)).status).toBe(403);
    expect((await api("get", `/reporting/person/${emp.id}`, am)).status).toBe(403);
    expect((await api("put", `/users/${other.id}/cost`, am).send({ costPerHourMinor: 1 })).status).toBe(403);
  });
  it("doesn't count a filled day as unfilled because part of it went on other accounts", async () => {
    const day = async (who: Who, entries: any[]) => {
      const r = await api("put", "/sheets/day", who).send({ date: today, entries });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };
    await api("put", `/projects/${id.Z1}/members`, owner).send({ memberIds: [emp.id, other.id] }).expect(200);
    await day(other, [{ projectId: id.A1, minutes: 120, description: "Acme work" }, { projectId: id.Z1, minutes: 390, description: "Zeta secret work" }]);
    const u = (await api("get", `/reporting/utilization?from=${today}&to=${today}`, am)).body;
    expect(u.people.map((p: any) => p.user_id)).toContain(other.id);
    expect(u.people.map((p: any) => p.user_id)).not.toContain(emp.id);
    expect(u.people.find((p: any) => p.user_id === other.id).logged).toBe(510);
    const e = await api("get", `/reporting/entries?from=${today}&to=${today}&who=everyone`, am);
    expect(e.text).toContain("Acme work");
    expect(e.text).not.toContain("Zeta secret work");
    expect((await api("get", `/reporting/person/${other.id}?from=${today}&to=${today}`, am)).text).not.toContain("Zeta secret work");
  });
});

describe("what they do", () => {
  it("invoices, records payments and refunds on their own accounts only", async () => {
    expect((await api("post", `/invoices/${id["inv:A1"]}/payments`, am).send({ amountMinor: 100_00, receivedOn: today, method: "bank_transfer", reference: "" })).status).toBe(200);
    expect((await api("post", `/invoices/${id["inv:Z1"]}/payments`, am).send({ amountMinor: 100_00, receivedOn: today, method: "bank_transfer", reference: "" })).status).toBe(404);
    expect((await api("post", `/invoices/${id["inv:Z1"]}/cancel`, am).send({ reason: "Wrong amount" })).status).toBe(404);
    expect((await api("post", `/invoices/${id["inv:A1"]}/refund`, am).send({ refundedOn: today, reason: "Asked" })).status).toBe(200);
    expect((await api("put", `/clients/${id.Zeta}`, am).send({ notes: "x" })).status).toBe(404);
    await api("delete", `/clients/${id.Zeta}`, am);
    expect((await api("get", `/clients/${id.Zeta}`, owner)).status).toBe(200);
    expect((await api("post", "/expenses", am).send({ projectId: id.Z1, date: today, description: "x", amountMinor: 100 })).status).toBe(403);
    expect((await api("post", "/expenses", am).send({ projectId: id.A1, date: today, description: "x", amountMinor: 100 })).status).toBe(200);
  });
  it("adds a client and a project, which become theirs until they're taken away", async () => {
    const c = await api("post", "/clients", am).send({ name: "Nova", email: "nova@c.test", country: "US", taxNotRegistered: true });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const p = await project("N1", c.body.id, am);
    expect(p.invoice).toBeTruthy();
    expect(await names("/projects")).toEqual(["A1", "A2", "N1"]);
    const acc = (await api("get", `/users/${am.id}/account-access`, owner)).body;
    expect(acc.clients.map((x: any) => x.name)).toEqual(["Acme", "Nova"]);
    expect(acc.projects).toEqual([]); // the project comes with its client
    await give({ clientIds: [id.Acme] });
    expect(await names("/projects")).toEqual(["A1", "A2"]);
  });
  it("is told about money on their own projects only", async () => {
    const text = async (who: Who) => JSON.stringify((await api("get", "/notifications", who)).body);
    await api("post", `/invoices/${id["inv:A2"]}/payments`, owner).send({ amountMinor: 111_00, receivedOn: today, method: "bank_transfer", reference: "" }).expect(200);
    await api("post", `/invoices/${id["inv:Z2"]}/payments`, owner).send({ amountMinor: 222_00, receivedOn: today, method: "bank_transfer", reference: "" }).expect(200);
    expect(await text(am)).toContain("111.00");
    expect(await text(am)).not.toContain("222.00");
    expect(await text(boss)).toContain("222.00");
  });
  it("can't get round the limit with the address, or change their own accounts", async () => {
    expect(await names("/invoices?x=/approvals/")).toEqual(["A1", "A2"]);
    expect((await api("put", `/users/${am.id}`, am).send({ accountAccess: { clientIds: [id.Zeta] } })).status).toBe(403);
    expect((await api("get", "/account-options", am)).status).toBe(403);
  });
  it("loses a permission switched off for them, and the limit with a full-billing role", async () => {
    await api("put", `/users/${am.id}/access`, owner).send({ overrides: { invoices: "view" } }).expect(200);
    expect((await api("post", `/invoices/${id["inv:A2"]}/payments`, am).send({ amountMinor: 1_00, receivedOn: today, method: "bank_transfer", reference: "" })).status).toBe(403);
    expect(await names("/invoices")).toEqual(["A1", "A2"]);
    await api("put", `/users/${am.id}`, owner).send({ roleIds: [role("account_manager"), role("sales_tl")] }).expect(200);
    expect(await names("/projects")).toEqual(["A1", "A2"]); // another role without amounts doesn't lift it
    await api("put", `/users/${am.id}`, owner).send({ roleIds: [role("account_manager"), role("billing_manager")] }).expect(200);
    expect((await names("/projects")).length).toBe(5);
    await api("put", `/users/${am.id}`, owner).send({ roleIds: [role("employee")] }).expect(200);
    expect((await api("get", `/users/${am.id}/account-access`, owner)).body.clients).toEqual([]); // gone with the role
  });
});
