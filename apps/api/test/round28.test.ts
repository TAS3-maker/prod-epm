import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 28: a task can have several assignees, and an employee sees only the tasks assigned to them on a project,
 * while PMs/owners see all of them.
 */
const app = createApp();
const T = "round28";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, e1: Who, e2: Who, e3: Who, pid = "";
const tasksFor = async (who: Who) => (ok(await api("get", `/projects/${pid}`, who)).tasks as any[]);

async function emp(name: string, email: string): Promise<Who> {
  const roles = ok(await api("get", "/roles", owner)) as any[];
  ok(await api("post", "/users", owner).send({ name, email, password: "password123", roleIds: [roles.find((x) => x.key === "employee").id] }));
  const l = ok(await api("post", "/auth/login").send({ email, password: "password123" }));
  return { token: l.accessToken, id: l.user.id };
}

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 28", slug: T, name: "Otis", email: "otis@r28.test", password: "password123", seats: 20 }));
  const l = ok(await api("post", "/auth/login").send({ email: "otis@r28.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 20 }));
  e1 = await emp("Ed One", "e1@r28.test"); e2 = await emp("Eve Two", "e2@r28.test"); e3 = await emp("Al Three", "e3@r28.test");
  const clientId = ok(await api("post", "/clients", owner).send({ name: "Taskco", country: "US", email: "ap@taskco.test" })).id;
  pid = ok(await api("post", "/projects/setup", owner).send({
    kind: "client", channel: "direct", clientId, name: "Task project", startDate: today,
    billing: "hourly", currency: "USD", hourlyRateMinor: 40_00, cycle: "week", invoiceMode: "manual", capMode: "soft", authEnabled: false,
  })).project.id;
  ok(await api("put", `/projects/${pid}/members`, owner).send({ memberIds: [e1.id, e2.id, e3.id] }));
});

describe("task assignees and visibility", () => {
  let shared = "", justE2 = "";
  it("creates a task with two assignees", async () => {
    const t = ok(await api("post", `/projects/${pid}/tasks`, owner).send({ title: "Shared", assigneeIds: [e1.id, e2.id], estimatedMinutes: 60 }));
    shared = t.id;
    const list = await tasksFor(owner);
    expect((list.find((x) => x.id === shared).assignees as any[]).map((a) => a.id).sort()).toEqual([e1.id, e2.id].sort());
  });

  it("an employee sees only tasks assigned to them; the owner sees all", async () => {
    justE2 = ok(await api("post", `/projects/${pid}/tasks`, owner).send({ title: "Just Eve", assigneeIds: [e2.id], estimatedMinutes: 60 })).id;
    expect((await tasksFor(e1)).map((t) => t.id)).toEqual([shared]);
    expect((await tasksFor(e2)).map((t) => t.id).sort()).toEqual([shared, justE2].sort());
    expect((await tasksFor(e3)).length).toBe(0);
    expect((await tasksFor(owner)).map((t) => t.id).sort()).toEqual([shared, justE2].sort());
  });

  it("an assignee can edit their task; a non-assignee member cannot", async () => {
    expect((await api("put", `/tasks/${shared}`, e1).send({ status: "in_progress" })).status).toBe(200);
    expect((await api("put", `/tasks/${justE2}`, e1).send({ status: "done" })).status).toBe(403);
  });

  it("assignees can be changed", async () => {
    ok(await api("put", `/tasks/${shared}`, owner).send({ assigneeIds: [e3.id] }));
    expect((await tasksFor(e3)).map((t) => t.id)).toEqual([shared]);
    expect((await tasksFor(e1)).length).toBe(0);
  });
});
