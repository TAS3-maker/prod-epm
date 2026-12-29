import { isDaily, isWeekly } from "../../../../packages/shared/src/index.ts";
import type { Db } from "../../../../packages/db/src/index.ts";
import { projectInputSchema, type CompanySettings, type ProjectInput, type ProjectSetup } from "../../../../packages/shared/src/index.ts";
import { badRequest, notFound } from "../lib/errors.ts";
import { createProject } from "./projects.ts";
import { invoiceRetainerPeriod, runProjectBilling } from "./invoices.ts";
import { systemClientId } from "./time.ts";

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
    // Soft caps log over-cap hours as non-billable; hard caps block logging past the cap. Internal work has no cap.
    cap_mode: internal ? "soft" : s.capMode,
  };
  let input: Partial<ProjectInput>;

  if (internal) {
    input = { ...base, isInternal: true, type: "hourly", billingType: "postpaid", invoicing: "one_time", hourlyRateMinor: 0, ndaStatus: "not_needed", msaStatus: "not_needed" };
    Object.assign(extra, { internal_tag: s.internalTag || "In-House", task_budget_minutes: s.budgetMinutes ?? null, invoice_mode: "manual", billing_channel: "direct" });
  } else if (s.billing === "hourly") {
    // Without a client hour cap, the project's hours for tasks are set here (with a cap, the cap is the hours).
    extra.task_budget_minutes = s.clientCapMinutes ? null : s.budgetMinutes ?? null;
    // Billed in arrears. "Cycle close" is the first day of the next week (or month): that's when the invoice is created.
    const auto = s.invoiceMode === "auto";
    input = {
      ...base, type: "hourly", billingType: "postpaid", hourlyRateMinor: s.hourlyRateMinor!, invoicing: auto ? "recurring" : "one_time",
      billingPeriod: auth?.period ?? (s.cycle === "week" || s.cycle === "month" ? s.cycle : null),
      // Weekly cycles close on the company's first day of the week, monthly ones on the 1st; "every n days" counts from the start date.
      // The first invoice date sets which weekday (weekly) or day of the month (monthly) each cycle closes on.
      ...(auto ? (() => {
        const first = s.firstInvoiceOn ?? (isWeekly(s.cycle) || isDaily(s.cycle) ? s.startDate : firstOfNextMonth(s.startDate));
        return { invoiceFrequency: s.cycle as any, invoiceWeekday: isWeekly(s.cycle) ? dow(first) : null, invoiceMonthDay: isWeekly(s.cycle) || isDaily(s.cycle) ? null : dom(first) > 28 ? 0 : dom(first), invoiceStartsOn: first };
      })() : {}),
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


/**
 * Saves the Edit project form (the same form as New project). Everything can change until the project has invoices;
 * after that its pricing (hourly, fixed or retainer) and currency stay as they are, and invoiced milestones can't be
 * changed or removed. Automatic fixed-price projects invoice new priced milestones straight away.
 */
export async function updateProjectSetup(db: Db, settings: CompanySettings, p: any, s: ProjectSetup, by: string, today: string) {
  const internal = s.kind === "internal";
  const invoiced = Number((await db.query("SELECT count(*)::int AS n FROM invoices WHERE project_id = $1 AND status <> 'cancelled'", [p.id])).rows[0].n);
  const current = p.type === "fixed" ? "fixed" : p.type === "retainer" ? "retainer" : "hourly";
  if (invoiced && !internal && s.billing !== current) throw badRequest(`This project already has invoices, so its pricing stays ${current === "fixed" ? "fixed price" : current}.`);
  if (invoiced && !internal && p.currency && s.currency !== p.currency) throw badRequest(`This project already has invoices in ${p.currency}, so its currency can't change.`);
  if (invoiced && internal !== !!p.is_internal) throw badRequest("This project already has invoices, so it can't switch between client and internal work.");
  const clientId = internal ? await systemClientId(db, p.tenant_id) : s.clientId!;
  const track = s.timeTracking;
  const auth = track && s.authEnabled && s.authMinutes ? { minutes: s.authMinutes, period: s.authPeriod } : null;
  const set: Record<string, unknown> = {
    client_id: clientId, name: s.name, description: s.description, source_id: internal ? null : s.sourceId ?? null,
    account_id: internal ? null : s.accountId ?? null, communication_type_ids: internal ? [] : s.communicationTypeIds,
    start_date: s.startDate, is_internal: internal, time_tracking: track, auth_scope: s.authScope,
    billing_cap_minutes: auth?.minutes ?? null, billing_period: auth?.period ?? null,
    cap_mode: internal ? "soft" : s.capMode,
  };
  if (internal) Object.assign(set, { internal_tag: s.internalTag || "In-House", task_budget_minutes: s.budgetMinutes ?? null, hourly_rate_minor: 0, invoice_mode: "manual" });
  else {
    Object.assign(set, {
      nda_status: s.ndaStatus, nda_signed_on: s.ndaStatus === "signed" ? s.ndaSignedOn ?? today : null,
      msa_status: s.msaStatus, msa_signed_on: s.msaStatus === "signed" ? s.msaSignedOn ?? today : null,
      currency: s.currency, billing_channel: s.channel, marketplace: s.channel === "marketplace" ? s.marketplace : "",
      contract_ref: s.channel === "marketplace" ? s.contractRef : "", invoice_mode: s.invoiceMode, due_days: s.dueDays,
    });
    const auto = s.invoiceMode === "auto";
    if (s.billing === "hourly") set.task_budget_minutes = s.clientCapMinutes ? null : s.budgetMinutes ?? null;
    if (s.billing === "hourly") {
      const changed = p.invoice_frequency !== s.cycle;
      const first = auto ? (s.firstInvoiceOn ?? p.invoice_starts_on ?? (isWeekly(s.cycle) || isDaily(s.cycle) ? s.startDate : firstOfNextMonth(s.startDate))) : null;
      Object.assign(set, {
        type: "hourly", billing_type: "postpaid", fixed_option: null, hourly_rate_minor: s.hourlyRateMinor, client_cap_minutes: s.clientCapMinutes ?? null,
        invoicing: auto ? "recurring" : "one_time", invoice_frequency: auto ? s.cycle : null,
        invoice_weekday: auto && isWeekly(s.cycle) ? dow(first!) : null,
        invoice_month_day: auto && !isWeekly(s.cycle) && !isDaily(s.cycle) ? (dom(first!) > 28 ? 0 : dom(first!)) : null,
        invoice_starts_on: first,
        ...(changed || !auto ? { next_billing_date: null } : {}),
      });
    } else if (s.billing === "fixed") {
      Object.assign(set, { type: "fixed", billing_type: null, fixed_option: "milestones", invoicing: "one_time", invoice_frequency: null, next_billing_date: null });
    } else {
      const first = s.firstInvoiceOn ?? p.invoice_starts_on ?? s.startDate;
      Object.assign(set, {
        type: "retainer", billing_type: null, fixed_option: null, invoicing: "recurring", price_minor: s.feeMinor, retainer_kind: s.retainerKind,
        retainer_minutes: s.retainerKind === "hours" ? s.retainerMinutes ?? null : null, invoice_frequency: s.retainerPeriod,
        invoice_weekday: isWeekly(s.retainerPeriod) ? dow(first) : null,
        invoice_month_day: isWeekly(s.retainerPeriod) || isDaily(s.retainerPeriod) ? null : dom(first) > 28 ? 0 : dom(first),
        invoice_starts_on: first, ...(p.invoice_frequency !== s.retainerPeriod || !p.next_billing_date ? { next_billing_date: first } : {}),
      });
    }
  }
  const cols = Object.keys(set);
  await db.query(`UPDATE projects SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE id = $1`, [p.id, ...cols.map((c) => set[c])]);

  // Fixed price: keep the milestones in step with the form. Invoiced ones stay as they are.
  if (!internal && s.billing === "fixed") {
    const lines = (await db.query("SELECT * FROM billing_lines WHERE project_id = $1 AND kind = 'plan' ORDER BY position", [p.id])).rows;
    const keep = new Set(s.milestones.map((m) => m.id).filter(Boolean));
    for (const l of lines) {
      if (keep.has(l.id)) continue;
      if (l.invoice_id) throw badRequest(`“${l.label}” is already invoiced, so it can't be removed.`);
      await db.query("DELETE FROM time_allocations WHERE billing_line_id = $1", [l.id]);
      await db.query("DELETE FROM billing_lines WHERE id = $1", [l.id]);
    }
    let pos = 0;
    for (const m of s.milestones) {
      pos++;
      const old = m.id ? lines.find((l) => l.id === m.id) : null;
      if (old) {
        if (old.invoice_id && (old.amount_minor !== m.amountMinor || old.label !== m.label)) throw badRequest(`“${old.label}” is already invoiced, so its name and price can't change.`);
        await db.query("UPDATE billing_lines SET label = $2, minutes = $3, amount_minor = $4, position = $5 WHERE id = $1", [old.id, m.label, m.minutes, m.amountMinor, pos]);
      } else {
        await db.query("INSERT INTO billing_lines (tenant_id, project_id, position, label, minutes, amount_minor, kind, created_by) VALUES ($1,$2,$3,$4,$5,$6,'plan',$7)", [p.tenant_id, p.id, pos, m.label, m.minutes, m.amountMinor, by]);
      }
    }
    await db.query("UPDATE projects SET price_minor = (SELECT coalesce(sum(amount_minor),0) FROM billing_lines WHERE project_id = $1 AND kind = 'plan') WHERE id = $1", [p.id]);
  }
  const invoices = !internal && s.invoiceMode === "auto" && s.billing !== "hourly" ? await runProjectBilling(db, settings, p.id, today, by) : [];
  const project = (await db.query("SELECT * FROM projects WHERE id = $1", [p.id])).rows[0];
  return { project, invoices };
}
