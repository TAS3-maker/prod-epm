import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 37: leave & WFH lists carry who decided them.
 * The list endpoints now return decided_by_name (and already had created_at + decided_at),
 * so the UI can show "Asked <when>" and "Approved/Rejected by <who>".
 */
const app = createApp();
const T = "round37";
type Who = { token: string; id: string; name: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
let owner: Who, emp: Who, casualId = "";

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 37", slug: T, name: "Olivia Owner", email: "mo@r37.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r37.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id, name: "Olivia Owner" };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));

  const empRole = ok(await api("post", "/roles", owner).send({ name: "Emp", permissions: ["dashboard.view", "time.own", "leave.request"] })).id;
  ok(await api("post", "/users", owner).send({ name: "Ema Emp", email: "ema@r37.test", password: "password123", roleIds: [empRole] }));
  const el = ok(await api("post", "/auth/login").send({ email: "ema@r37.test", password: "password123" }));
  emp = { token: el.accessToken, id: el.user.id, name: "Ema Emp" };
  casualId = (ok(await api("get", "/leave/types", owner)) as any[]).find((t) => /casual/i.test(t.name))?.id ?? (ok(await api("get", "/leave/types", owner)) as any[])[0].id;
});

describe("leave & WFH carry who decided", () => {
  it("leave: shows asked time, and approver name once approved", async () => {
    const r = ok(await api("post", "/leave/requests", emp).send({ leaveTypeId: casualId, startDate: "2027-03-02", endDate: "2027-03-02", reason: "Personal" }));
    // Before a decision: no decider.
    let mine = (ok(await api("get", "/leave/requests?scope=mine", emp)) as any[]).find((x) => x.id === r.id);
    expect(mine.created_at).toBeTruthy();
    expect(mine.decided_by_name == null).toBe(true);
    // Owner approves.
    ok(await api("post", `/leave/requests/${r.id}/approve`, owner));
    mine = (ok(await api("get", "/leave/requests?scope=mine", emp)) as any[]).find((x) => x.id === r.id);
    expect(mine.status).toBe("approved");
    expect(mine.decided_by_name).toBe("Olivia Owner");
    expect(mine.decided_at).toBeTruthy();
  });

  it("WFH: shows rejecter name once rejected", async () => {
    const r = ok(await api("post", "/wfh", emp).send({ date: "2027-03-05", kind: "full", reason: "Home" }));
    ok(await api("post", `/wfh/${r.id}/reject`, owner));
    const mine = (ok(await api("get", "/wfh?scope=mine", emp)) as any[]).find((x) => x.id === r.id);
    expect(mine.status).toBe("rejected");
    expect(mine.decided_by_name).toBe("Olivia Owner");
    expect(mine.created_at).toBeTruthy();
    expect(mine.decided_at).toBeTruthy();
  });
});
