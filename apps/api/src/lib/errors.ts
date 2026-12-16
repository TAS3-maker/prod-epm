import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "./logger.ts";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code = "error", public details?: unknown) {
    super(message);
  }
}
/** Several fields are wrong at once: answered like a schema error, so the form shows each message on its field. */
export class FieldErrors extends Error {
  constructor(public fields: Record<string, string>) { super("Some fields need fixing"); }
}
/** Throws when the checks found anything; `only` limits it to the fields this request changes. */
export function check(errors: Record<string, string>, only?: string[]) {
  const hit = Object.fromEntries(Object.entries(errors).filter(([k]) => !only || only.includes(k)));
  if (Object.keys(hit).length) throw new FieldErrors(hit);
}
export const badRequest = (m: string, details?: unknown) => new HttpError(400, m, "bad_request", details);
export const unauthorized = (m = "Sign in to continue") => new HttpError(401, m, "unauthorized");
export const forbidden = (m = "You don't have permission to do this") => new HttpError(403, m, "forbidden");
export const notFound = (m = "Not found") => new HttpError(404, m, "not_found");
export const conflict = (m: string, details?: unknown) => new HttpError(409, m, "conflict", details);

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { code: "validation", message: "Some fields need fixing", fields: err.flatten().fieldErrors } });
  }
  if (err instanceof FieldErrors) {
    return res.status(400).json({ error: { code: "validation", message: err.message, fields: Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k, [v]])) } });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  const pgErr = err as { code?: string; detail?: string; constraint?: string };
  if (pgErr?.code === "23505") return res.status(409).json({ error: { code: "duplicate", message: "This already exists", details: pgErr.constraint } });
  if (pgErr?.code === "23503") return res.status(409).json({ error: { code: "in_use", message: "This is linked to other records", details: pgErr.constraint } });
  // The database's own limit for Account Managers: a write outside their accounts.
  if (pgErr?.code === "42501") return res.status(403).json({ error: { code: "forbidden", message: "That's outside the clients and projects you handle" } });
  if (pgErr?.code === "23514") return res.status(400).json({ error: { code: "invalid", message: "Some values are not allowed", details: pgErr.constraint } });
  logger.error({ err }, "unhandled error");
  res.status(500).json({ error: { code: "server_error", message: "Something went wrong on our side" } });
}
