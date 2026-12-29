import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/**
 * Round 29: personal notes and project notes no longer collide on PUT/DELETE /notes/:id.
 * Personal notes are managed at /notes/:id; project notes at /project-notes/:id. Pinning a personal
 * note used to hit the project-notes handler and return "Not found".
 */
const app = createApp();
const T = "round29";
type Who = { token: string; id: string };
const api = (m: "get" | "post" | "put" | "delete", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const today = new Date().toISOString().slice(0, 10);
let owner: Who, pid = "";

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 29", slug: T, name: "Nora", email: "nora@r29.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "nora@r29.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 10 }));
  const clientId = ok(await api("post", "/clients", owner).send({ name: "Noteco", country: "US", email: "ap@noteco.test" })).id;
  pid = ok(await api("post", "/projects/setup", owner).send({
    kind: "client", channel: "direct", clientId, name: "Notes project", startDate: today,
    billing: "hourly", currency: "USD", hourlyRateMinor: 40_00, cycle: "week", invoiceMode: "manual", capMode: "soft", authEnabled: false,
  })).project.id;
});

describe("personal notes", () => {
  it("pins, edits and deletes a personal note via /notes/:id", async () => {
    const note = ok(await api("post", "/notes", owner).send({ body: "my private note", visibility: "private" }));
    expect(note.id).toBeTruthy();
    // Pinning used to return 404 (collision with project notes); now it works.
    ok(await api("put", `/notes/${note.id}`, owner).send({ pinned: true }));
    const after = (ok(await api("get", "/notes", owner)) as any[]).find((n) => n.id === note.id);
    expect(after.pinned).toBe(true);
    ok(await api("put", `/notes/${note.id}`, owner).send({ body: "edited note" }));
    ok(await api("delete", `/notes/${note.id}`, owner));
    expect((ok(await api("get", "/notes", owner)) as any[]).some((n) => n.id === note.id)).toBe(false);
  });
});

describe("project notes", () => {
  it("pins and deletes a project note via /project-notes/:id", async () => {
    const note = ok(await api("post", `/projects/${pid}/notes`, owner).send({ title: "Logins", body: "server creds", pinned: false }));
    expect(note.id).toBeTruthy();
    ok(await api("put", `/project-notes/${note.id}`, owner).send({ pinned: true }));
    const after = (ok(await api("get", `/projects/${pid}/notes`, owner)) as any[]).find((n) => n.id === note.id);
    expect(after.pinned).toBe(true);
    // A project note id is not a personal note, so the personal route rejects it (no accidental cross-handling).
    expect((await api("put", `/notes/${note.id}`, owner).send({ pinned: false })).status).toBe(404);
    ok(await api("delete", `/project-notes/${note.id}`, owner));
    expect((ok(await api("get", `/projects/${pid}/notes`, owner)) as any[]).some((n) => n.id === note.id)).toBe(false);
  });
});
