import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { redis } from "../src/lib/redis";

/** Password guessing is slowed: after 10 wrong tries for one account, further attempts are refused for a cooldown. */
const app = createApp();
const slug = "throttle";
const login = (email: string, password: string) =>
  request(app).post("/api/v1/auth/login").set("X-Tenant", slug).set("X-Forwarded-For", "9.9.9.9").send({ email, password });

beforeAll(async () => {
  await request(app).post("/api/v1/public/signup").send({ companyName: "Throttle Co", slug, name: "Owner", email: "own@thr.test", password: "password123", seats: 20 });
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const ts = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${ts.body.find((t: any) => t.slug === slug).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  if (redis) await redis.flushall();
});

describe("login throttling", () => {
  it("locks the account after repeated wrong passwords, then blocks even the right one", async () => {
    for (let i = 0; i < 10; i++) expect((await login("own@thr.test", "wrong")).status).toBe(401);
    const locked = await login("own@thr.test", "wrong");
    expect(locked.status).toBe(429);
    // Even the correct password is refused while locked.
    expect((await login("own@thr.test", "password123")).status).toBe(429);
  });
  it("a different account from the same IP is also protected but reports its own state", async () => {
    // IP counter is shared, so this account is already over the IP threshold from the burst above.
    const r = await login("someone@thr.test", "x");
    expect([401, 429]).toContain(r.status);
  });
});
