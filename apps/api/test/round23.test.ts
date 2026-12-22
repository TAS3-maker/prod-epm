import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { todayIn, addDays } from "../src/lib/dates";

/**
 * Round 23: the account manager can be set per project instead of per client. The level is a permission on the Account
 * Manager role ("clients.am_per_project"). Off = client level (the default). On = project level: the project form carries
 * the account manager, the client form doesn't, and winning a lead no longer puts the manager on the client.
 */
const app = createApp();
const today = todayIn("Asia/Kolkata");
const T = "round23";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put" | "delete", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };

let owner: Who, am: Who;
let clientId = "", amRoleId = "";

async function invite(name: string, email: string, roleKeys: string[], extra: Record<string, unknown> = {}): Promise<Who> {
  const roles = ok(await api("get", "/roles", owner)) as any[];
  const r = ok(await api("post", "/users", owner).send({ name, email, roleIds: roleKeys.map((k) => roles.find((x) => x.key === k).id), joinedOn: addDays(today, -60), ...extra }));
  const token = new URL(r.inviteUrl).searchParams.get("token");
  const a = ok(await api("post", "/auth/accept-invite").send({ token, password: "password123" }));
  return { token: a.accessToken, id: a.user.id };
}

const makeProject = (accountManagerId: string | null) => api("post", "/projects/setup", owner).send({
  kind: "client", channel: "direct", clientId, name: `P ${Math.random().toString(36).slice(2, 7)}`, startDate: today,
  billing: "hourly", currency: "USD", hourlyRateMinor: 30_00, cycle: "week", invoiceMode: "auto", authEnabled: false, accountManagerId,
});

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 23", slug: T, name: "Oli", email: "oli@r23.test", password: "password123", country: "IN", currency: "USD" }));
  const l = ok(await api("post", "/auth/login").send({ email: "oli@r23.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 50 }));
  am = await invite("Ava Manager", "ava@r23.test", ["account_manager"], { reportingManagerId: owner.id });
  clientId = ok(await api("post", "/clients", owner).send({ name: "Acme", country: "US", email: "ap@acme.test" })).id;
  amRoleId = (ok(await api("get", "/roles", owner)) as any[]).find((r) => r.key === "account_manager").id;
});

describe("account manager level", () => {
  it("defaults to client level: /me says so, and a project ignores an account manager", async () => {
    expect(ok(await api("get", "/me", owner)).amPerProject).toBe(false);
    const p = ok(await makeProject(am.id));
    const detail = ok(await api("get", `/projects/${p.project.id}`, owner));
    expect(detail.account_manager_id ?? null).toBe(null);
  });

  it("switches to project level when the Account Manager role gets the permission", async () => {
    const role = (ok(await api("get", "/roles", owner)) as any[]).find((r) => r.id === amRoleId);
    ok(await api("put", `/roles/${amRoleId}`, owner).send({ permissions: [...role.permissions, "clients.am_per_project"] }));
    expect(ok(await api("get", "/me", owner)).amPerProject).toBe(true);
  });

  it("at project level the project stores its account manager, who then gets access to it", async () => {
    const p = ok(await makeProject(am.id));
    const detail = ok(await api("get", `/projects/${p.project.id}`, owner));
    expect(detail.account_manager_id).toBe(am.id);
    expect(detail.account_manager_name).toBe("Ava Manager");
    // The account manager is limited to their own accounts and can now see this project.
    const mine = ok(await api("get", "/projects", am)) as any[];
    expect(mine.some((x) => x.id === p.project.id)).toBe(true);
  });

  it("at project level the client form no longer owns the account manager", async () => {
    // A client created now carries no account manager; it belongs on the project instead.
    const c = ok(await api("post", "/clients", owner).send({ name: "Beta", country: "US", email: "ap@beta.test", accountManagerId: am.id }));
    const got = ok(await api("get", `/clients/${c.id}`, owner));
    expect(got.account_manager_id ?? null).toBe(null);
  });
});
