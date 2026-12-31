import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 39: reporting entry filters accept several comma-separated values (multi-select), matched with ANY(...).
 * Smoke-tests that the array casts (uuid[] / text[]) don't error and that filtering narrows correctly.
 */
const app = createApp();
const T = "round39";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
let owner: Who;

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 39", slug: T, name: "Mo", email: "mo@r39.test", password: "password123", seats: 5 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r39.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 5 }));
});

const range = "from=2027-01-01&to=2027-01-31&who=everyone";

describe("multi-value reporting filters", () => {
  it("accepts comma-separated status values (text[]) without error", async () => {
    const r = ok(await api("get", `/reporting/entries?${range}&status=approved,submitted,draft`, owner));
    expect(Array.isArray(r.rows)).toBe(true);
    expect(typeof r.total).toBe("number");
  });

  it("accepts comma-separated category and invoice-state values", async () => {
    const r = ok(await api("get", `/reporting/entries?${range}&category=billable,inhouse,no_work&invoiceState=invoiced,not_invoiced,refunded`, owner));
    expect(Array.isArray(r.rows)).toBe(true);
  });

  it("accepts comma-separated uuid lists for project and client (uuid[])", async () => {
    const a = "11111111-1111-1111-1111-111111111111", b = "22222222-2222-2222-2222-222222222222";
    const r = ok(await api("get", `/reporting/entries?${range}&projectId=${a},${b}&clientId=${a},${b}`, owner));
    expect(Array.isArray(r.rows)).toBe(true);
    // Two made-up project ids match nothing.
    expect(r.rows.length).toBe(0);
  });

  it("still works with a single value (back-compat)", async () => {
    const r = ok(await api("get", `/reporting/entries?${range}&status=approved`, owner));
    expect(Array.isArray(r.rows)).toBe(true);
  });

  it("accepts comma-separated team / department / reporting-manager lists (uuid[] via ANY + reports_under)", async () => {
    const a = "11111111-1111-1111-1111-111111111111", b = "22222222-2222-2222-2222-222222222222";
    const r = ok(await api("get", `/reporting/entries?${range}&teamId=${a},${b}&departmentId=${a},${b}&managerId=${a},${b}`, owner));
    expect(Array.isArray(r.rows)).toBe(true);
    // Made-up team/dept/manager ids match nobody.
    expect(r.rows.length).toBe(0);
  });

  it("multi team/manager works through the stats engine (utilization) without error", async () => {
    const a = "11111111-1111-1111-1111-111111111111", b = "22222222-2222-2222-2222-222222222222";
    const r = ok(await api("get", `/reporting/utilization?${range}&teamId=${a},${b}&managerId=${a},${b}`, owner));
    expect(r).toBeTruthy();
  });

  it("tracking filter: picking both offline and tracked is the same as no filter", async () => {
    const both = ok(await api("get", `/reporting/entries?${range}&offline=1,0`, owner));
    const none = ok(await api("get", `/reporting/entries?${range}`, owner));
    expect(both.total).toBe(none.total);
  });
});
