import nodemailer from "nodemailer";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { withTenant } from "../../../../packages/db/src/index.ts";
import type { CompanySettings } from "../../../../packages/shared/src/index.ts";
import { env } from "./env.ts";
import { logger } from "./logger.ts";
import type { EmailJob } from "./queue.ts";

let smtp: nodemailer.Transporter | null = null;
let ses: SESv2Client | null = null;
/** One connection per company mailbox, rebuilt when its settings change. */
const companyTransports = new Map<string, { key: string; t: nodemailer.Transporter }>();

type MailCfg = CompanySettings["email"];

/** A nodemailer transport for a company's own SMTP server. */
export function smtpTransport(c: MailCfg) {
  return nodemailer.createTransport({
    host: c.host, port: c.port,
    secure: c.security === "ssl",
    requireTLS: c.security === "starttls",
    ignoreTLS: c.security === "none",
    auth: c.username ? { user: c.username, pass: c.password } : undefined,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
}
export const usesOwnMailbox = (c: MailCfg | undefined): c is MailCfg => !!c && c.mode === "smtp" && !!c.host && !!c.fromEmail;

function defaultTransport() {
  if (!smtp) {
    if (env.MAIL_TRANSPORT === "smtp") smtp = nodemailer.createTransport(env.SMTP_URL);
    else {
      ses ??= new SESv2Client({ region: env.AWS_REGION });
      smtp = nodemailer.createTransport({ SES: { sesClient: ses, SendEmailCommand } } as any);
    }
  }
  return smtp;
}

/** The company's mail settings (password decrypted), read in the worker. */
async function companyMail(tenantId: string): Promise<{ mail: MailCfg; senderName: string } | null> {
  const { pool } = await import("./context.ts");
  const { getSettings } = await import("./settings.ts");
  return withTenant(pool, tenantId, async (db) => {
    const s = await getSettings(db);
    return { mail: s.email, senderName: s.branding.emailSenderName || s.branding.displayName || "" };
  });
}

/** Sends one email through the company's own mailbox when set, else eszy's (SES, SMTP, or the log). Called by the worker. */
export async function sendEmail(job: EmailJob) {
  const attachments = job.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.contentBase64, "base64"), contentType: a.contentType }));
  const co = job.tenantId ? await companyMail(job.tenantId) : null;
  if (co && usesOwnMailbox(co.mail)) {
    const c = co.mail;
    const key = JSON.stringify([c.host, c.port, c.security, c.username, c.password]);
    let entry = companyTransports.get(job.tenantId!);
    if (!entry || entry.key !== key) { entry?.t.close(); entry = { key, t: smtpTransport(c) }; companyTransports.set(job.tenantId!, entry); }
    const name = c.fromName || job.fromName || co.senderName;
    await entry.t.sendMail({
      from: name ? { name, address: c.fromEmail } : c.fromEmail, replyTo: c.replyTo || undefined,
      to: job.to, subject: job.subject, text: job.text, html: job.html, attachments,
    });
    return;
  }
  const from = job.fromName ? `${job.fromName} <${env.MAIL_FROM.match(/<(.+)>/)?.[1] ?? env.MAIL_FROM}>` : env.MAIL_FROM;
  if (env.MAIL_TRANSPORT === "log") {
    logger.info({ to: job.to, subject: job.subject, text: job.text.slice(0, 500), attachments: job.attachments?.map((a) => a.filename) }, "email (log transport)");
    return;
  }
  await defaultTransport().sendMail({ from, to: job.to, subject: job.subject, text: job.text, html: job.html, attachments });
}
