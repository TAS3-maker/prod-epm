import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { pool } from "../src/lib/context";

/**
 * SECURITY REVIEW (22 Dec 2026). Proves company isolation by real effect, and guards it at the database level.
 *   - Row-Level Security blocks cross-tenant read / edit / delete even when an endpoint forgets a tenant filter.
 *   - COVERAGE GUARD: every table with a tenant_id column must have RLS enabled + forced + a policy. A new table
 *     that forgets this fails here, so the isolation net can never silently develop a hole again.
 */
const app = createApp();
type Who = { token: string; id: string; tenant: string };
const api = (m: "get" | "post" | "put" | "delete", path: string, who: Who) =>
  request(app)[m](`/api/v1${path}`).set("X-Tenant", who.tenant).set("Authorization", `Bearer ${who.token}`);
const ok = (r: any) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
async function company(slug: string, email: string): Promise<Who> {
  await request(app).post("/api/v1/public/signup").send({ companyName: slug, slug, name: "Owner", email, password: "password123", seats: 20 });
  const p = await request(app).post("/api/v1/platform/login").send({ email: "owner@eszy.test", password: "platform-pass" });
  const ts = await request(app).get("/api/v1/platform/tenants").set("Authorization", `Bearer ${p.body.accessToken}`);
  await request(app).put(`/api/v1/platform/tenants/${ts.body.find((t: any) => t.slug === slug).id}`).set("Authorization", `Bearer ${p.body.accessToken}`).send({ planCode: "business", status: "active", seats: 20 });
  const l = await request(app).post("/api/v1/auth/login").set("X-Tenant", slug).send({ email, password: "password123" });
  return { token: l.body.accessToken, id: l.body.user.id, tenant: slug };
}
let A: Who, B: Who, bAsset = "", bEvent = "";
beforeAll(async () => {
  A = await company("sec-a", "a@sec.test");
  B = await company("sec-b", "b@sec.test");
  bAsset = ok(await api("post", "/assets", B).send({ name: "B MacBook", serialNumber: "SECRET-B-123" })).id;
  bEvent = ok(await api("post", "/events", B).send({ title: "B meeting", kind: "event", startDate: "2026-12-30", endDate: "2026-12-30" })).id;
});
const bHasAsset = async () => JSON.stringify(ok(await api("get", "/assets", B))).includes("SECRET-B-123");

describe("company isolation holds by real effect", () => {
  it("A never sees B's data in its own lists", async () => {
    expect(JSON.stringify(ok(await api("get", "/assets", A)))).not.toContain("SECRET-B-123");
  });
  it("A cannot delete B's asset by ID", async () => {
    await api("delete", `/assets/${bAsset}`, A);
    expect(await bHasAsset()).toBe(true);
  });
  it("A cannot edit B's asset by ID", async () => {
    await api("put", `/assets/${bAsset}`, A).send({ name: "HACKED", serialNumber: "HACKED" });
    expect(await bHasAsset()).toBe(true);
    expect(JSON.stringify(ok(await api("get", "/assets", B)))).not.toContain("HACKED");
  });
  it("A cannot delete B's event", async () => {
    await api("delete", `/events/${bEvent}`, A);
    expect(JSON.stringify(ok(await api("get", "/calendar?from=2026-12-01&to=2026-12-31", B)))).toContain("B meeting");
  });
});

describe("database guard: every company table has the isolation net", () => {
  it("no tenant_id table is missing RLS, FORCE, or a policy", async () => {
    const { rows } = await pool.query(`
      SELECT c.relname AS table,
             c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
             (SELECT count(*) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r'
        AND EXISTS (SELECT 1 FROM information_schema.columns col WHERE col.table_schema='public' AND col.table_name=c.relname AND col.column_name='tenant_id')
      ORDER BY 1`);
    // Written by the platform console / billing webhooks outside any tenant transaction, so they can't take tenant-RLS
    // (it would block provisioning). Every read of them filters by tenant_id explicitly. Documented exceptions.
    const PLATFORM = new Set(["subscriptions", "subscription_invoices", "tenant_domains", "tenant_features"]);
    const bad = rows.filter((r) => !PLATFORM.has(r.table) && (!r.enabled || !r.forced || Number(r.policies) === 0))
      .map((r) => `${r.table} (enabled=${r.enabled} forced=${r.forced} policies=${r.policies})`);
    expect(bad, `tables missing tenant isolation:\n${bad.join("\n")}`).toEqual([]);
  });
});

describe("CORS only trusts the real domain, not look-alikes", () => {
  const allowed = async (origin: string) =>
    (await request(app).get("/health").set("Origin", origin)).headers["access-control-allow-origin"];
  it("allows the base domain and real subdomains", async () => {
    expect(await allowed("https://eszy.test")).toBe("https://eszy.test");
    expect(await allowed("https://sec-a.eszy.test")).toBe("https://sec-a.eszy.test");
  });
  it("rejects a look-alike domain that merely ends with the base", async () => {
    expect(await allowed("https://noteszy.test")).toBeUndefined();
    expect(await allowed("https://eszy.test.evil.com")).toBeUndefined();
  });
});
