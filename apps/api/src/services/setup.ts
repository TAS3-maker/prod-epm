import { isDaily, isWeekly } from "@eszy/shared";
import type { Db } from "@eszy/db";
import { projectInputSchema, type CompanySettings, type ProjectInput, type ProjectSetup } from "@eszy/shared";
import { badRequest, notFound } from "../lib/errors";
import { createProject } from "./projects";
import { invoiceRetainerPeriod } from "./invoices";
import { systemClientId } from "./time";

const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const dom = (d: string) => Number(d.slice(8, 10));
/** The first day of the month after `d` (or `d` itself when it is the 1st). */
const firstOfNextMonth = (d: string) => {
  if (dom(d) === 1) return d;
  const x = new Date(`${d}T00:00:00Z`);
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
};

/**
 * Creates a project from the New project form (the Lead to Payment set-up) by turning its billing terms into eszy's
 * billing engine:
 *  - Hourly: billed in arrears at the rate. Automatic invoices at each cycle close (the start of the next week or month),
 *    or manual. An optional overall cap limits the hours the client pays for; hours past it are logged but not charged.
 *  - Fixed price: one billing line per milestone (hours + price). Automatic: each milestone is invoiced when the project
 *    is saved. Manual: the billing manager invoices each milestone from the project.
 *  - Retainer: a fee every week, month, quarter or year, billed upfront. Automatic: the first fee is invoiced on save and
 *    the project waits in Awaiting payment until it's paid; then a new invoice at the start of each period.
 *  - Employee hour authorization: hours employees can log each week or month, shared by the team or per employee.
 * Internal work is never billed; it gets an activity tag and an optional hours budget for its tasks.
 */
export async function setupProject(db: Db, tenantId: string, settings: CompanySettings, s: ProjectSetup, by: string, today: string, maxProjects?: number | null) {
  const internal = s.kind === "internal";
  const clientId = internal ? await systemClientId(db, tenantId) : s.clientId!;
  const client = (await db.query("SELECT id, name, due_days FROM clients WHERE id = $1", [clientId])).rows[0];
  if (!client) throw notFound("Client not found");
  const name = s.name || (internal ? `New ${s.internalTag || "In-House"} project` : `${client.name} · New project`);
  const track = s.timeTracking;
  const auth = track && s.authEnabled && s.authMinutes ? { minutes: s.authMinutes, period: s.authPeriod } : null;

  const base: Partial<ProjectInput> = {
    clientId, name, description: s.description, sourceId: s.sourceId ?? null, startDate: s.startDate, leadId: s.leadId ?? null,
    pmUserId: by, accountId: internal ? null : s.accountId ?? null, communicationTypeIds: internal ? [] : s.communicationTypeIds, salesUserId: s.salesUserId ?? null, callerUserId: s.callerUserId ?? null, serviceIds: s.serviceIds,
    ndaStatus: s.ndaStatus, ndaSignedOn: s.ndaSignedOn ?? null, msaStatus: s.msaStatus, msaSignedOn: s.msaSignedOn ?? null,
    dueDays: s.dueDays, memberIds: [], tlIds: [], billingLines: [], initialPaymentMinor: 0, allowOfflineHours: true,
    billingCapMinutes: auth?.minutes ?? null, billingPeriod: auth?.period ?? null,
  };
  const extra: Record<string, unknown> = {
    currency: internal ? settings.locale.currency : s.currency, billing_channel: s.channel, marketplace: s.channel === "marketplace" ? s.marketplace : "",
    contract_ref: s.channel === "marketplace" ? s.contractRef : "", invoice_mode: s.invoiceMode, time_tracking: track, auth_scope: s.authScope,
  };
  let input: Partial<ProjectInput>;

  if (internal) {
    input = { ...base, isInternal: true, type: "hourly", billingType: "postpaid", invoicing: "one_time", hourlyRateMinor: 0, ndaStatus: "not_needed", msaStatus: "not_needed" };
    Object.assign(extra, { internal_tag: s.internalTag || "In-House", task_budget_minutes: s.budgetMinutes ?? null, invoice_mode: "manual", billing_channel: "direct" });
  } else if (s.billing === "hourly") {
    // Billed in arrears. "Cycle close" is the first day of the next week (or month): that's when the invoice is created.
    const auto = s.invoiceMode === "auto";
    input = {
      ...base, type: "hourly", billingType: "postpaid", hourlyRateMinor: s.hourlyRateMinor!, invoicing: auto ? "recurring" : "one_time",
      billingPeriod: auth?.period ?? (s.cycle === "week" || s.cycle === "month" ? s.cycle : null),
      // Weekly cycles close on the company's first day of the week, monthly ones on the 1st; "every n days" counts from the start date.
      ...(auto ? { invoiceFrequency: s.cycle as any, invoiceWeekday: isWeekly(s.cycle) ? settings.locale.weekStartsOn : null, invoiceMonthDay: isWeekly(s.cycle) || isDaily(s.cycle) ? null : 1, invoiceStartsOn: s.startDate } : {}),
    };
    extra.client_cap_minutes = s.clientCapMinutes ?? null;
  } else if (s.billing === "fixed") {
    const price = s.milestones.reduce((a, m) => a + m.amountMinor, 0);
    input = {
      ...base, type: "fixed", fixedOption: "milestones", priceMinor: price, invoicing: "one_time",
      billingLines: s.milestones.map((m) => ({ label: m.label, minutes: m.minutes, amountMinor: m.amountMinor, dueDate: null })),
    };
  } else {
    // Retainer: the first fee covers the period starting on the first invoice date.
    const first = s.firstInvoiceOn ?? (isWeekly(s.retainerPeriod) || isDaily(s.retainerPeriod) ? s.startDate : firstOfNextMonth(s.startDate));
    input = { ...base, type: "retainer", invoicing: "recurring" };
    Object.assign(extra, {
      price_minor: s.feeMinor, retainer_kind: s.retainerKind, retainer_minutes: s.retainerKind === "hours" ? s.retainerMinutes ?? null : null,
      invoice_frequency: s.retainerPeriod, invoice_weekday: isWeekly(s.retainerPeriod) ? dow(first) : null,
      invoice_month_day: isWeekly(s.retainerPeriod) || isDaily(s.retainerPeriod) ? null : dom(first) > 28 ? 0 : dom(first), invoice_starts_on: first, next_billing_date: first,
      status: s.invoiceMode === "auto" ? "awaiting_payment" : "active",
    });
  }
  const parsed = projectInputSchema.parse(input);
  if (!internal && s.billing === "fixed" && !parsed.billingLines.length) throw badRequest("Add at least one milestone");
  const out = await createProject(db, tenantId, settings, parsed, by, today, maxProjects, extra);
  // Automatic retainers: the first fee is invoiced now; the project starts once it's paid.
  if (!internal && s.billing === "retainer" && s.invoiceMode === "auto") {
    const p = (await db.query("SELECT * FROM projects WHERE id = $1", [out.project.id])).rows[0];
    out.invoices.push(await invoiceRetainerPeriod(db, settings, p, today, by));
  }
  const project = (await db.query("SELECT * FROM projects WHERE id = $1", [out.project.id])).rows[0];
  return { project, invoices: out.invoices };
}
