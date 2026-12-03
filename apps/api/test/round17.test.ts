import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 17: importing leads and clients with every field the forms have, and catching duplicates. */
const app = createApp();
const T = "round17";
type Who = { token: string; id: string };
const api = (m: "get" | "post", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const up = (entity: string, csv: string, dry = false) => api("post", `/import/${entity}${dry ? "?dryRun=1" : ""}`, owner).attach("file", Buffer.from(csv), "f.csv");
let owner: Who;

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Seventeen", slug: T, name: "Rhea", email: "rhea@r17.test", password: "password123", seats: 10 });
  const r = await api("post", "/auth/login").send({ email: "rhea@r17.test", password: "password123" });
  owner = { token: r.body.accessToken, id: r.body.user.id };
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  const tid = tenants.body.find((t: any) => t.slug === T).id;
  await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
});

describe("lead import", () => {
  const head = "title,contact_name,company,email,phone,country,source,services,industry,budget,budget_currency,priority,caller_email,stage,notes\n";

  it("checks each row like the New lead form, and names what's wrong", async () => {
    const r = await up("leads", head
      + "Store build,Olivia,Wick Co,olivia@wick.test,,US,Upwork,Website; Paid ads,Retail and e-commerce,3500,USD,high,rhea@r17.test,qualified,\n"
      + "Bad source,Mark,Lee Fit,mark@lee.test,,US,LinkedIn,,,,,,,,\n"
      + "Bad service,Ana,Cruz,ana@cruz.test,,ES,Direct,Wizardry,,,,,,,\n"
      + "No contact,Tom,Tom Ltd,,,GB,Direct,,,,,,,,\n"
      + "Bad stage,Kim,Kim Co,kim@kim.test,,KR,Direct,,,,,,,won,\n"
      + "Same email twice,Olivia,Wick Co,olivia@wick.test,,US,Upwork,,,,,,,,\n", true);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.created).toBe(1);
    const msg = Object.fromEntries(r.body.errors.map((e: any) => [e.row, e.message]));
    expect(msg[3]).toMatch(/Unknown source "LinkedIn"/);
    expect(msg[4]).toMatch(/Unknown service "Wizardry"/);
    expect(msg[5]).toMatch(/email or a phone/);
    expect(msg[6]).toMatch(/stage is one of/);
    expect(msg[7]).toMatch(/already a lead/);
  });

  it("imports services, industry, budget, caller and stage; without a stage a lead waits for approval", async () => {
    const r = await up("leads", head
      + "Store build,Olivia,Wick Co,olivia@wick.test,,US,Upwork,Website; Paid ads,Retail and e-commerce,3500,USD,high,rhea@r17.test,proposal sent,Needs subscriptions\n"
      + ",Ravi,Shah Exports,,+91 98765 43210,IN,Referral,SEO,,,,,,,\n");
    expect(r.body, JSON.stringify(r.body)).toMatchObject({ created: 2, errors: [] });
    const leads = (await api("get", "/leads", owner)).body as any[];
    const wick = leads.find((l) => l.email === "olivia@wick.test");
    expect(wick).toMatchObject({ status: "proposal_sent", priority: "high", estimated_value_minor: 350000, budget_currency: "USD", caller_id: owner.id });
    expect(wick.service_ids).toHaveLength(2);
    const shah = leads.find((l) => l.company === "Shah Exports");
    expect(shah.status).toBe("pending_approval");
    expect(shah.title).toBe("Shah Exports · SEO");
    // Importing the same file again adds nothing.
    const again = await up("leads", head + "Store build,Olivia,Wick Co,olivia@wick.test,,US,Upwork,,,,,,,,\n");
    expect(again.body.created).toBe(0);
  });
});

describe("client import", () => {
  const head = "name,company,email,country,client_type,source,communication,preferred_billing,due_days,tax_not_registered,legal_name,status,notes\n";

  it("imports the client form's fields and skips emails that are already clients", async () => {
    const r = await up("clients", head
      + "Grace Liu,Harbor Books,grace@harbor.test,SG,upwork,Upwork,Email; Slack,hourly,7,yes,Harbor Books Pte,active,From import\n"
      + "Bad type,Bad Co,bad@co.test,US,agency,,,,,yes,,,\n"
      + "Grace again,Harbor Books,grace@harbor.test,SG,direct,,,,,yes,,,\n");
    expect(r.body.created, JSON.stringify(r.body)).toBe(1);
    expect(r.body.errors.map((e: any) => e.row)).toEqual([3, 4]);
    const c = ((await api("get", "/clients", owner)).body as any[]).find((x) => x.email === "grace@harbor.test");
    expect(c).toMatchObject({ client_type: "upwork", preferred_billing: "hourly", due_days: 7, tax_not_registered: true, legal_name: "Harbor Books Pte" });
    expect(c.communication_type_ids).toHaveLength(2);
  });

  it("won't import a lead whose email is already a client", async () => {
    const r = await up("leads", "contact_name,email,source\nGrace,grace@harbor.test,Direct\n", true);
    expect(r.body.errors[0].message).toMatch(/already a client/);
  });
});
