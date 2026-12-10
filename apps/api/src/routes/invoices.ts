import { Router } from "express";
import { z } from "zod";
import { expenseSchema, manualInvoiceSchema, paymentSchema, refundSchema } from "../../../../packages/shared/src/index.ts";
import { can, h, userId } from "../lib/context.ts";
import { requirePerm } from "../lib/auth.ts";
import { requireFeature } from "../lib/tenant.ts";
import { notFound } from "../lib/errors.ts";
import { audit, auditChange, snapshot } from "../lib/audit.ts";
import { getSettings } from "../lib/settings.ts";
import { todayIn } from "../lib/dates.ts";
import { renderPdf } from "../lib/threads.ts";
import { companySettingsSchema, type CompanySettings } from "../../../../packages/shared/src/index.ts";
import { enqueueCompanyEmail } from "../lib/queue.ts";
import { INVOICED } from "../lib/invoiceState.ts";
import { cancelInvoice, correctInvoice, createInvoice, displayStatus, recordPayment, refundInvoice } from "../services/invoices.ts";

export const invoicesRouter = Router();

/** The discount in minor units: a percentage of the lines, or a fixed amount (never more than the lines). */
function discountMinor(b: { lines: { amountMinor: number }[]; discount?: { kind: "percent" | "amount"; value: number } | null }) {
  const total = b.lines.reduce((a, l) => a + l.amountMinor, 0);
  if (!b.discount || b.discount.value <= 0) return 0;
  const v = b.discount.kind === "percent" ? Math.round((total * Math.min(b.discount.value, 100)) / 100) : Math.round(b.discount.value);
  return Math.min(v, total);
}
invoicesRouter.use(requireFeature("projects_billing"));

/**
 * The company logo as image bytes for the PDF: an uploaded logo (a data: URL) or a PNG / JPEG at a web address.
 * Anything else (SVG, unreachable, too big) leaves the invoice without a logo rather than failing.
 */
async function loadLogo(s: CompanySettings): Promise<Uint8Array | null> {
  const url = s.branding.logoUrl?.trim();
  if (!url || !s.invoices.showLogo) return null;
  const data = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(url);
  if (data) return new Uint8Array(Buffer.from(data[2], "base64"));
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !/image\/(png|jpe?g)/i.test(type)) return null;
    const buf = new Uint8Array(await r.arrayBuffer());
    return buf.byteLength <= 2_000_000 ? buf : null;
  } catch { return null; }
}

/**
 * Preview of the invoice PDF with settings that aren't saved yet (Settings › Invoices). Uses the latest real invoice
 * when there is one, otherwise a sample.
 */
invoicesRouter.post("/invoice-preview", requirePerm("settings.manage"), h(async (req, db, res) => {
  const b = z.object({ invoices: z.record(z.any()).optional(), branding: z.record(z.any()).optional(), tax: z.record(z.any()).optional() }).parse(req.body ?? {});
  const saved = await getSettings(db);
  const s = companySettingsSchema.parse({
    ...saved,
    invoices: { ...saved.invoices, ...(b.invoices ?? {}), columns: { ...saved.invoices.columns, ...((b.invoices?.columns as object) ?? {}) } },
    branding: { ...saved.branding, ...(b.branding ?? {}) },
    tax: { ...saved.tax, ...(b.tax ?? {}) },
  });
  const last = (await db.query("SELECT id FROM invoices WHERE status <> 'cancelled' ORDER BY created_at DESC LIMIT 1")).rows[0];
  const f = last ? await loadFull(db, last.id) : {
    inv: { number: `${s.invoices.numberPrefix}0001`, issue_date: todayIn(s.locale.timezone), due_date: todayIn(s.locale.timezone), status: "unpaid", currency: s.locale.currency,
      subtotal_minor: 4_250_00, tax_minor: 0, total_minor: 4_250_00, paid_minor: 0, period_start: null, period_end: null, notes: "" },
    lines: [{ description: "Website design and development\nHome, about and contact pages, responsive", minutes: 6000, amount_minor: 2_500_00 },
      { description: "Monthly maintenance", minutes: 4200, amount_minor: 1_750_00 }],
    taxes: [], client: { name: "Sample Client", legal_name: "Sample Client Pvt Ltd", address: "221B Baker Street, London", country: "GB", email: "accounts@client.example" },
    project: { name: "Sample project" }, payments: [],
  };
  const pdf = await renderPdf("invoice", s, f.inv, f.lines, f.taxes, f.client, f.project, f.payments, await loadLogo(s));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", 'inline; filename="invoice-preview.pdf"');
  res.send(pdf);
}));
const uuid = z.string().uuid();

/** Invoices tab: All, Unpaid, Partially paid, Paid, Due soon, Overdue, Refunded, Cancelled. */
/**
 * Ready to invoice: billable work that has no invoice yet.
 *  - hours: approved, billable hours on hourly (postpaid) client projects, per project, with what they'd come to.
 *    Hours past the client's hour cap aren't billed, so the estimate stops at the cap.
 *  - items: fixed-price milestones, extras and other billing lines with an amount that aren't invoiced yet.
 */
invoicesRouter.get("/billing/ready", requirePerm("invoices.view"), h(async (req, db) => {
  const s = await getSettings(db);
  const today = todayIn(s.locale.timezone);
  const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
  const hours = (await db.query(
    `WITH ent AS (
       SELECT e.project_id, e.minutes, e.date FROM time_entries e
       JOIN sheets sh ON sh.id = e.sheet_id JOIN projects p ON p.id = e.project_id LEFT JOIN activity_types a ON a.id = e.activity_type_id
       WHERE sh.status = 'approved' AND NOT p.is_internal AND p.system_kind IS NULL AND p.type = 'hourly' AND coalesce(p.billing_type, 'postpaid') = 'postpaid'
         AND CASE WHEN e.category IS NOT NULL THEN e.category ELSE coalesce(a.category, 'billable') END = 'billable'
         AND NOT ${INVOICED} AND ($2::date IS NULL OR e.date >= $2) AND ($3::date IS NULL OR e.date <= $3)
     ), billed AS (
       SELECT i.project_id, sum(l.minutes)::int AS minutes FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
       WHERE i.status NOT IN ('cancelled') GROUP BY i.project_id
     )
     SELECT p.id, p.name, p.status, c.id AS client_id, c.name AS client_name, coalesce(p.currency, $1) AS currency, coalesce(p.hourly_rate_minor, 0)::bigint AS rate_minor,
       p.invoice_mode, p.next_billing_date, p.client_cap_minutes, coalesce(b.minutes, 0) AS billed_minutes,
       sum(ent.minutes)::int AS minutes, count(*)::int AS entries, min(ent.date) AS since, max(ent.date) AS until
     FROM ent JOIN projects p ON p.id = ent.project_id JOIN clients c ON c.id = p.client_id LEFT JOIN billed b ON b.project_id = p.id
     GROUP BY p.id, c.id, b.minutes ORDER BY sum(ent.minutes) DESC`, [s.locale.currency, q.from ?? null, q.to ?? null])).rows.map((r: any) => {
    const capLeft = r.client_cap_minutes == null ? null : Math.max(0, r.client_cap_minutes - r.billed_minutes);
    const billable = capLeft == null ? r.minutes : Math.min(r.minutes, capLeft);
    return { ...r, billable_minutes: billable, over_cap_minutes: r.minutes - billable, estimate_minor: Math.round((billable * Number(r.rate_minor)) / 60) };
  });
  const items = (await db.query(
    `SELECT l.id, l.label, l.kind, l.minutes, l.amount_minor, l.due_date, p.id AS project_id, p.name AS project_name, p.type, p.invoice_mode,
       coalesce(p.currency, $1) AS currency, c.name AS client_name, (l.due_date IS NULL OR l.due_date <= $2) AS due
     FROM billing_lines l JOIN projects p ON p.id = l.project_id JOIN clients c ON c.id = p.client_id
     WHERE l.invoice_id IS NULL AND l.amount_minor > 0 AND NOT p.is_internal AND p.system_kind IS NULL AND p.status <> 'cancelled'
       AND (coalesce(p.billing_type, '') <> 'postpaid' OR l.kind = 'extra')
     ORDER BY (l.due_date IS NULL OR l.due_date <= $2) DESC, l.due_date NULLS FIRST, p.name`, [s.locale.currency, today])).rows;
  return { today, hours, items };
}));

invoicesRouter.get("/invoices", requirePerm("invoices.view"), h(async (req, db) => {
  const q = z.object({ tab: z.string().default("all"), projectId: uuid.optional(), clientId: uuid.optional(), search: z.string().optional() }).parse(req.query);
  const s = await getSettings(db);
  const today = todayIn(s.locale.timezone);
  const rows = (await db.query(
    `SELECT i.*, p.name AS project_name, c.name AS client_name, coalesce(p.due_soon_days, $1) AS due_soon_days
     FROM invoices i JOIN projects p ON p.id = i.project_id JOIN clients c ON c.id = i.client_id
     WHERE ($2::uuid IS NULL OR i.project_id = $2) AND ($3::uuid IS NULL OR i.client_id = $3)
       AND ($4::text IS NULL OR i.number ILIKE '%'||$4||'%' OR p.name ILIKE '%'||$4||'%' OR c.name ILIKE '%'||$4||'%')
     ORDER BY i.issue_date DESC, i.number DESC LIMIT 1000`,
    [s.invoices.dueSoonDays, q.projectId ?? null, q.clientId ?? null, q.search ?? null],
  )).rows.map((r) => ({ ...r, display_status: displayStatus(r, today, r.due_soon_days) }));
  const counts: Record<string, number> = { all: rows.length };
  for (const r of rows) {
    counts[r.status] = (counts[r.status] ?? 0) + 1;
    if (["overdue", "due_soon"].includes(r.display_status)) counts[r.display_status] = (counts[r.display_status] ?? 0) + 1;
  }
  const filtered = q.tab === "all" ? rows : rows.filter((r) => (["overdue", "due_soon"].includes(q.tab) ? r.display_status === q.tab : r.status === q.tab));
  const money = can(req, "money.view");
  return { counts, invoices: money ? filtered : filtered.map(({ subtotal_minor, tax_minor, total_minor, paid_minor, ...r }: any) => r) };
}));

/** Pending payments for the Billing Manager: everything with money still to come in, oldest due first. */
invoicesRouter.get("/invoices/pending", requirePerm("payments.record"), h(async (_req, db) => {
  const s = await getSettings(db);
  const today = todayIn(s.locale.timezone);
  const rows = (await db.query(
    `SELECT i.*, p.name AS project_name, c.name AS client_name, coalesce(p.due_soon_days, $1) AS due_soon_days, (i.total_minor - i.paid_minor) AS outstanding_minor
     FROM invoices i JOIN projects p ON p.id = i.project_id JOIN clients c ON c.id = i.client_id
     WHERE i.status IN ('unpaid','partially_paid') ORDER BY i.due_date`,
    [s.invoices.dueSoonDays],
  )).rows;
  return rows.map((r) => ({ ...r, display_status: displayStatus(r, today, r.due_soon_days) }));
}));

async function loadFull(db: any, id: string) {
  const inv = (await db.query("SELECT * FROM invoices WHERE id = $1", [id])).rows[0];
  if (!inv) throw notFound("Invoice not found");
  const [lines, taxes, payments, refund, client, project] = await Promise.all([
    db.query("SELECT * FROM invoice_lines WHERE invoice_id = $1 ORDER BY description", [id]),
    db.query("SELECT * FROM invoice_taxes WHERE invoice_id = $1", [id]),
    db.query("SELECT p.*, u.name AS recorded_by_name FROM payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE p.invoice_id = $1 ORDER BY p.received_on", [id]),
    db.query("SELECT * FROM refunds WHERE invoice_id = $1", [id]),
    db.query("SELECT * FROM clients WHERE id = $1", [inv.client_id]),
    db.query("SELECT id, name, type, billing_type, due_soon_days FROM projects WHERE id = $1", [inv.project_id]),
  ]);
  return { inv, lines: lines.rows, taxes: taxes.rows, payments: payments.rows, refund: refund.rows[0] ?? null, client: client.rows[0], project: project.rows[0] };
}

invoicesRouter.get("/invoices/:id", requirePerm("invoices.view"), h(async (req, db) => {
  const f = await loadFull(db, uuid.parse(req.params.id));
  const s = await getSettings(db);
  const hours = (await db.query(
    `SELECT u.name AS user_name, sum(a.minutes)::int AS minutes FROM time_allocations a JOIN time_entries e ON e.id = a.entry_id JOIN users u ON u.id = e.user_id
     WHERE a.billing_line_id IN (SELECT billing_line_id FROM invoice_lines WHERE invoice_id = $1)
     GROUP BY u.name UNION ALL
     SELECT u.name, sum(e.minutes)::int FROM time_entries e JOIN users u ON u.id = e.user_id WHERE e.invoice_id = $1 GROUP BY u.name`,
    [f.inv.id],
  )).rows;
  return {
    ...f.inv, display_status: displayStatus(f.inv, todayIn(s.locale.timezone), f.project.due_soon_days ?? s.invoices.dueSoonDays),
    lines: f.lines, taxes: f.taxes, payments: f.payments, refund: f.refund, client: f.client, project: f.project, hours,
    corrects: f.inv.corrects_invoice_id ? (await db.query("SELECT id, number FROM invoices WHERE id = $1", [f.inv.corrects_invoice_id])).rows[0] : null,
    correctedBy: (await db.query("SELECT id, number, status FROM invoices WHERE corrects_invoice_id = $1 ORDER BY created_at DESC LIMIT 1", [f.inv.id])).rows[0] ?? null,
  };
}));

invoicesRouter.get("/invoices/:id/pdf", requirePerm("invoices.view"), h(async (req, db, res) => {
  const f = await loadFull(db, uuid.parse(req.params.id));
  const s = await getSettings(db);
  const pdf = await renderPdf("invoice", s, f.inv, f.lines, f.taxes, f.client, f.project, f.payments, await loadLogo(s));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${f.inv.number}.pdf"`);
  res.send(pdf);
}));

invoicesRouter.post("/invoices/:id/send", requirePerm("invoices.manage"), h(async (req, db) => {
  const f = await loadFull(db, uuid.parse(req.params.id));
  const { to } = z.object({ to: z.string().email().optional() }).parse(req.body ?? {});
  const email = to ?? f.client.email;
  if (!email) throw notFound("This client has no email address");
  const s = await getSettings(db);
  const pdf = await renderPdf("invoice", s, f.inv, f.lines, f.taxes, f.client, f.project, f.payments, await loadLogo(s));
  await enqueueCompanyEmail(db, {
    to: email, fromName: s.branding.emailSenderName,
    subject: `Invoice ${f.inv.number} from ${s.branding.displayName}`,
    text: `Hi ${f.client.name},\n\nPlease find invoice ${f.inv.number} attached. It is due on ${f.inv.due_date}.\n\n${s.invoices.footer}`,
    attachments: [{ filename: `${f.inv.number}.pdf`, contentBase64: pdf.toString("base64"), contentType: "application/pdf" }],
  });
  await audit(db, req, "invoice.send", "invoice", f.inv.id, { to: email });
  return { ok: true, sentTo: email };
}));

/** One-off invoice the Billing Manager writes by hand (also used for money received before an invoice exists). */
invoicesRouter.post("/invoices", requirePerm("invoices.manage"), h(async (req, db) => {
  const b = manualInvoiceSchema.parse(req.body);
  const s = await getSettings(db);
  const inv = await createInvoice(db, s, {
    projectId: b.projectId, kind: "manual", issueDate: b.issueDate, dueDays: b.dueDays, notes: b.notes,
    lines: b.lines.map((l) => ({ description: l.description, minutes: l.minutes, amountMinor: l.amountMinor })),
    initialPaymentMinor: b.initialPaymentMinor, createdBy: userId(req),
    discountMinor: discountMinor(b), discountLabel: b.discount?.label ?? "",
    taxMode: b.taxMode, customTaxes: b.taxes, showSignature: b.showSignature ?? null,
  });
  await audit(db, req, "invoice.create", "invoice", inv.id, { number: inv.number });
  return inv;
}));

invoicesRouter.put("/invoices/:id", requirePerm("invoices.manage"), h(async (req, db) => {
  const b = z.object({ dueDate: z.string().optional(), notes: z.string().optional() }).parse(req.body);
  const before = await snapshot(db, "invoices", uuid.parse(req.params.id));
  await db.query("UPDATE invoices SET due_date = coalesce($2::date, due_date), notes = coalesce($3, notes), due_soon_notified_at = CASE WHEN $2 IS NOT NULL THEN NULL ELSE due_soon_notified_at END WHERE id = $1", [
    uuid.parse(req.params.id), b.dueDate ?? null, b.notes ?? null,
  ]);
  await auditChange(db, req, "invoice.update", "invoices", uuid.parse(req.params.id), before);
  return { ok: true };
}));

invoicesRouter.post("/invoices/:id/payments", requirePerm("payments.record"), h(async (req, db) => {
  const b = paymentSchema.parse(req.body);
  const inv = await recordPayment(db, uuid.parse(req.params.id), b, userId(req));
  await audit(db, req, "payment.record", "invoice", inv.id, b);
  return inv;
}));

invoicesRouter.delete("/payments/:id", requirePerm("payments.record"), h(async (req, db) => {
  const p = (await db.query("DELETE FROM payments WHERE id = $1 RETURNING invoice_id, amount_minor", [uuid.parse(req.params.id)])).rows[0];
  if (!p) throw notFound();
  const { refreshStatus } = await import("../services/invoices.ts");
  await refreshStatus(db, p.invoice_id);
  await audit(db, req, "payment.delete", "invoice", p.invoice_id, p);
  return { ok: true };
}));

invoicesRouter.post("/invoices/:id/refund", requirePerm("refunds.manage"), h(async (req, db) => {
  const b = refundSchema.parse(req.body);
  const inv = await refundInvoice(db, uuid.parse(req.params.id), b, userId(req));
  await audit(db, req, "invoice.refund", "invoice", inv.id, b);
  return inv;
}));

invoicesRouter.post("/invoices/:id/cancel", requirePerm("invoices.manage"), h(async (req, db) => {
  const { reason } = z.object({ reason: z.string().min(3, "Say why the invoice is cancelled").max(500) }).parse(req.body ?? {});
  const before = await snapshot(db, "invoices", uuid.parse(req.params.id));
  const inv = await cancelInvoice(db, uuid.parse(req.params.id), reason);
  await auditChange(db, req, "invoice.cancel", "invoices", inv.id, before);
  return inv;
}));

invoicesRouter.post("/invoices/:id/correct", requirePerm("invoices.manage"), h(async (req, db) => {
  const b = z.object({
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), notes: z.string().optional(), dueDays: z.number().int().min(0).optional(),
    lines: z.array(z.object({ description: z.string().min(1), minutes: z.number().int().min(0).default(0), amountMinor: z.number().int().min(0) })).optional(),
  }).parse(req.body);
  const s = await getSettings(db);
  const inv = await correctInvoice(db, s, uuid.parse(req.params.id), b, userId(req));
  await audit(db, req, "invoice.correct", "invoice", inv.id, { replaces: req.params.id, number: inv.number });
  return inv;
}));

// ---------- internal costs ----------
invoicesRouter.get("/expenses", requirePerm("expenses.manage", "money.view"), h(async (req, db) => {
  const q = z.object({ projectId: uuid.optional() }).parse(req.query);
  return (await db.query("SELECT e.*, p.name AS project_name FROM expenses e LEFT JOIN projects p ON p.id = e.project_id WHERE ($1::uuid IS NULL OR e.project_id = $1) ORDER BY e.date DESC LIMIT 500", [q.projectId ?? null])).rows;
}));
invoicesRouter.post("/expenses", requirePerm("expenses.manage"), h(async (req, db) => {
  const b = expenseSchema.parse(req.body);
  return (await db.query("INSERT INTO expenses (tenant_id, project_id, date, description, amount_minor, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [
    req.tenant!.id, b.projectId ?? null, b.date, b.description, b.amountMinor, userId(req),
  ])).rows[0];
}));
invoicesRouter.delete("/expenses/:id", requirePerm("expenses.manage"), h(async (req, db) => {
  await db.query("DELETE FROM expenses WHERE id = $1", [uuid.parse(req.params.id)]);
  return { ok: true };
}));
