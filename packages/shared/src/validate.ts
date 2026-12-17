/**
 * Form checks for leads, clients and new projects. The app runs them before saving, so every field shows what's wrong
 * at once; the server checks the same rules again (see schemas.ts). Each function returns field → message, empty if fine.
 */
import { TAX_ID, countryName } from "./countries.ts";
import { frequencySpan } from "./schedule.ts";

export type Errors = Record<string, string>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[\d\s\-().]{6,20}$/;
const WEBSITE = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i;
const digits = (v: string) => v.replace(/\D/g, "").length;
const blank = (v: unknown) => v == null || (typeof v === "string" && !v.trim());

export const isEmail = (v: string) => EMAIL.test(v.trim());
export const isPhone = (v: string) => PHONE.test(v.trim()) && digits(v) >= 7 && digits(v) <= 15;
export const isWebsite = (v: string) => WEBSITE.test(v.trim());

function contact(e: Errors, v: { email?: string; phone?: string; website?: string }) {
  if (v.email?.trim() && !isEmail(v.email)) e.email = "Enter a valid email address, e.g. name@company.com";
  if (v.phone?.trim() && !isPhone(v.phone)) e.phone = "Enter a valid phone number with 7–15 digits, e.g. +91 98765 43210";
  if (v.website?.trim() && !isWebsite(v.website)) e.website = "Enter a valid website, e.g. company.com";
}

/** A tax ID that doesn't match the country's format, e.g. a GSTIN that isn't 15 characters. */
export function taxIdError(country: string | null | undefined, value: string | null | undefined): string | null {
  const t = TAX_ID[(country ?? "").toUpperCase()];
  if (!value?.trim() || !t?.re) return null;
  const v = value.toUpperCase().replace(/[\s.\-]/g, "");
  return t.re.test(v) ? null : `Enter a valid ${countryName(country)} ${t.label}: ${t.format}, e.g. ${t.example}`;
}

export interface LeadFields {
  title?: string; contactName?: string; company?: string; email?: string; phone?: string; website?: string;
  sourceId?: string | null; source?: string; estimatedValueMinor?: number | null; budgetCurrency?: string; nextFollowUpAt?: string | null; notes?: string;
  /** An existing client the lead is for: their contact details are already on file. */
  clientId?: string | null;
}
export function validateLead(v: LeadFields, opts: { isNew: boolean; now?: Date } = { isNew: true }): Errors {
  const e: Errors = {};
  if (blank(v.contactName) && blank(v.company)) e.contactName = "Enter the contact's name or the company";
  if ((v.contactName ?? "").trim().length > 120) e.contactName = "Keep the name under 120 characters";
  if ((v.company ?? "").trim().length > 160) e.company = "Keep the company under 160 characters";
  if (blank(v.email) && blank(v.phone) && !v.clientId) e.email = "Enter an email or a phone number";
  contact(e, v);
  if (opts.isNew && !v.sourceId && blank(v.source)) e.sourceId = "Pick where the lead came from";
  if ((v.title ?? "").trim().length > 200) e.title = "Keep the title under 200 characters";
  if (v.estimatedValueMinor != null && v.estimatedValueMinor < 0) e.estimatedValueMinor = "The budget can't be negative";
  if (v.estimatedValueMinor && !/^[A-Z]{3}$/.test((v.budgetCurrency ?? "").toUpperCase())) e.estimatedValueMinor = "Pick the budget currency";
  if (opts.isNew && v.nextFollowUpAt && new Date(v.nextFollowUpAt).getTime() < (opts.now ?? new Date()).getTime() - 60_000) e.nextFollowUpAt = "Pick a time in the future";
  return e;
}

export interface CallFields { outcome?: string; notes?: string; nextFollowUpAt?: string | null }
export function validateCall(v: CallFields, now = new Date()): Errors {
  const e: Errors = {};
  if (v.outcome === "follow_up" && !v.nextFollowUpAt) e.nextFollowUpAt = "Pick when to call back";
  if (v.nextFollowUpAt && new Date(v.nextFollowUpAt).getTime() < now.getTime() - 60_000) e.nextFollowUpAt = "Pick a time in the future";
  if (v.outcome === "not_interested" && blank(v.notes)) e.notes = "Add a short note on why they're not interested";
  return e;
}

export interface ClientFields {
  name?: string; country?: string; contactName?: string; email?: string; phone?: string; website?: string;
  legalName?: string; taxId?: string; taxNotRegistered?: boolean; dueDays?: number | null;
}
export function validateClient(v: ClientFields): Errors {
  const e: Errors = {};
  if (blank(v.name)) e.name = "Enter the client's name";
  else if (v.name!.trim().length > 160) e.name = "Keep the name under 160 characters";
  if (!v.country) e.country = "Pick the client's country";
  if ((v.legalName ?? "").trim().length > 200) e.legalName = "Keep the legal name under 200 characters";
  contact(e, v);
  if (!v.taxNotRegistered) { const t = taxIdError(v.country, v.taxId); if (t) e.taxId = t; }
  if (v.dueDays != null && (!Number.isInteger(v.dueDays) || v.dueDays < 0 || v.dueDays > 365)) e.dueDays = "Use 0 to 365 days";
  return e;
}

export interface MilestoneFields { label: string; minutes: number; amountMinor: number }
export function validateMilestone(m: { label?: string; minutes?: number | null; amountMinor?: number | null }, others: MilestoneFields[] = []): Errors {
  const e: Errors = {};
  if (blank(m.label)) e.label = "Name the milestone";
  else if (others.some((o) => o.label.trim().toLowerCase() === m.label!.trim().toLowerCase())) e.label = "There's already a milestone with this name";
  if (!m.minutes || m.minutes < 15) e.minutes = "Enter at least 0.25 hours";
  else if (m.minutes > 10_000 * 60) e.minutes = "That's more than 10,000 hours";
  if (m.amountMinor == null || m.amountMinor < 0) e.amountMinor = "Enter a price (0 for no charge)";
  return e;
}

export interface ProjectSetupFields {
  kind: "client" | "internal"; clientId?: string | null; name?: string; startDate?: string; description?: string;
  ndaStatus?: string; ndaSignedOn?: string | null; msaStatus?: string; msaSignedOn?: string | null; budgetMinutes?: number | null;
  billing?: "hourly" | "fixed" | "retainer"; currency?: string; channel?: string; marketplace?: string; invoiceMode?: string; dueDays?: number | null;
  hourlyRateMinor?: number | null; cycle?: string; clientCapMinutes?: number | null; capOn?: boolean;
  milestones?: MilestoneFields[]; retainerKind?: string; feeMinor?: number | null; retainerPeriod?: string; firstInvoiceOn?: string | null; retainerMinutes?: number | null;
  timeTracking?: boolean; authEnabled?: boolean; authPeriod?: string; authScope?: string; authMinutes?: number | null;
}
export function validateProjectSetup(v: ProjectSetupFields): Errors {
  const e: Errors = {};
  const client = v.kind === "client";
  if (blank(v.name)) e.name = "Enter the project name";
  else if (v.name!.trim().length > 160) e.name = "Keep the name under 160 characters";
  if (!v.startDate || !/^\d{4}-\d{2}-\d{2}$/.test(v.startDate)) e.startDate = "Pick the start date";
  if (v.budgetMinutes != null && v.budgetMinutes < 0) e.budgetMinutes = "The budget can't be negative";
  if (!client) return e;
  if (!v.clientId) e.clientId = "Pick the client";
  if (v.ndaStatus === "signed" && !v.ndaSignedOn) e.ndaSignedOn = "Enter when the NDA was signed";
  if (v.msaStatus === "signed" && !v.msaSignedOn) e.msaSignedOn = "Enter when the MSA was signed";
  if (!/^[A-Z]{3}$/.test(v.currency ?? "")) e.currency = "Pick a currency";
  if (v.channel !== "direct" && v.channel !== "marketplace") e.channel = "Pick the billing channel";
  else if (v.channel === "marketplace" && blank(v.marketplace)) e.marketplace = "Pick the marketplace";
  if (v.dueDays == null || v.dueDays < 0 || v.dueDays > 365) e.dueDays = "Use 0 to 365 days";
  if (v.billing === "hourly") {
    if (!v.hourlyRateMinor || v.hourlyRateMinor <= 0) e.hourlyRateMinor = "Enter the client's hourly rate";
    if (!frequencySpan(v.cycle)) e.cycle = "Pick a billing cycle: every 1–365 days, 1–52 weeks or 1–24 months";
    if (v.capOn && (!v.clientCapMinutes || v.clientCapMinutes < 15)) e.clientCapMinutes = "Enter the billable hours, or turn the cap off";
  }
  if (v.billing === "fixed") {
    const ms = v.milestones ?? [];
    if (!ms.length) e.milestones = "Add at least one milestone with its hours and price";
    else if (!ms.some((m) => m.amountMinor > 0)) e.milestones = "At least one milestone needs a price";
  }
  if (v.billing === "retainer") {
    if (!v.feeMinor || v.feeMinor <= 0) e.feeMinor = "Enter the retainer fee";
    if (!frequencySpan(v.retainerPeriod)) e.retainerPeriod = "Pick how often the fee is billed";
    if (v.retainerKind === "hours" && (!v.retainerMinutes || v.retainerMinutes < 15)) e.retainerMinutes = "Enter the hours the fee covers each period";
    if (v.firstInvoiceOn && v.startDate && v.firstInvoiceOn < v.startDate) e.firstInvoiceOn = "The first invoice can't be before the start date";
  }
  if (v.timeTracking && v.authEnabled) {
    const max = v.authPeriod === "month" ? 744 * 60 : 168 * 60;
    if (!v.authMinutes || v.authMinutes < 15) e.authMinutes = "Enter how many hours employees can log, or turn authorization off";
    else if (v.authScope === "per_employee" && v.authMinutes > max) e.authMinutes = `One person can't work more than ${max / 60} hours a ${v.authPeriod === "month" ? "month" : "week"}`;
  }
  return e;
}
