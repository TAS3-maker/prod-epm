import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { todayIn, addDays } from "../src/lib/dates";

/**
 * Round 24: a salesperson can create clients and projects, and sees the projects that are theirs (as the salesperson on
 * them, or the creator) without seeing everyone else's.
 */
const app = createApp();
const today = todayIn("Asia/Kolkata");
const T = "round24";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };

let owner: Who, sales: Who;

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 24", slug: T, name: "Omar", email: "omar@r24.test", password: "password123", country: "IN", currency: "USD" }));
  const l = ok(await api("post", "/auth/login").send({ email: "omar@r24.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 50 }));
  const roles = ok(await api("get", "/roles", owner)) as any[];
  const r = ok(await api("post", "/users", owner).send({ name: "Sana Sales", email: "sana@r24.test", roleIds: [roles.find((x) => x.key === "sales").id], joinedOn: addDays(today, -60), reportingManagerId: owner.id }));
  const token = new URL(r.inviteUrl).searchParams.get("token");
  const a = ok(await api("post", "/auth/accept-invite").send({ token, password: "password123" }));
  sales = { token: a.accessToken, id: a.user.id };
});

const makeProject = (who: Who, clientId: string, salesUserId: string | null) => api("post", "/projects/setup", who).send({
  kind: "client", channel: "direct", clientId, name: `P ${Math.random().toString(36).slice(2, 7)}`, startDate: today,
  billing: "hourly", currency: "USD", hourlyRateMinor: 30_00, cycle: "week", invoiceMode: "auto", authEnabled: false, salesUserId,
});

describe("salesperson can create and see their own clients and projects", () => {
  it("creates a client", async () => {
    const c = ok(await api("post", "/clients", sales).send({ name: "Sana's client", country: "US", email: "ap@sana.test" }));
    expect(c.id).toBeTruthy();
  });

  it("creates a project and then sees it in their list", async () => {
    const clientId = ok(await api("post", "/clients", sales).send({ name: "Deal co", country: "US", email: "ap@deal.test" })).id;
    const p = ok(await makeProject(sales, clientId, sales.id));
    const mine = ok(await api("get", "/projects", sales)) as any[];
    expect(mine.some((x) => x.id === p.project.id)).toBe(true);
  });

  it("does not see a project that isn't theirs", async () => {
    const clientId = ok(await api("post", "/clients", owner).send({ name: "Other co", country: "US", email: "ap@other.test" })).id;
    const other = ok(await makeProject(owner, clientId, owner.id));
    const mine = ok(await api("get", "/projects", sales)) as any[];
    expect(mine.some((x) => x.id === other.project.id)).toBe(false);
  });
});
