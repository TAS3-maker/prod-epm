import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 31: HR no longer carries reports.view (so Team/Sheet reporting is hidden), but keeps leave.manage,
 * which still gives it Leave reporting.
 */
const app = createApp();
const T = "round31";
type Who = { token: string };
const api = (m: "get" | "post", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, hr: Who;

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 31", slug: T, name: "Hank", email: "hank@r31.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "hank@r31.test", password: "password123" }));
  owner = { token: l.accessToken };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));
  const roles = ok(await api("get", "/roles", owner)) as any[];
  const hrRole = roles.find((r) => r.key === "hr");
  ok(await api("post", "/users", owner).send({ name: "Hetal HR", email: "hetal@r31.test", password: "password123", roleIds: [hrRole.id] }));
  const hl = ok(await api("post", "/auth/login").send({ email: "hetal@r31.test", password: "password123" }));
  hr = { token: hl.accessToken };
});

describe("HR reporting access", () => {
  it("the HR role has no reports.view but keeps leave.manage", async () => {
    const roles = ok(await api("get", "/roles", owner)) as any[];
    const hrRole = roles.find((r) => r.key === "hr");
    expect(hrRole.permissions).not.toContain("reports.view");
    expect(hrRole.permissions).toContain("leave.manage");
  });

  it("HR can still load Leave reporting", async () => {
    expect((await api("get", `/reporting/leave?from=${today}&to=${today}`, hr)).status).toBe(200);
  });

  it("HR cannot do handovers (needs projects.assign)", async () => {
    expect((await api("get", "/handovers", hr)).status).toBe(403);
    expect((await api("get", "/handovers", owner)).status).toBe(200);
  });
});
