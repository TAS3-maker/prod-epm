import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 36: calendar leave visibility is a role permission.
 * - calendar.leave_all → the Calendar shows the whole company's approved leave & WFH.
 * - without it → the person sees only their own leave & WFH there.
 */
const app = createApp();
const T = "round36";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };

let owner: Who, seer: Who, loner: Who;
const base = ["dashboard.view", "time.own", "leave.request"];
const mkRole = async (name: string, perms: string[]) => ok(await api("post", "/roles", owner).send({ name, permissions: perms })).id as string;
const mkUser = async (name: string, email: string, roleIds: string[]): Promise<Who> => {
  ok(await api("post", "/users", owner).send({ name, email, password: "password123", roleIds }));
  const l = ok(await api("post", "/auth/login").send({ email, password: "password123" }));
  return { token: l.accessToken, id: l.user.id };
};
// Approve a one-day WFH for a user on the given date.
const approveWfh = async (who: Who, dateStr: string) => {
  const r = ok(await api("post", "/wfh", who).send({ date: dateStr, kind: "full", reason: "wfh" }));
  ok(await api("post", `/wfh/${r.id}/approve`, owner).send({}));
};

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 36", slug: T, name: "Mo", email: "mo@r36.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r36.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));

  const seeAll = await mkRole("Sees all leave", [...base, "calendar.leave_all"]);
  const ownOnly = await mkRole("Own leave only", base);
  seer = await mkUser("Sía Seer", "seer@r36.test", [seeAll]);
  loner = await mkUser("Lee Loner", "loner@r36.test", [ownOnly]);

  // Each of the two books WFH on distinct days.
  await approveWfh(seer, "2027-02-10");
  await approveWfh(loner, "2027-02-11");
});

const cal = (who: Who) => api("get", "/calendar?from=2027-02-01&to=2027-02-28", who);

describe("calendar leave visibility permission", () => {
  it("with calendar.leave_all: sees both people's WFH", async () => {
    const d = ok(await cal(seer));
    const names = d.wfh.map((w: any) => w.user_name);
    expect(names).toContain("Sía Seer");
    expect(names).toContain("Lee Loner");
  });

  it("without it: sees only own WFH", async () => {
    const d = ok(await cal(loner));
    const names = d.wfh.map((w: any) => w.user_name);
    expect(names).toContain("Lee Loner");
    expect(names).not.toContain("Sía Seer");
  });

  it("holidays/events are unaffected (company-wide) — both still get the same calendar shape", async () => {
    const d = ok(await cal(loner));
    expect(d).toHaveProperty("holidays");
    expect(d).toHaveProperty("birthdays");
    expect(Array.isArray(d.leave)).toBe(true);
  });
});
