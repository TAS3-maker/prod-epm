import { Redis } from "ioredis";
import { env } from "./env.ts";
import { logger } from "./logger.ts";

export const redis: Redis | null = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false, enableOfflineQueue: true })
  : null;
redis?.on("error", (e) => logger.warn({ err: e.message }, "redis error"));
