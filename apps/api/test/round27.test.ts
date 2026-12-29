import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 27: an invoice's due days can't be negative (a negative value put the due date in the past). */
const app = createApp();
const T = "round27";
type Who = { token: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, projectId = "";

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 27", slug: T, name: "Ola", email: "ola@r27.test", password: "password123", seats: 20 }));
  const l = ok(await api("post", "/auth/login").send({ email: "ola@r27.test", password: "password123" }));
  owner = { token: l.accessToken };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 20 }));
  const clientId = ok(await api("post", "/clients", owner).send({ name: "Dueco", country: "US", email: "ap@dueco.test" })).id;
  projectId = ok(await api("post", "/projects/setup", owner).send({
    kind: "client", channel: "direct", clientId, name: "Due project", startDate: today,
    billing: "hourly", currency: "USD", hourlyRateMinor: 40_00, cycle: "week", invoiceMode: "manual", capMode: "soft", authEnabled: false,
  })).project.id;
});

describe("invoice due days", () => {
  const make = (dueDays: number) => api("post", "/invoices", owner).send({
    projectId, issueDate: today, dueDays, lines: [{ description: "Work", minutes: 60, amountMinor: 100_00 }],
  });

  it("rejects a negative due-days value", async () => {
    expect((await make(-5000)).status).toBe(400);
  });

  it("accepts a valid due-days value", async () => {
    expect((await make(7)).status).toBe(200);
  });
});
