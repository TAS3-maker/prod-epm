import express from "express";
import cookieParser from "cookie-parser";
import compression from "compression";
import cors from "cors";
import {
  crossOriginOpenerPolicy,
  crossOriginResourcePolicy,
  originAgentCluster,
  referrerPolicy,
  strictTransportSecurity,
  xContentTypeOptions,
  xDnsPrefetchControl,
  xDownloadOptions,
  xFrameOptions,
  xPermittedCrossDomainPolicies,
  xPoweredBy,
  xXssProtection,
} from "helmet";
import { authRouter } from "./routes/auth.ts";
import { peopleRouter } from "./routes/people.ts";
import { salesRouter } from "./routes/sales.ts";
import { projectsRouter } from "./routes/projects.ts";
import { timeRouter } from "./routes/time.ts";
import { invoicesRouter } from "./routes/invoices.ts";
import { reportsRouter } from "./routes/reports.ts";
import { dataRouter } from "./routes/data.ts";
import { workspaceRouter } from "./routes/workspace.ts";
import { reportingRouter } from "./routes/reporting.ts";
import { epmRouter } from "./routes/epm.ts";
import { assistantRouter } from "./routes/assistant.ts";
import { registerSelf } from "./lib/selfCall.ts";
import { consoleRouter, publicRouter, subscriptionRouter, webhookRouter } from "./routes/platform.ts";
import { authenticate } from "./lib/auth.ts";
import { enforceTenantState, resolveTenant, tenantRateLimit } from "./lib/tenant.ts";
import { errorHandler, notFound } from "./lib/errors.ts";
import { env } from "./lib/env.ts";
import { pool } from "./lib/context.ts";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(
    crossOriginOpenerPolicy(),
    crossOriginResourcePolicy(),
    originAgentCluster(),
    referrerPolicy(),
    strictTransportSecurity(),
    xContentTypeOptions(),
    xDnsPrefetchControl(),
    xDownloadOptions(),
    xFrameOptions(),
    xPermittedCrossDomainPolicies(),
    xPoweredBy(),
    xXssProtection(),
  );
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const host = new URL(origin).hostname;
      // Exact base domain, a real subdomain (<slug>.base), or localhost — NOT a look-alike like "noteszy.com".
      const okHost = host === env.BASE_DOMAIN || host.endsWith(`.${env.BASE_DOMAIN}`) || host === "localhost" || host.endsWith(".localhost");
      cb(null, okHost);
    },
    credentials: true,
  }));

  app.get("/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  });

  // Webhooks need the raw body for signature checks, so they come before the JSON parser.
  app.use("/api/v1/webhooks", webhookRouter);
  // Lists like projects and clients are a few MB of JSON; gzip cuts them about 10x.
  app.use(compression());
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  app.use("/api/v1/public", publicRouter);
  app.use("/api/v1/platform", consoleRouter);

  // Everything below belongs to one company, found from the subdomain.
  const company = express.Router();
  company.use(resolveTenant, tenantRateLimit, enforceTenantState);
  company.use("/auth", authRouter);
  company.use(authenticate);
  company.use(subscriptionRouter, peopleRouter, salesRouter, projectsRouter, timeRouter, invoicesRouter, reportsRouter, dataRouter, workspaceRouter, reportingRouter, epmRouter, assistantRouter);
  app.use("/api/v1", company);

  app.use((_req, _res, next) => next(notFound("No such endpoint")));
  app.use(errorHandler);
  registerSelf(app);
  return app;
}

export default createApp();
