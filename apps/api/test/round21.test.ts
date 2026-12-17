import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 21: winning a lead saves the deal winner and the client's account manager, who the client then keeps. */
const app = createApp();
const T = "round21";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: any) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const login = async (email: string): Promise<Who> => { const b = ok(await api("post", "/auth/login").send({ email, password: "password123" })); return { token: b.accessToken, id: b.user.id }; };
let owner: Who, sales: Who, bill: Who, am: Who, am2: Who, emp: Who, acme = "";
const role: Record<string, string> = {};
const add = async (name: string, k: string, more: object = {}) => { const email = `${name.toLowerCase()}@r21.test`; ok(await api("post", "/users", owner).send({ name, email, password: "password123", roleIds: [role[k]], ...more })); return login(email); };
const newLead = async (b: object) => ok(await api("post", "/leads", sales).send({ source: "Referral", ...b })).id as string;
const win = (id: string, b: object = {}, who = sales) => api("post", `/leads/${id}/calls`, who).send({ outcome: "converted", ...b });
const lead = async (id: string) => ok(await api("get", `/leads/${id}`, owner));
const client = async (id: string, who = owner) => ok(await api("get", `/clients/${id}`, who));
const bells = async (who: Who) => JSON.stringify(ok(await api("get", "/notifications", who)));

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Twentyone", slug: T, name: "Olive", email: "olive@r21.test", password: "password123", seats: 20 });
  owner = await login("olive@r21.test");
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${tenants.body.find((t: any) => t.slug === T).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  for (const r of ok(await api("get", "/roles", owner))) role[r.key] = r.id;
  sales = await add("Sam", "sales"); bill = await add("Bill", "billing_manager"); emp = await add("Ed", "employee");
  am = await add("Amy", "account_manager", { reportingManagerId: bill.id }); am2 = await add("Abe", "account_manager", { reportingManagerId: bill.id });
  acme = ok(await api("post", "/clients", owner).send({ name: "Acme", country: "US", taxNotRegistered: true })).id;
});

describe("winning a lead", () => {
  it("lists the people who can do the billing, Account Managers first", async () => {
    expect(ok(await api("get", "/account-managers", sales)).map((u: any) => u.name)).toEqual(["Abe", "Amy", "Bill", "Olive"]);
  });
  it("from a new client: saves the winner and gives the new client its account manager", async () => {
    const id = await newLead({ contactName: "Nora", company: "Nova", email: "nora@nova.test" });
    expect((await win(id, { accountManagerId: emp.id })).status).toBe(400); // can't do billing
    expect((await lead(id)).status).toBe("new");
    ok(await win(id, { winnerId: emp.id, accountManagerId: am.id }));
    expect(await lead(id)).toMatchObject({ status: "converted", converter_id: emp.id, account_manager_name: "Amy", client_manager_id: null });
    const c = ok(await api("post", `/leads/${id}/client`, sales).send({}));
    expect(await client(c.id, am)).toMatchObject({ account_manager_id: am.id, account_manager_name: "Amy" }); // in her accounts now
    expect((await api("get", `/clients/${c.id}`, am2)).status).toBe(404);
    expect(await bells(am)).toContain("New deal for");
  });
  it("from an existing client: starts with its account manager, who can be changed", async () => {
    ok(await api("put", `/users/${am.id}`, owner).send({ accountAccess: { clientIds: [acme] } }));
    const a = await newLead({ clientId: acme, company: "Acme", title: "Acme shop" });
    expect((await lead(a)).client_manager_id).toBe(am.id); // the one Account Manager who was given this client
    ok(await win(a, { accountManagerId: am2.id }));
    expect(await lead(a)).toMatchObject({ converter_id: sales.id, client_manager_id: am2.id, account_manager_name: "Abe" });
    expect((await client(acme, am2)).account_manager_name).toBe("Abe");
    expect((await client(acme, am)).account_manager_name).toBe("Abe"); // still sees it
    const b = await newLead({ clientId: acme, company: "Acme", title: "Acme app" });
    expect((await lead(b)).client_manager_id).toBe(am2.id);
  });
  it("saves the agreed budget, and keeps the lead's own when none is sent", async () => {
    const a = await newLead({ clientId: acme, company: "Acme", estimatedValueMinor: 500_00, budgetCurrency: "USD" });
    expect((await win(a, { estimatedValueMinor: -1 })).status).toBe(400);
    ok(await win(a, { estimatedValueMinor: 750_00, budgetCurrency: "EUR", winnerId: owner.id }));
    expect(await lead(a)).toMatchObject({ estimated_value_minor: 750_00, budget_currency: "EUR" });
    const b = await newLead({ clientId: acme, company: "Acme", estimatedValueMinor: 500_00, budgetCurrency: "USD" });
    ok(await win(b, { winnerId: owner.id }));
    expect(await lead(b)).toMatchObject({ estimated_value_minor: 500_00, budget_currency: "USD" });
  });
  it("counts a won deal for the winner, not for who logged it", async () => {
    const m = new Date().toISOString().slice(0, 10);
    const rows = ok(await api("get", `/performance/sales?from=${m}&to=${m}`, owner));
    const won = Object.fromEntries(rows.people.map((r: any) => [r.name, r.calls_converted]));
    expect(won).toEqual({ Ed: 1, Sam: 1, Olive: 2 });
  });
  it("can be changed on the client, but not by an Account Manager", async () => {
    expect((await api("put", `/clients/${acme}`, am2).send({ accountManagerId: am.id })).status).toBe(403);
    ok(await api("put", `/clients/${acme}`, owner).send({ accountManagerId: bill.id }));
    expect((await client(acme)).account_manager_name).toBe("Bill");
    ok(await api("put", `/clients/${acme}`, am2).send({ notes: "hi", name: "Acme" }));
    expect((await client(acme)).account_manager_name).toBe("Bill");
  });
  it("is cleared when the client is taken out of their accounts", async () => {
    ok(await api("put", `/clients/${acme}`, owner).send({ accountManagerId: am2.id }));
    ok(await api("put", `/users/${am.id}`, owner).send({ accountAccess: {} }));
    ok(await api("put", `/users/${am2.id}`, owner).send({ accountAccess: {} }));
    expect((await client(acme)).account_manager_id).toBeNull();
  });
});
