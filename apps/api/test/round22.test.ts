import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { mentionsIn } from "../src/services/mentions";

/** Round 22: everywhere someone is @mentioned (comments, notes, descriptions, task details, calls) shows in their Inbox. */
const app = createApp();
const T = "round22";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: any) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const login = async (email: string): Promise<Who> => { const b = ok(await api("post", "/auth/login").send({ email, password: "password123" })); return { token: b.accessToken, id: b.user.id }; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, sales: Who, ann: Who, am: Who, client = "", pid = "", lead = "";
const role: Record<string, string> = {};
const add = async (name: string, k: string, more: object = {}) => { const email = `${name.split(" ")[0].toLowerCase()}@r22.test`; ok(await api("post", "/users", owner).send({ name, email, password: "password123", roleIds: [role[k]], ...more })); return login(email); };
const inbox = async (who: Who) => ok(await api("get", "/inbox", who)) as any[];
/** The newest thing in their inbox, after checking that exactly one arrived. */
const arrives = async (who: Who, fn: () => Promise<unknown>) => { const n = (await inbox(who)).length; await fn(); const list = await inbox(who); expect(list.length).toBe(n + 1); return list[0]; };

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Round Twentytwo", slug: T, name: "Olive", email: "olive@r22.test", password: "password123", seats: 20 });
  owner = await login("olive@r22.test");
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const tenants = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${tenants.body.find((t: any) => t.slug === T).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  for (const r of ok(await api("get", "/roles", owner))) role[r.key] = r.id;
  sales = await add("Sam Sales", "sales"); ann = await add("Ann Lee", "employee");
  am = await add("Amy Manager", "account_manager", { reportingManagerId: owner.id });
  client = ok(await api("post", "/clients", owner).send({ name: "Acme", country: "US", taxNotRegistered: true })).id;
  pid = ok(await api("post", "/projects", owner).send({ name: "Site", clientId: client, type: "fixed", fixedOption: "one_time", priceMinor: 100_00, estimatedMinutes: 600, startDate: today })).project.id;
  lead = ok(await api("post", "/leads", sales).send({ contactName: "Nora", company: "Nova", email: "nora@nova.test", source: "Referral" })).id;
});

describe("mentions", () => {
  it("finds full names, the longest one first", () => {
    const u = [{ id: "1", name: "Ann" }, { id: "2", name: "Ann Lee" }, { id: "3", name: "Bo" }, { id: "4", name: "Bo" }];
    expect(mentionsIn(u, "hi @Ann Lee, see x@bo.test")).toEqual(["2"]);
    expect(mentionsIn(u, "@Ann and @ann lee").sort()).toEqual(["1", "2"]);
    expect(mentionsIn(u, "@Anna")).toEqual([]);
    expect(mentionsIn(u, "@Bo", ["4"])).toEqual(["4"]);
  });
  it("reach the Inbox from a project's description and notes, and a task's details", async () => {
    let x = await arrives(ann, async () => ok(await api("put", `/projects/${pid}`, owner).send({ description: "Login is secret\n\nAsk @Ann Lee about it" })));
    expect(x).toMatchObject({ kind: "mention", source: "description", project_id: pid, project_name: "Site", who: "Olive", comment_id: null, body: "Ask @Ann Lee about it" });
    x = await arrives(ann, async () => ok(await api("post", `/projects/${pid}/notes`, owner).send({ title: "Logins", body: "With @ann lee" })));
    expect(x.source).toBe("project notes");
    let task = "";
    x = await arrives(ann, async () => { task = ok(await api("post", `/projects/${pid}/tasks`, owner).send({ title: "Build", description: "@Ann Lee please", estimatedMinutes: 60 })).id; });
    expect(x).toMatchObject({ source: "task details", task_title: "Build", place_link: `/projects/${pid}?tab=tasks` });
    // Editing the text again doesn't tell the same person twice.
    const n = (await inbox(ann)).length;
    ok(await api("put", `/tasks/${task}`, owner).send({ description: "@Ann Lee please, today" }));
    expect((await inbox(ann)).length).toBe(n);
    expect(ok(await api("get", "/inbox/count", ann)).mentions).toBe(n);
  });
  it("reach the Inbox from a lead's notes, calls and lost note, without its phone or email", async () => {
    let x = await arrives(ann, async () => ok(await api("put", `/leads/${lead}`, sales).send({ notes: "@Ann Lee call nora@nova.test on +44 20 7946 0000" })));
    expect(x).toMatchObject({ source: "notes", place_kind: "lead", body: "@Ann Lee call [hidden] on [hidden]" });
    x = await arrives(ann, async () => ok(await api("post", `/leads/${lead}/calls`, sales).send({ outcome: "interested", notes: "Ask @Ann Lee" })));
    expect(x.source).toBe("call notes");
    const reason = ok(await api("get", "/lists/lost-reasons", owner))[0].id;
    x = await arrives(ann, async () => ok(await api("post", `/leads/${lead}/lost`, sales).send({ lostReasonId: reason, note: "Too slow, @Ann Lee\nnext time" })));
    expect(x.source).toBe("lost note");
    // She can't open the lead, but can answer where she was tagged, and the author hears back.
    expect((await api("get", `/leads/${lead}`, ann)).status).toBe(404);
    const back = await arrives(sales, async () => ok(await api("post", `/leads/${lead}/comments`, ann).send({ body: "@Sam Sales ok" })));
    expect(back).toMatchObject({ kind: "mention", source: null, who: "Ann Lee" });
  });
  it("show when you tag yourself, in the Inbox and the bell, and reading one reads both", async () => {
    const x = await arrives(owner, async () => ok(await api("post", `/projects/${pid}/comments`, owner).send({ body: "@Olive check this" })));
    expect(x.kind).toBe("mention");
    const n = (await inbox(ann)).length;
    ok(await api("post", `/projects/${pid}/comments`, owner).send({ body: "> @Ann Lee said so\n\nNoted" })); // only quoted
    expect((await inbox(ann)).length).toBe(n);
    const bell = async () => (ok(await api("get", "/notifications", owner)) as any[]).find((y) => y.body.includes("check this"));
    expect(await bell()).toMatchObject({ title: "You mentioned yourself on Site", read_at: null, link: `/inbox?c=${x.comment_id}` });
    ok(await api("post", "/inbox/read", owner).send({ ids: [x.id] }));
    expect((await bell()).read_at).toBeTruthy();
  });
  it("reach an Account Manager on a project outside their accounts, who can read and answer", async () => {
    const x = await arrives(am, async () => ok(await api("post", `/projects/${pid}/comments`, owner).send({ body: "Over to @Amy Manager" })));
    expect(x).toMatchObject({ project_name: "Site", body: "Over to @Amy Manager" });
    expect(ok(await api("get", `/comments/${x.comment_id}/thread`, am)).length).toBe(1);
    ok(await api("post", `/projects/${pid}/comments`, am).send({ body: "On it", parentId: x.comment_id }));
    expect((await api("get", `/projects/${pid}`, am)).status).toBe(404); // the project itself stays closed
    expect((await api("post", `/projects/${pid}/comments`, ann).send({ body: "x", parentId: x.comment_id })).status).toBe(200);
  });
});
