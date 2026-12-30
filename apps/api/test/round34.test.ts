import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 34: a person can't have leave and work-from-home on the same day — the second request is blocked. */
const app = createApp();
const T = "round34";
type Who = { token: string; id: string };
const api = (m: "get" | "post", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
// A safe working day: next Wednesday (inside the default Mon–Fri policy).
const wed = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7 || 7)); return d.toISOString().slice(0, 10); })();
let owner: Who, emp: Who, casualId = "";

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 34", slug: T, name: "Ola", email: "ola@r34.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "ola@r34.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const roles = ok(await api("get", "/roles", owner)) as any[];
  const empRole = roles.find((r) => r.key === "employee");
  ok(await api("post", "/users", owner).send({ name: "Eve Emp", email: "eve@r34.test", password: "password123", roleIds: [empRole.id] }));
  const el = ok(await api("post", "/auth/login").send({ email: "eve@r34.test", password: "password123" }));
  emp = { token: el.accessToken, id: el.user.id };
  casualId = (ok(await api("get", "/leave/types", emp)) as any[]).find((t) => /casual/i.test(t.name)).id;
});

describe("leave and WFH can't both be on one day", () => {
  it("blocks WFH when leave exists that day, and leave when WFH exists", async () => {
    const leave = ok(await api("post", "/leave/requests", emp).send({ leaveTypeId: casualId, startDate: wed, endDate: wed, reason: "Personal" }));
    // WFH on the same day is rejected.
    expect((await api("post", "/wfh", emp).send({ date: wed, kind: "full", reason: "Home" })).status).toBe(409);
    // Cancel the leave, then WFH is allowed.
    ok(await api("post", `/leave/requests/${leave.id}/cancel`, emp));
    const w = ok(await api("post", "/wfh", emp).send({ date: wed, kind: "full", reason: "Home" }));
    expect(w.id).toBeTruthy();
    // Now leave on the same day is rejected.
    expect((await api("post", "/leave/requests", emp).send({ leaveTypeId: casualId, startDate: wed, endDate: wed, reason: "Personal" })).status).toBe(409);
  });
});
