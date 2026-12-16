import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 20: a lead is for a new client or an existing one, and winning it leads to the right next step. */
const app = createApp();
const T = "round20";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const today = new Date().toISOString().slice(0, 10);
let owner: Who, acme = "", old = "";
const ok = (r: any) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const lead = async (id: string) => ok(await api("get", `/leads/${id}`, owner));
const win = async (id: string) => ok(await api("post", `/leads/${id}/calls`, owner).send({ outcome: "converted" }));
const project = async (name: string, clientId: string, leadId?: string) => ok(await api("post", "/projects", owner).send({ name, clientId, leadId, type: "fixed", fixedOption: "one_time", priceMinor: 100_00, estimatedMinutes: 60, startDate: today })).project.id;

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Twenty", slug: T, name: "Tess", email: "tess@r20.test", password: "password123", seats: 5 });
  const r = await api("post", "/auth/login").send({ email: "tess@r20.test", password: "password123" });
  owner = { token: r.body.accessToken, id: r.body.user.id };
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${tenants.body.find((t: any) => t.slug === T).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 5 });
  acme = ok(await api("post", "/clients", owner).send({ name: "Acme", country: "US", taxNotRegistered: true })).id;
  old = await project("Old site", acme);
});

describe("a lead from an existing client", () => {
  let id = "";
  it("keeps the client, and needs no email or phone as the client is on file", async () => {
    const l = ok(await api("post", "/leads", owner).send({ clientId: acme, company: "Acme", source: "Referral", title: "Acme shop" }));
    id = l.id;
    expect(l).toMatchObject({ status: "new", client_id: acme, existing_client: true });
    expect((await api("post", "/leads", owner).send({ company: "Nobody", source: "Referral" })).status).toBe(400);
    expect((await api("post", "/leads", owner).send({ clientId: id, company: "X", source: "Referral" })).status).toBe(400); // not a client
  });
  it("goes straight to the project once won; the client's older projects aren't taken for it", async () => {
    await win(id);
    let l = await lead(id);
    expect(l).toMatchObject({ status: "converted", client: { id: acme, name: "Acme" }, projects: [], suggestedClient: null });
    const pid = await project("Acme shop", acme, id);
    l = await lead(id);
    expect(l.status).toBe("onboarded");
    expect(l.projects.map((p: any) => p.id)).toEqual([pid]);
    expect((ok(await api("get", "/clients", owner)) as any[]).length).toBe(1); // no second client
  });
  it("stays on its client when another lead is linked to that client", async () => {
    const a = ok(await api("post", "/leads", owner).send({ clientId: acme, company: "Acme", source: "Referral", title: "Acme app" })).id;
    const b = ok(await api("post", "/leads", owner).send({ contactName: "Zed", email: "zed@z.test", source: "Referral" })).id;
    await win(a); await win(b);
    ok(await api("put", `/clients/${acme}`, owner).send({ leadId: b }));
    expect((await lead(a)).client_id).toBe(acme);
  });
});

describe("a lead from a new client", () => {
  it("has no client until it's won, then one is created from the lead", async () => {
    const l = ok(await api("post", "/leads", owner).send({ contactName: "Nora", company: "Nova", email: "nora@nova.test", source: "Referral" }));
    expect(l).toMatchObject({ client_id: null, existing_client: false });
    expect((await api("post", `/leads/${l.id}/client`, owner).send({})).status).toBe(400); // not won yet
    await win(l.id);
    const c = ok(await api("post", `/leads/${l.id}/client`, owner).send({}));
    expect(c).toMatchObject({ company: "Nova", email: "nora@nova.test" });
    expect(await lead(l.id)).toMatchObject({ client_id: c.id, existing_client: false });
  });
  it("can be changed to an existing client and back, until it's won", async () => {
    const id = ok(await api("post", "/leads", owner).send({ contactName: "Ola", email: "ola@o.test", source: "Referral" })).id;
    ok(await api("put", `/leads/${id}`, owner).send({ clientId: acme }));
    expect(await lead(id)).toMatchObject({ client_id: acme, existing_client: true, email: "ola@o.test" });
    ok(await api("put", `/leads/${id}`, owner).send({ clientId: null }));
    expect(await lead(id)).toMatchObject({ client_id: null, existing_client: false });
    await win(id);
    expect((await api("put", `/leads/${id}`, owner).send({ clientId: acme })).status).toBe(400);
    expect(old).toBeTruthy();
  });
});
