import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 38: a leave request can carry an attachment (document/image), listed with the request and downloadable by owner/approver. */
const app = createApp();
const T = "round38";
type Who = { token: string; id: string };
const api = (m: "get" | "post", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
let owner: Who, typeId = "";

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 38", slug: T, name: "Mo", email: "mo@r38.test", password: "password123", seats: 5 }));
  const l = ok(await api("post", "/auth/login").send({ email: "mo@r38.test", password: "password123" }));
  owner = { token: l.accessToken, id: l.user.id };
  const p = ok(await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" }));
  const tid = ok(await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.accessToken}`)).find((t: any) => t.slug === T).id;
  ok(await request(app).put(`/api/v1/platform/tenants/${tid}`).set("Authorization", `Bearer ${p.accessToken}`).send({ planCode: "business", status: "active", seats: 5 }));
  typeId = ok(await api("post", "/leave/types", owner).send({ name: "Unpaid test", yearlyDays: 0, paid: false, active: true })).id;
});

describe("leave attachments", () => {
  it("uploads a file, lists it with the request, and downloads it", async () => {
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: "2027-04-06", endDate: "2027-04-06", reason: "Doctor", part: "full" }));
    const up = await api("post", `/leave/requests/${r.id}/files?name=cert.txt&type=text/plain`, owner)
      .set("Content-Type", "application/octet-stream").send(Buffer.from("medical certificate"));
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.name).toBe("cert.txt");

    const mine = (ok(await api("get", "/leave/requests?scope=mine", owner)) as any[]).find((x) => x.id === r.id);
    expect(Array.isArray(mine.files)).toBe(true);
    expect(mine.files[0].name).toBe("cert.txt");

    const dl = await api("get", `/leave-files/${mine.files[0].id}/download`, owner).set("Authorization", `Bearer ${owner.token}`);
    expect(dl.status).toBe(200);
    expect(dl.text).toContain("medical certificate");
  });

  it("empty upload is rejected", async () => {
    const r = ok(await api("post", "/leave/requests", owner).send({ leaveTypeId: typeId, startDate: "2027-04-07", endDate: "2027-04-07", reason: "x", part: "full" }));
    const up = await api("post", `/leave/requests/${r.id}/files?name=empty.txt`, owner).set("Content-Type", "application/octet-stream").send(Buffer.alloc(0));
    expect(up.status).toBe(400);
  });
});
