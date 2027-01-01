import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 41: half-day / short leave can carry a clock start time, returned with the request so the UI can show a from–to window. */
const app = createApp();
const T = "round41";
type Who = { token: string; id: string };
const api = (m: "get" | "post", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const d = (n: number) => { const t = new Date(); t.setUTCDate(t.getUTCDate() + n); const g = t.getUTCDay(); if (g === 6) t.setUTCDate(t.getUTCDate() + 2); else if (g === 0) t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };
let owner: Who, typeId = "";

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 41", slug: T, name: "Mo", email: "mo@r41.test", password: "password123", seats: 5 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r41.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 5 }));
  typeId = ok(await api("post", "/leave/types", owner).send({ name: "Casual r41", yearlyDays: 30, paid: true, active: true, allowedInProbation: true, allowedInNotice: true })).id;
});

describe("leave start time", () => {
  it("stores and returns a start time for a short leave", async () => {
    const day = d(20);
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: day, endDate: day, part: "short", shortMinutes: 120, startTime: "14:00", reason: "dentist" }));
    expect(r.start_time).toMatch(/^14:00/);
    const mine = (ok(await api("get", "/leave/requests?scope=mine", owner)) as any[]).find((x) => x.id === r.id);
    expect(mine.start_time).toMatch(/^14:00/);
    expect(Number(mine.short_minutes)).toBe(120);
  });

  it("stores a start time for a half-day leave", async () => {
    const day = d(27);
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: day, endDate: day, part: "first_half", startTime: "09:30", reason: "appointment" }));
    expect(r.start_time).toMatch(/^09:30/);
  });

  it("ignores a start time on a full-day leave", async () => {
    const day = d(34);
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: day, endDate: day, part: "full", startTime: "10:00", reason: "full day" }));
    expect(r.start_time).toBeNull();
  });
});
