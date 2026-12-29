import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 30: "Collected this month" is net of refunds. A payment that is later refunded must not keep
 * inflating collected — the refund is subtracted.
 */
const app = createApp();
const T = "round30";
type Who = { token: string };
const api = (m: "get" | "post", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, invoiceId = "", paid = 0;

const collected = async () => Number(ok(await api("get", "/dashboard", owner)).money.collected_month);

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 30", slug: T, name: "Cara", email: "cara@r30.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "cara@r30.test", password: "password123" }));
  owner = { token: l.accessToken };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));
  const clientId = ok(await api("post", "/clients", owner).send({ name: "Payco", country: "US", email: "ap@payco.test" })).id;
  const projectId = ok(await api("post", "/projects/setup", owner).send({
    kind: "client", channel: "direct", clientId, name: "Paid project", startDate: today,
    billing: "hourly", currency: "USD", hourlyRateMinor: 40_00, cycle: "week", invoiceMode: "manual", capMode: "soft", authEnabled: false,
  })).project.id;
  // Manual invoice, paid in full the moment it's raised (payment dated today).
  const inv = ok(await api("post", "/invoices", owner).send({
    projectId, issueDate: today, lines: [{ description: "One-off build", amountMinor: 50_000 }], initialPaymentMinor: 50_000,
  }));
  invoiceId = inv.id;
  paid = Number(inv.paid_minor);
});

describe("collected is net of refunds", () => {
  it("counts the payment this month", async () => {
    expect(paid).toBeGreaterThan(0);
    expect(await collected()).toBe(paid);
  });

  it("drops by the refunded amount once the invoice is refunded", async () => {
    ok(await api("post", `/invoices/${invoiceId}/refund`, owner).send({ refundedOn: today, reason: "customer cancelled" }));
    expect(await collected()).toBe(0);
  });
});
