import type { Request } from "express";
import { redis } from "./redis.ts";
import { HttpError } from "./errors.ts";

/**
 * Slows down password guessing. Counts recent failed sign-ins per account and per IP; after a threshold it refuses
 * further attempts for a cooldown, so a public login page can't be brute-forced with a list of emails. Fails open if
 * Redis is down (never locks a real user out because of an outage). Successful sign-ins clear the counters.
 */
const WINDOW_S = 15 * 60; // 15 minutes
// Per account: strict (stops guessing one known email). Per IP: lenient, because many staff can share one office/tunnel
// IP, so it only catches a wide spray across many accounts — it shouldn't lock a whole office out for one typo.
const ACCT_MAX = 10;
const IP_MAX = 60;
const clientIp = (req: Request) => (req.ip || req.socket.remoteAddress || "unknown").replace(/[^\w.:]/g, "");
const guards = (req: Request, account: string): [string, number][] => [
  [`login:acct:${account.toLowerCase()}`, ACCT_MAX],
  [`login:ip:${clientIp(req)}`, IP_MAX],
];

/** Call before checking the password. Throws 429 if this account or IP is in cooldown. */
export async function guardLogin(req: Request, account: string) {
  if (!redis) return;
  try {
    const g = guards(req, account);
    const counts = await redis.mget(...g.map(([k]) => k));
    if (counts.some((c, i) => Number(c) >= g[i][1])) {
      throw new HttpError(429, "Too many sign-in attempts. Wait 15 minutes and try again, or reset your password.", "too_many_logins");
    }
  } catch (e) {
    if (e instanceof HttpError) throw e; // the lockout itself
    /* Redis read failed — let the sign-in proceed */
  }
}
/** Call after a wrong password. */
export async function recordLoginFail(req: Request, account: string) {
  if (!redis) return;
  try {
    for (const [k] of guards(req, account)) {
      const n = await redis.incr(k);
      if (n === 1) await redis.expire(k, WINDOW_S);
    }
  } catch { /* best effort */ }
}
/** Call after a correct password. */
export async function clearLoginFails(req: Request, account: string) {
  if (!redis) return;
  try { await redis.del(...guards(req, account).map(([k]) => k)); } catch { /* best effort */ }
}
