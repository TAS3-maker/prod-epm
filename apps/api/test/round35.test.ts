import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 35: Astra starter prompts are role-aware.
 * - With no admin-configured prompts, /assistant/info returns built-in defaults tailored to what the person can do.
 * - Once an admin sets prompts targeted to roles, each person sees only the ones for their role (or the ones for everyone).
 */
const app = createApp();
const T = "round35";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
let owner: Who, hrRole = "", salesRole = "";

const mkRole = async (name: string, permissions: string[]) =>
  ok(await api("post", "/roles", owner).send({ name, permissions })).id as string;
const mkUser = async (name: string, email: string, roleIds: string[]): Promise<Who> => {
  ok(await api("post", "/users", owner).send({ name, email, password: "password123", roleIds }));
  const l = ok(await api("post", "/auth/login").send({ email, password: "password123" }));
  return { token: l.accessToken, id: l.user.id };
};

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 35", slug: T, name: "Mo", email: "mo@r35.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r35.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));
  hrRole = await mkRole("HR", ["users.view", "users.manage", "leave.request", "time.own"]);
  salesRole = await mkRole("Sales", ["leads.view_all", "leads.create", "leads.manage", "leave.request", "time.own"]);
});

describe("role-aware starter prompts", () => {
  it("no configured prompts: an HR person gets the 'add a new employee' default", async () => {
    const hr = await mkUser("Hira HR", "hr@r35.test", [hrRole]);
    const info = ok(await api("get", "/assistant/info", hr));
    expect(Array.isArray(info.prompts)).toBe(true);
    expect(info.prompts.some((t: string) => /add a new employee/i.test(t))).toBe(true);
    // HR has no leads access → no lead prompt.
    expect(info.prompts.some((t: string) => /lead/i.test(t))).toBe(false);
  });

  it("no configured prompts: a sales person gets lead prompts, not the employee one", async () => {
    const sales = await mkUser("Sam Sales", "sales@r35.test", [salesRole]);
    const info = ok(await api("get", "/assistant/info", sales));
    expect(info.prompts.some((t: string) => /lead/i.test(t))).toBe(true);
    expect(info.prompts.some((t: string) => /add a new employee/i.test(t))).toBe(false);
  });

  it("configured prompts: each person sees only those for their role, plus everyone's", async () => {
    // Need the role keys to target. GET /roles gives them.
    const roles = ok(await api("get", "/roles", owner)) as any[];
    const hrKey = roles.find((r) => r.id === hrRole).key;
    const salesKey = roles.find((r) => r.id === salesRole).key;
    ok(await api("put", "/settings", owner).send({ assistant: { prompts: [
      { text: "Everyone: where are my payslips?", roles: [] },
      { text: "HR only: how do I onboard someone?", roles: [hrKey] },
      { text: "Sales only: which leads are hot?", roles: [salesKey] },
    ] } }));

    const hr = await mkUser("Hira2 HR", "hr2@r35.test", [hrRole]);
    const hrInfo = ok(await api("get", "/assistant/info", hr));
    expect(hrInfo.prompts).toContain("Everyone: where are my payslips?");
    expect(hrInfo.prompts).toContain("HR only: how do I onboard someone?");
    expect(hrInfo.prompts).not.toContain("Sales only: which leads are hot?");

    const sales = await mkUser("Sam2 Sales", "sales2@r35.test", [salesRole]);
    const salesInfo = ok(await api("get", "/assistant/info", sales));
    expect(salesInfo.prompts).toContain("Everyone: where are my payslips?");
    expect(salesInfo.prompts).toContain("Sales only: which leads are hot?");
    expect(salesInfo.prompts).not.toContain("HR only: how do I onboard someone?");
  });

  it("the owner sees admin-targeted prompts too", async () => {
    const roles = ok(await api("get", "/roles", owner)) as any[];
    const adminKey = roles.find((r) => r.key === "admin")?.key ?? "admin";
    ok(await api("put", "/settings", owner).send({ assistant: { prompts: [
      { text: "Admin: how do I add an API key?", roles: [adminKey] },
    ] } }));
    const info = ok(await api("get", "/assistant/info", owner));
    expect(info.prompts).toContain("Admin: how do I add an API key?");
  });
});
