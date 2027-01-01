import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 40: minimum-notice rule for planned leave — full/multi-day leave must be requested N days ahead; half-day/short are exempt. */
const app = createApp();
const T = "round40";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
// n days out, bumped forward off weekends so there is always a working day to book.
const d = (n: number) => { const t = new Date(); t.setUTCDate(t.getUTCDate() + n); const g = t.getUTCDay(); if (g === 6) t.setUTCDate(t.getUTCDate() + 2); else if (g === 0) t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };
let owner: Who, typeId = "";

const setNotice = async (days: number) => {
  const s = ok(await api("get", "/settings", owner));
  await api("put", "/settings", owner).send({ policies: { ...s.policies, leaveMinNoticeDays: days } }).expect(200);
};

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 40", slug: T, name: "Mo", email: "mo@r40.test", password: "password123", seats: 5 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r40.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 5 }));
  typeId = ok(await api("post", "/leave/types", owner).send({ name: "Casual r40", yearlyDays: 30, paid: true, active: true, allowedInProbation: true, allowedInNotice: true })).id;
});

describe("minimum notice for planned leave", () => {
  it("rejects a full-day leave starting sooner than the notice window", async () => {
    await setNotice(5);
    const r = await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: d(1), endDate: d(1), reason: "soon", part: "full" });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/in advance/i);
  });

  it("accepts a full-day leave that gives enough notice", async () => {
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: d(30), endDate: d(30), reason: "planned", part: "full" }));
    expect(r.id).toBeTruthy();
  });

  it("exempts half-day leave from the notice rule", async () => {
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: d(3), endDate: d(3), reason: "half", part: "first_half" }));
    expect(r.id).toBeTruthy();
  });

  it("no limit when the notice window is 0", async () => {
    await setNotice(0);
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: d(8), endDate: d(8), reason: "no limit", part: "full" }));
    expect(r.id).toBeTruthy();
  });
});
