import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 25: a project cap can be soft or hard. Soft lets hours past the cap be logged (non-billable); hard blocks the
 * sheet once the cap is reached. Covered for hourly (overall cap), fixed (milestone total) and retainer (per period).
 */
const app = createApp();
const T = "round25";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, emp: Who, clientId = "";

async function member(projectId: string) { ok(await api("put", `/projects/${projectId}/members`, owner).send({ memberIds: [emp.id] })); }
// Fill the employee's day with one entry; returns the HTTP status so a block (409) can be asserted.
const fill = (projectId: string, minutes: number) =>
  api("put", "/sheets/day", emp).send({ date: today, entries: [{ projectId, minutes, description: "work", source: "eszy" }] });

const hourly = (capMode: "soft" | "hard", capMin: number) => api("post", "/projects/setup", owner).send({
  kind: "client", channel: "direct", clientId, name: `H ${capMode} ${Math.random().toString(36).slice(2, 6)}`, startDate: today,
  billing: "hourly", currency: "USD", hourlyRateMinor: 40_00, cycle: "week", invoiceMode: "manual",
  clientCapMinutes: capMin, capMode, timeTracking: true, authEnabled: false,
});

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 25", slug: T, name: "Ozzy", email: "ozzy@r25.test", password: "password123", seats: 20 }));
  const l = ok(await api("post", "/auth/login").send({ email: "ozzy@r25.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 20 }));
  const roles = ok(await api("get", "/roles", owner)) as any[];
  ok(await api("post", "/users", owner).send({ name: "Ellie", email: "ellie@r25.test", password: "password123", roleIds: [roles.find((x) => x.key === "employee").id] }));
  const el = ok(await api("post", "/auth/login").send({ email: "ellie@r25.test", password: "password123" }));
  emp = { token: el.accessToken, id: el.user.id };
  clientId = ok(await api("post", "/clients", owner).send({ name: "Capco", country: "US", email: "ap@capco.test" })).id;
});

describe("hourly overall cap", () => {
  it("soft cap: hours past the cap are allowed (they'll be non-billable)", async () => {
    const pid = ok(await hourly("soft", 300)).project.id; // 5h cap
    await member(pid);
    expect((await fill(pid, 510)).status).toBe(200); // 8h30m logged past a 5h soft cap
  });

  it("hard cap: logging past the cap is blocked, up to the cap is allowed", async () => {
    const pid = ok(await hourly("hard", 300)).project.id;
    await member(pid);
    const over = await fill(pid, 510);
    expect(over.status).toBe(409);
    expect(JSON.stringify(over.body)).toContain("cap");
    expect((await fill(pid, 300)).status).toBe(200); // exactly the cap is fine
  });
});

describe("fixed price cap", () => {
  const fixed = (capMode: "soft" | "hard") => api("post", "/projects/setup", owner).send({
    kind: "client", channel: "direct", clientId, name: `F ${capMode} ${Math.random().toString(36).slice(2, 6)}`, startDate: today,
    billing: "fixed", currency: "USD", invoiceMode: "manual", capMode, timeTracking: true, authEnabled: false,
    milestones: [{ label: "Build", minutes: 300, amountMinor: 1000_00 }],
  });

  it("hard (default) blocks past the milestone total", async () => {
    const pid = ok(await fixed("hard")).project.id;
    await member(pid);
    expect((await fill(pid, 510)).status).toBe(409);
  });

  it("soft lets hours past the total through", async () => {
    const pid = ok(await fixed("soft")).project.id;
    await member(pid);
    expect((await fill(pid, 510)).status).toBe(200);
  });
});

describe("retainer per-period cap", () => {
  const retainer = (capMode: "soft" | "hard") => api("post", "/projects/setup", owner).send({
    kind: "client", channel: "direct", clientId, name: `R ${capMode} ${Math.random().toString(36).slice(2, 6)}`, startDate: today,
    billing: "retainer", currency: "USD", invoiceMode: "manual", capMode, timeTracking: true, authEnabled: false,
    retainerKind: "hours", feeMinor: 500_00, retainerPeriod: "week", retainerMinutes: 300,
  });

  it("hard blocks past the hours the retainer covers this period", async () => {
    const pid = ok(await retainer("hard")).project.id;
    await member(pid);
    expect((await fill(pid, 510)).status).toBe(409);
  });

  it("soft lets extra hours through", async () => {
    const pid = ok(await retainer("soft")).project.id;
    await member(pid);
    expect((await fill(pid, 510)).status).toBe(200);
  });
});
