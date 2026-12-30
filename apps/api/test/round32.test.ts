import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 32: per-role menu visibility. A role can hide sidebar items (by route); /me returns the user's hidden set.
 * An item is hidden for a user only when every one of their roles hides it.
 */
const app = createApp();
const T = "round32";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
let owner: Who, roleA = "", roleB = "";

const mkRole = async (name: string, hiddenNav: string[]) => {
  const r = ok(await api("post", "/roles", owner).send({ name, permissions: ["dashboard.view", "time.own", "leave.request"] }));
  ok(await api("put", `/roles/${r.id}`, owner).send({ name, permissions: ["dashboard.view", "time.own", "leave.request"], hiddenNav }));
  return r.id;
};
const mkUser = async (name: string, email: string, roleIds: string[]): Promise<Who> => {
  ok(await api("post", "/users", owner).send({ name, email, password: "password123", roleIds }));
  const l = ok(await api("post", "/auth/login").send({ email, password: "password123" }));
  return { token: l.accessToken, id: l.user.id };
};

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 32", slug: T, name: "Mo", email: "mo@r32.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r32.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));
  roleA = await mkRole("Hides calendar+notes", ["/calendar", "/notes"]);
  roleB = await mkRole("Hides notes only", ["/notes"]);
});

describe("per-role menu visibility", () => {
  it("saves hidden_nav on the role and returns it in the list", async () => {
    const roles = ok(await api("get", "/roles", owner)) as any[];
    expect(roles.find((r) => r.id === roleA).hidden_nav).toEqual(expect.arrayContaining(["/calendar", "/notes"]));
  });

  it("one role: /me hides exactly that role's items", async () => {
    const u = await mkUser("Single Role", "single@r32.test", [roleA]);
    const me = ok(await api("get", "/me", u));
    expect(me.menuHidden).toEqual(expect.arrayContaining(["/calendar", "/notes"]));
  });

  it("two roles: an item is hidden only if every role hides it", async () => {
    const u = await mkUser("Two Roles", "two@r32.test", [roleA, roleB]);
    const me = ok(await api("get", "/me", u));
    // Both roles hide /notes → hidden. Only roleA hides /calendar → still shown.
    expect(me.menuHidden).toContain("/notes");
    expect(me.menuHidden).not.toContain("/calendar");
  });

  it("the owner hides nothing", async () => {
    expect(ok(await api("get", "/me", owner)).menuHidden).toEqual([]);
  });
});

describe("role delete", () => {
  it("deletes a role that still has people, dropping it from them; Admin can't be deleted", async () => {
    const r = ok(await api("post", "/roles", owner).send({ name: "Temp role", permissions: ["dashboard.view"] }));
    const u = await mkUser("Temp holder", "temp@r32.test", [r.id]);
    const del = (id: string, who: Who) => request(app).delete(`/api/v1/roles/${id}`).set("X-Tenant", T).set("Authorization", `Bearer ${who.token}`);
    expect((await del(r.id, owner)).status).toBe(200);
    expect((ok(await api("get", "/roles", owner)) as any[]).some((x) => x.id === r.id)).toBe(false);
    // The person stays, just without that role.
    expect(ok(await api("get", "/me", u)).permissions).not.toContain("dashboard.view");
    const adminId = (ok(await api("get", "/roles", owner)) as any[]).find((x) => x.key === "admin").id;
    expect((await del(adminId, owner)).status).toBe(400);
  });
});
