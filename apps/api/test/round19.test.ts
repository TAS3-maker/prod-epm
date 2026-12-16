import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 19: the next caller is picked when a call is logged, and phone numbers and emails on leads are for sales. */
const app = createApp();
const T = "round19";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const login = async (email: string): Promise<Who> => { const r = await api("post", "/auth/login").send({ email, password: "password123" }); return { token: r.body.accessToken, id: r.body.user.id }; };
const roles: Record<string, string> = {};
const add = async (name: string, email: string, keys: string[]) => {
  const r = await api("post", "/users", owner).send({ name, email, password: "password123", roleIds: keys.map((k) => roles[k]) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return login(email);
};
const later = new Date(Date.now() + 3 * 864e5).toISOString();
let owner: Who, sales: Who, emp: Who, emp2: Who, viewer: Who, lead = "";

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Nineteen", slug: T, name: "Ona", email: "ona@r19.test", password: "password123", seats: 20 });
  owner = await login("ona@r19.test");
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${tenants.body.find((t: any) => t.slug === T).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  for (const r of (await api("get", "/roles", owner)).body) roles[r.key] = r.id;
  // A role that sees and edits every lead, but isn't sales.
  roles.viewer = (await api("post", "/roles", owner).send({ name: "Lead viewer", permissions: ["dashboard.view", "leads.view_all", "leads.manage", "import_export"] })).body.id;
  sales = await add("Sam Sales", "sam@r19.test", ["sales"]);
  emp = await add("Eva Emp", "eva@r19.test", ["employee"]);
  emp2 = await add("Eli Emp", "eli@r19.test", ["employee"]);
  viewer = await add("Vic Viewer", "vic@r19.test", ["viewer"]);
  const l = await api("post", "/leads", sales).send({ contactName: "Nia Long", company: "Longreach", email: "nia@longreach.io", phone: "+44 20 7946 0123", source: "Upwork", notes: "Ring +44 20 7946 0123 or write to nia@longreach.io before 2026-12-20" });
  expect(l.status, JSON.stringify(l.body)).toBe(200);
  lead = l.body.id;
});

describe("the next caller", () => {
  it("is picked with the follow-up, is told, and sees the lead with its phone number", async () => {
    expect((await api("get", `/leads/${lead}`, emp)).status).toBe(404);
    const r = await api("post", `/leads/${lead}/calls`, sales).send({ outcome: "follow_up", notes: "", nextFollowUpAt: later, callerId: emp.id });
    expect(r.body, JSON.stringify(r.body)).toMatchObject({ status: "follow_up", stillYours: true }); // Sam brought it
    const l = (await api("get", `/leads/${lead}`, emp)).body;
    expect(l).toMatchObject({ caller_id: emp.id, phone: "+44 20 7946 0123", email: "nia@longreach.io" });
    expect(l).not.toHaveProperty("contact_hidden");
    const n = JSON.stringify((await api("get", "/notifications", emp)).body);
    expect(n).toContain("Lead to call: Longreach");
    expect(n).toContain("Follow up on");
    expect((await api("get", `/leads/${lead}/activity`, sales)).body.find((a: any) => a.kind === "call")).toMatchObject({ next_caller_name: "Eva Emp" });
  });
  it("can hand the next one to somebody else, and then no longer sees the lead", async () => {
    const r = await api("post", `/leads/${lead}/calls`, emp).send({ outcome: "interested", notes: "Good talk", nextFollowUpAt: later, callerId: emp2.id });
    expect(r.body.stillYours).toBe(false);
    expect((await api("get", `/leads/${lead}`, emp)).status).toBe(404);
    expect((await api("get", "/leads", emp2)).body.map((l: any) => l.id)).toEqual([lead]);
  });
  it("stays the same when none is picked", async () => {
    await api("post", `/leads/${lead}/calls`, emp2).send({ outcome: "no_answer" }).expect(200);
    expect((await api("get", `/leads/${lead}`, sales)).body.caller_id).toBe(emp2.id);
    expect((await api("post", `/leads/${lead}/calls`, emp2).send({ outcome: "interested", callerId: lead })).status).toBe(400); // not a person
  });
});

describe("phone numbers and emails", () => {
  const secret = ["longreach.io", "7946"];
  it("are hidden from a role that isn't sales, in every place the lead shows", async () => {
    await api("put", `/leads/${lead}`, sales).send({ phone: "+44 20 7946 0999" }).expect(200);
    await api("post", `/leads/${lead}/enquiry`, sales).send({ contactName: "Nia", email: "nia@longreach.io", phone: "+44 20 7946 0123", notes: "Again" }).expect(200);
    await api("post", `/leads/${lead}/calls`, emp2).send({ outcome: "interested", notes: "Use +44 (0)20 7946 0555 instead" }).expect(200);
    for (const p of ["/leads", `/leads/${lead}`, `/leads/${lead}/activity`, "/export/leads", "/leads?search=longreach.io"]) {
      const r = await api("get", p, viewer);
      expect(r.status, p).toBe(200);
      for (const x of secret) expect(r.text, p).not.toContain(x);
    }
    expect((await api("get", "/leads?search=longreach.io", viewer)).body).toEqual([]); // nor can it be guessed by searching
    const l = (await api("get", `/leads/${lead}`, viewer)).body;
    expect(l).toMatchObject({ contact_hidden: true, company: "Longreach" });
    expect(l.notes).toContain("before 2026-12-20");
    for (const who of [owner, sales, emp2]) expect((await api("get", `/leads/${lead}`, who)).body.email).toBe("nia@longreach.io");
    expect((await api("get", "/export/leads", owner)).text).toContain("nia@longreach.io");
  });
  it("aren't wiped when someone who can't see them edits the lead", async () => {
    const l = (await api("get", `/leads/${lead}`, viewer)).body;
    await api("put", `/leads/${lead}`, viewer).send({ email: "", phone: "", notes: l.notes, priority: "high" }).expect(200);
    const after = (await api("get", `/leads/${lead}`, sales)).body;
    expect(after).toMatchObject({ email: "nia@longreach.io", phone: "+44 20 7946 0999", priority: "high" });
    expect(after.notes).toContain("nia@longreach.io");
  });
});
