import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 26: hourly auto-invoicing takes a first-invoice date, which sets the weekday (weekly) or day of month (monthly) each cycle closes on — like retainers do. */
const app = createApp();
const T = "round26";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, clientId = "";

const hourly = (cycle: string, firstInvoiceOn: string) => api("post", "/projects/setup", owner).send({
  kind: "client", channel: "direct", clientId, name: `H ${cycle} ${Math.random().toString(36).slice(2, 6)}`, startDate: today,
  billing: "hourly", currency: "USD", hourlyRateMinor: 40_00, cycle, invoiceMode: "auto", firstInvoiceOn, timeTracking: true, authEnabled: false,
});

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 26", slug: T, name: "Otto", email: "otto@r26.test", password: "password123", seats: 20 }));
  const l = ok(await api("post", "/auth/login").send({ email: "otto@r26.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 20 }));
  clientId = ok(await api("post", "/clients", owner).send({ name: "Dayco", country: "US", email: "ap@dayco.test" })).id;
});

describe("hourly cycle day", () => {
  it("monthly: the day of month comes from the first invoice date", async () => {
    const pid = ok(await hourly("month", "2027-01-15")).project.id;
    const d = ok(await api("get", `/projects/${pid}`, owner));
    expect(d.invoice_month_day).toBe(15);
    expect(d.invoice_weekday ?? null).toBe(null);
  });

  it("weekly: the weekday comes from the first invoice date", async () => {
    const pid = ok(await hourly("week", "2027-01-15")).project.id; // 2027-01-15 is a Friday
    const d = ok(await api("get", `/projects/${pid}`, owner));
    expect(d.invoice_weekday).toBe(5);
    expect(d.invoice_month_day ?? null).toBe(null);
  });
});
