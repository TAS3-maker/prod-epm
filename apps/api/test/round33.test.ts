import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

/** Round 33: company-wide custom menu names save to settings and come back on /me. */
const app = createApp();
const T = "round33";
type Who = { token: string };
const api = (m: "get" | "post" | "put", path: string, who?: Who) => {
  const r = request(app)[m](`/api/v1${path}`).set("X-Tenant", T);
  return who ? r.set("Authorization", `Bearer ${who.token}`) : r;
};
const ok = (r: request.Response) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
let owner: Who;

beforeAll(async () => {
  ok(await request(app).post("/api/v1/public/signup").send({ companyName: "Round 33", slug: T, name: "Ivy", email: "ivy@r33.test", password: "password123", seats: 10 }));
  const l = ok(await api("post", "/auth/login").send({ email: "ivy@r33.test", password: "password123" }));
  owner = { token: l.accessToken };
});

describe("custom menu names", () => {
  it("saves and returns navLabels", async () => {
    ok(await api("put", "/settings", owner).send({ navLabels: { "/projects": "Client Work", "group:Reports": "Insights" } }));
    const me = ok(await api("get", "/me", owner));
    expect(me.settings.navLabels["/projects"]).toBe("Client Work");
    expect(me.settings.navLabels["group:Reports"]).toBe("Insights");
    // Merges with existing (a second save keeps the first key).
    ok(await api("put", "/settings", owner).send({ navLabels: { "/notes": "Scratchpad" } }));
    const me2 = ok(await api("get", "/me", owner));
    expect(me2.settings.navLabels["/projects"]).toBe("Client Work");
    expect(me2.settings.navLabels["/notes"]).toBe("Scratchpad");
  });
});
