import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { todayIn, addDays } from "../src/lib/dates";

/**
 * The whole chain in one go, the way the screens do it: an employee is invited and joins a team, a client and an hourly
 * project are set up with the New project form, the employee logs time, the team lead approves (and rejects one entry,
 * which the employee fixes), the billing manager invoices the approved hours and records the payment, and every report
 * then tells the same story: hours, invoice state, revenue, average rate and money owed.
 */
const app = createApp();
const today = todayIn("Asia/Kolkata");
const T = "chain";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put" | "delete", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };

let owner: Who, tl: Who, bm: Who, emp: Who;
const ids: Record<string, string> = {};
const d1 = addDays(today, -2), d2 = addDays(today, -1);
const RATE = 25_00; // $25 an hour

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Chain Co", slug: T, name: "Omar Owner", email: "omar@chain.test", password: "password123", country: "IN", currency: "INR" }));
  const l = ok(await api("post", "/auth/login").send({ email: "omar@chain.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 50 }));
});

/** Invited like on the Employees page: an invite link, then the person sets a password. */
async function invite(name: string, email: string, roleKeys: string[], extra: Record<string, unknown> = {}): Promise<Who> {
  const roles = ok(await api("get", "/roles", owner)) as any[];
  const r = ok(await api("post", "/users", owner).send({ name, email, roleIds: roleKeys.map((k) => roles.find((x) => x.key === k).id), joinedOn: addDays(today, -60), ...extra }));
  const token = new URL(r.inviteUrl).searchParams.get("token");
  const a = ok(await api("post", "/auth/accept-invite").send({ token, password: "password123" }));
  return { token: a.accessToken, id: a.user.id };
}

describe("from a new employee to a paid invoice", () => {
  it("1. adds people: a team lead with a team, an employee in it, a billing manager", async () => {
    tl = await invite("Tia Lead", "tia@chain.test", ["team_lead", "employee"]);
    ids.team = ok(await api("post", "/teams", owner).send({ name: "Web", leadUserId: tl.id })).id;
    emp = await invite("Eric Emp", "eric@chain.test", ["employee"], { teamId: ids.team });
    bm = await invite("Bina Billing", "bina@chain.test", ["billing_manager"]);
    const me = ok(await api("get", "/me", emp));
    expect(me.user?.name ?? me.name).toBe("Eric Emp");
  });

  it("2. creates the client and the hourly project, and puts the employee on it", async () => {
    ids.client = ok(await api("post", "/clients", owner).send({ name: "Globex", country: "US", contactName: "Hank", email: "hank@globex.test", dueDays: 10 })).id;
    // The New project form needs a billing channel for client work.
    const noChannel = await api("post", "/projects/setup", owner).send({ kind: "client", clientId: ids.client, name: "Globex app", billing: "hourly", currency: "USD", hourlyRateMinor: RATE, invoiceMode: "manual", cycle: "month", startDate: d1, authEnabled: false });
    expect(noChannel.status).toBe(400);
    const r = ok(await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId: ids.client, name: "Globex app", billing: "hourly", currency: "USD",
      hourlyRateMinor: RATE, invoiceMode: "manual", cycle: "month", startDate: d1, authEnabled: false }));
    ids.project = r.project.id;
    expect(r.project).toMatchObject({ type: "hourly", currency: "USD", hourly_rate_minor: RATE, invoice_mode: "manual" });
    ok(await api("put", `/projects/${ids.project}/members`, owner).send({ memberIds: [emp.id] }));
    const mine = ok(await api("get", "/projects?mine=1", emp)) as any[];
    expect(mine.map((p) => p.id)).toContain(ids.project);
  });

  it("3. the employee logs two full days (the 8h 30m minimum) and submits them; only their team lead can approve", async () => {
    for (const [date, entries] of [[d1, [{ m: 270, t: "Login screen" }, { m: 240, t: "API for login" }]], [d2, [{ m: 330, t: "Checkout" }, { m: 180, t: "misc" }]]] as const) {
      ok(await api("put", "/sheets/day", emp).send({ date, entries: entries.map((e) => ({ projectId: ids.project, minutes: e.m, description: e.t, source: "eszy" })) }));
      ok(await api("post", "/sheets/day/submit", emp).send({ date }));
    }
    const waiting = ok(await api("get", "/approvals/sheets", tl)) as any[];
    expect(waiting.filter((s) => s.user_id === emp.id)).toHaveLength(2);
    const s1 = waiting.find((s) => s.date === d1);
    expect((await api("post", `/approvals/sheets/${s1.id}/approve`, bm)).status).toBe(403);
    ok(await api("post", `/approvals/sheets/${s1.id}/approve`, tl));
  });

  it("4. the lead rejects one vague entry; the employee fixes it and only that entry is checked again", async () => {
    const s2 = (ok(await api("get", "/approvals/sheets", tl)) as any[]).find((s) => s.user_id === emp.id && s.date === d2);
    const good = s2.entries.find((e: any) => e.description === "Checkout").id, vague = s2.entries.find((e: any) => e.description === "misc").id;
    ok(await api("post", "/approvals/entries/review", tl).send({ ids: [good], action: "approve" }));
    expect(ok(await api("post", "/approvals/entries/review", tl).send({ ids: [vague], action: "reject", note: "Say what you did" })).days[0].result).toBe("rejected");
    ok(await api("put", "/sheets/day", emp).send({ date: d2, entries: [{ projectId: ids.project, minutes: 330, description: "Checkout", source: "eszy" }, { projectId: ids.project, minutes: 180, description: "Fixed cart totals bug", source: "eszy" }] }));
    ok(await api("post", "/sheets/day/submit", emp).send({ date: d2 }));
    const again = (ok(await api("get", "/approvals/sheets", tl)) as any[]).find((s) => s.user_id === emp.id && s.date === d2);
    expect(again.entries.filter((e: any) => e.review !== "approved").map((e: any) => e.description)).toEqual(["Fixed cart totals bug"]);
    const fixed = again.entries.find((e: any) => e.description === "Fixed cart totals bug").id;
    expect(ok(await api("post", "/approvals/entries/review", tl).send({ ids: [fixed], action: "approve" })).days[0].result).toBe("approved");
  });

  it("5. the billing manager invoices the 17 approved hours at $25 and nothing twice", async () => {
    expect((await api("post", `/projects/${ids.project}/run-billing`, emp)).status).toBe(403);
    const inv = ok(await api("post", `/projects/${ids.project}/run-billing`, bm)).invoices as any[];
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ currency: "USD", subtotal_minor: 17 * RATE, client_id: ids.client });
    ids.invoice = inv[0].id;
    const detail = ok(await api("get", `/invoices/${ids.invoice}`, bm));
    expect(detail.lines.reduce((a: number, l: any) => a + l.minutes, 0)).toBe(1020);
    expect(ok(await api("post", `/projects/${ids.project}/run-billing`, bm)).invoices).toHaveLength(0);
  });

  it("6. records the payment and the invoice is paid", async () => {
    const total = ok(await api("get", `/invoices/${ids.invoice}`, bm)).total_minor;
    expect(ok(await api("post", `/invoices/${ids.invoice}/payments`, bm).send({ amountMinor: total, receivedOn: today, reference: "Wire" })).status).toBe("paid");
  });

  it("7. every report agrees: hours, invoice state, revenue, average rate and nothing owed", async () => {
    const entries = ok(await api("get", `/reporting/entries?from=${d1}&to=${d2}&user=${emp.id}&size=50`, bm));
    expect(entries.rows).toHaveLength(4);
    expect(entries.rows.every((r: any) => r.invoice_state === "invoiced")).toBe(true);
    expect(entries.rows.reduce((a: number, r: any) => a + r.minutes, 0)).toBe(1020);

    const project = (ok(await api("get", "/projects", owner)) as any[]).find((p) => p.id === ids.project);
    expect(project).toMatchObject({ logged_minutes: 1020, approved_minutes: 1020, revenue_minor: 17 * RATE, avg_rate_minor: RATE });

    const client = (ok(await api("get", "/clients", owner)) as any[]).find((c) => c.id === ids.client);
    expect(client).toMatchObject({ logged_minutes: 1020, revenue_minor: 17 * RATE, outstanding_minor: 0 });

    const person = ok(await api("get", `/reporting/person/${emp.id}?from=${d1}&to=${d2}`, owner));
    expect(person.entries.reduce((a: number, r: any) => a + r.minutes, 0)).toBe(1020);
    expect(person.entries.every((r: any) => r.status === "approved" && r.review === "approved")).toBe(true);

    const rate = (ok(await api("get", "/rates/projects", owner)) as any[]).find((x) => x.project_id === ids.project);
    expect(rate).toMatchObject({ minutes: 1020, revenue_minor: 17 * RATE, rate_minor: RATE });

    // Money stays with money roles.
    expect((await api("get", "/rates/projects", tl)).status).toBe(403);
  });
});
