import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { todayIn, addDays } from "../src/lib/dates";
import { frequencyLabel, frequencySpan, nextRun, prevRun, toFrequency, upcomingRuns, validateClient, validateLead, validateProjectSetup } from "@eszy/shared";

/** Round 16: billing cycles at any interval, and the same field checks in the forms and on the server. */
const app = createApp();
const today = todayIn("Asia/Kolkata");
const T = "round16";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
let owner: Who;
let clientId = "";

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Sixteen", slug: T, name: "Ola", email: "ola@r16.test", password: "password123", seats: 10 });
  const r = await api("post", "/auth/login").send({ email: "ola@r16.test", password: "password123" });
  owner = { token: r.body.accessToken, id: r.body.user.id };
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  const tid = tenants.body.find((t: any) => t.slug === T).id;
  await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  const c = await api("post", "/clients", owner).send({ name: "Cycle Co", country: "US", email: "ap@cycle.test" });
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  clientId = c.body.id;
});

describe("billing cycles at any interval", () => {
  it("reads presets and custom intervals, and keeps the old names for the presets", () => {
    expect(frequencySpan("two_weeks")).toEqual({ unit: "week", n: 2 });
    expect(frequencySpan("10_day")).toEqual({ unit: "day", n: 10 });
    expect(frequencySpan("0_week")).toBeNull();
    expect(frequencySpan("60_week")).toBeNull();
    expect(toFrequency("month", 3)).toBe("quarter");
    expect(toFrequency("week", 3)).toBe("3_week");
    expect(frequencyLabel("10_day")).toBe("Every 10 days");
    expect(frequencyLabel("year")).toBe("Every year");
  });

  it("steps through runs every n days, weeks or months", () => {
    expect(upcomingRuns({ frequency: "10_day", startsOn: "2026-12-01" }, 3)).toEqual(["2026-12-01", "2026-12-11", "2026-12-21"]);
    const w = { frequency: "3_week" as const, weekday: 1, startsOn: "2026-12-01" };
    expect(upcomingRuns(w, 2)).toEqual(["2026-12-07", "2026-12-28"]);
    expect(prevRun(w, "2026-12-28")).toBe("2026-12-07");
    const m = { frequency: "2_month" as const, monthDay: 0, startsOn: "2026-12-01" };
    expect(upcomingRuns(m, 3)).toEqual(["2026-12-31", "2027-02-28", "2027-04-30"]);
    expect(nextRun({ frequency: "5_day", startsOn: "2026-12-01" }, "2026-12-30")).toBe("2027-01-04");
  });

  it("sets up an hourly project invoiced every 10 days from the start date", async () => {
    const start = addDays(today, 2);
    const r = await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId, name: "Ten-day billing", startDate: start, billing: "hourly", currency: "USD", hourlyRateMinor: 50_00, cycle: "10_day", invoiceMode: "auto", authEnabled: false });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = r.body.project;
    expect(p).toMatchObject({ invoice_frequency: "10_day", invoice_weekday: null, invoice_month_day: null, invoicing: "recurring", billing_period: null });
    expect(String(p.next_billing_date ?? p.invoice_starts_on).slice(0, 10)).toBe(start);
  });

  it("sets up a retainer billed every 2 weeks", async () => {
    const r = await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId, name: "Fortnight retainer", startDate: today, billing: "retainer", currency: "USD", feeMinor: 900_00, retainerKind: "flat", retainerPeriod: "two_weeks", invoiceMode: "manual", authEnabled: false });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.project).toMatchObject({ type: "retainer", invoice_frequency: "two_weeks" });
  });

  it("refuses an interval that can't be read", async () => {
    const r = await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId, name: "Bad cycle", startDate: today, billing: "hourly", hourlyRateMinor: 10_00, cycle: "400_day", authEnabled: false });
    expect(r.status).toBe(400);
    expect(r.body.error.fields.cycle).toBeTruthy();
  });

  it("changes an existing project's schedule to every 3 weeks", async () => {
    const r = await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId, name: "Schedule change", startDate: today, billing: "hourly", currency: "USD", hourlyRateMinor: 30_00, cycle: "week", invoiceMode: "auto", authEnabled: false });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const u = await api("put", `/projects/${r.body.project.id}`, owner).send({ invoiceFrequency: "3_week", invoiceWeekday: 1, invoiceStartsOn: today });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    const p = (await api("get", `/projects/${r.body.project.id}`, owner)).body;
    expect(p.invoice_frequency).toBe("3_week");
  });
});

describe("field checks on leads, clients and projects", () => {
  it("lists every problem with a lead at once", () => {
    const e = validateLead({ email: "bob@", phone: "12", website: "not a site" }, { isNew: true });
    expect(Object.keys(e).sort()).toEqual(["contactName", "email", "phone", "sourceId", "website"]);
    expect(validateLead({ contactName: "Bob", email: "bob@acme.test", sourceId: "x" }, { isNew: true })).toEqual({});
  });

  it("needs a valid GSTIN for an Indian client unless they're not registered", () => {
    expect(validateClient({ name: "A", country: "IN", taxId: "12345" }).taxId).toMatch(/GSTIN/);
    expect(validateClient({ name: "A", country: "IN", taxId: "12345", taxNotRegistered: true }).taxId).toBeUndefined();
    expect(validateClient({ name: "A", country: "IN", taxId: "27AAECM1234F1Z5" })).toEqual({});
  });

  it("checks a project's name, client, rate and authorization", () => {
    const e = validateProjectSetup({ kind: "client", name: "", startDate: today, billing: "hourly", currency: "USD", dueDays: 7, hourlyRateMinor: 0, cycle: "week", timeTracking: true, authEnabled: true, authScope: "per_employee", authPeriod: "week", authMinutes: 200 * 60 });
    expect(Object.keys(e).sort()).toEqual(["authMinutes", "channel", "clientId", "hourlyRateMinor", "name"]);
  });

  it("answers bad input with a message on each field", async () => {
    const lead = await api("post", "/leads", owner).send({ contactName: "Bob", email: "bob@", source: "Website" });
    expect(lead.status).toBe(400);
    expect(lead.body.error.fields.email[0]).toMatch(/valid email/);
    const client = await api("post", "/clients", owner).send({ name: "Bad Tax", country: "IN", taxId: "12345" });
    expect(client.status).toBe(400);
    expect(client.body.error.fields.taxId[0]).toMatch(/GSTIN/);
    const edit = await api("put", `/clients/${clientId}`, owner).send({ email: "nope" });
    expect(edit.status).toBe(400);
    expect((await api("put", `/clients/${clientId}`, owner).send({ contactName: "Ann" })).status).toBe(200);
    const project = await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId, name: "", startDate: today, billing: "hourly", hourlyRateMinor: 10_00, authEnabled: false });
    expect(project.status).toBe(400);
    expect(project.body.error.fields.name[0]).toMatch(/project name/);
  });

  it("needs a callback time when the outcome is call back later", async () => {
    const l = await api("post", "/leads", owner).send({ contactName: "Cara", email: "cara@x.test", source: "Website" });
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    const c = await api("post", `/leads/${l.body.id}/calls`, owner).send({ outcome: "follow_up", notes: "" });
    expect(c.status).toBe(400);
    expect(c.body.error.fields.nextFollowUpAt).toBeTruthy();
  });
});

describe("source accounts and communication types on a new project", () => {
  it("saves the account on the source with its platform ID, and the communication types", async () => {
    const src = await api("post", "/lists/project-sources", owner).send({ name: "Etsy" });
    expect(src.status, JSON.stringify(src.body)).toBe(200);
    const acc = await api("post", "/lists/project-accounts", owner).send({ name: "creative studio 99", accountRef: "1046", sourceId: src.body.id });
    expect(acc.status, JSON.stringify(acc.body)).toBe(200);
    expect(acc.body.account_ref).toBe("1046");
    const wa = await api("post", "/lists/communication-types", owner).send({ name: "Whatsapp" });
    const r = await api("post", "/projects/setup", owner).send({ kind: "client", channel: "direct", clientId, name: "Etsy shop work", startDate: today, sourceId: src.body.id, accountId: acc.body.id, communicationTypeIds: [wa.body.id], billing: "hourly", currency: "USD", hourlyRateMinor: 25_00, authEnabled: false });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.project).toMatchObject({ source_id: src.body.id, account_id: acc.body.id, communication_type_ids: [wa.body.id] });
    const p = (await api("get", `/projects/${r.body.project.id}`, owner)).body;
    expect(p.account_name).toBe("ID: 1046 (creative studio 99)");
  });
});

describe("editing a project with the set-up form", () => {
  it("changes name, rate, cycle and authorization on an hourly project", async () => {
    const base = { kind: "client", channel: "direct", clientId, startDate: today, billing: "hourly", currency: "USD", hourlyRateMinor: 30_00, cycle: "week", invoiceMode: "auto", authEnabled: false };
    const r = await api("post", "/projects/setup", owner).send({ ...base, name: "Before edit" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const u = await api("put", `/projects/${r.body.project.id}/setup`, owner).send({ ...base, name: "After edit", hourlyRateMinor: 45_00, cycle: "2_week", authEnabled: true, authMinutes: 20 * 60, authScope: "per_employee" });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(u.body.project).toMatchObject({ name: "After edit", hourly_rate_minor: 45_00, invoice_frequency: "2_week", billing_cap_minutes: 1200, billing_period: "week", auth_scope: "per_employee" });
  });

  it("keeps invoiced milestones and the pricing once a fixed project has invoices", async () => {
    const base = { kind: "client", channel: "direct", clientId, startDate: today, billing: "fixed", currency: "USD", invoiceMode: "auto", authEnabled: false };
    const r = await api("post", "/projects/setup", owner).send({ ...base, name: "Fixed edit", milestones: [{ label: "Design", minutes: 600, amountMinor: 500_00 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = (await api("get", `/projects/${r.body.project.id}`, owner)).body;
    const design = p.billingLines.find((l: any) => l.label === "Design");
    expect(design.invoice_id).toBeTruthy();
    const add = await api("put", `/projects/${p.id}/setup`, owner).send({ ...base, name: "Fixed edit", milestones: [{ id: design.id, label: "Design", minutes: 600, amountMinor: 500_00 }, { label: "Build", minutes: 1200, amountMinor: 900_00 }] });
    expect(add.status, JSON.stringify(add.body)).toBe(200);
    expect(add.body.invoices).toHaveLength(1);
    expect(add.body.project.price_minor).toBe(1400_00);
    expect((await api("put", `/projects/${p.id}/setup`, owner).send({ ...base, name: "Fixed edit", milestones: [{ label: "Only new", minutes: 600, amountMinor: 100_00 }] })).status).toBe(400);
    expect((await api("put", `/projects/${p.id}/setup`, owner).send({ ...base, billing: "hourly", hourlyRateMinor: 10_00, cycle: "week", name: "Fixed edit" })).status).toBe(400);
  });
});

describe("internal work has no billing channel", () => {
  it("creates an internal project when channel is sent empty, and stores it as a direct, in-house project", async () => {
    const r = await api("post", "/projects/setup", owner).send({
      kind: "internal", channel: "", name: "Testing project", description: "random text for testing",
      startDate: today, internalTag: "In-House", budgetMinutes: 5 * 60, timeTracking: true, authEnabled: false,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.project.is_internal).toBe(true);
    expect(r.body.project.billing_channel).toBe("direct");
  });

  it("still rejects a client project that has no billing channel", async () => {
    const r = await api("post", "/projects/setup", owner).send({
      kind: "client", channel: "", clientId, name: "No channel", startDate: today,
      billing: "hourly", currency: "USD", hourlyRateMinor: 20_00, cycle: "week", invoiceMode: "auto", authEnabled: false,
    });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("channel");
  });

  it("the form check also flags a client project with no channel", () => {
    const e = validateProjectSetup({ kind: "client", clientId, name: "X", startDate: today, billing: "hourly", currency: "USD", dueDays: 7, hourlyRateMinor: 20_00, cycle: "week", timeTracking: true, authEnabled: false, authScope: "shared", authPeriod: "week" });
    expect(e.channel).toBeTruthy();
  });
});
