import { isFrequency } from "./schedule.ts";
import { z } from "zod";

const id = z.string().uuid();
/** Text that must be filled in (spaces alone don't count). */
const required = (label: string) => z.string().trim().min(1, `${label} is required`);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Optional email, phone and website: empty is fine, anything else must look right. */
const optEmail = z.string().trim().refine((v) => !v || EMAIL.test(v), "Enter a valid email address, e.g. name@company.com").default("");
const optPhone = z.string().trim().refine((v) => !v || /^\+?[\d\s\-().]{6,20}$/.test(v), "Enter a valid phone number: digits, spaces and + - ( ) only").default("");
const optWebsite = z.string().trim().refine((v) => !v || /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(v), "Enter a valid website, e.g. company.com").default("");
const email = z.string().trim().min(1, "Email is required").refine((v) => EMAIL.test(v), "Enter a valid email address, e.g. name@company.com");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const money = z.number().int().min(0); // minor units (cents/paise)
const minutes = z.number().int().min(0);

export const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
export const signupSchema = z.object({
  companyName: z.string().min(2).max(80),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/, "Letters, numbers and hyphens, 3 to 30 characters"),
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  planCode: z.string().default("growth"),
  interval: z.enum(["month", "year"]).default("month"),
  seats: z.number().int().min(1).default(5),
  country: z.string().default("IN"),
  currency: z.string().length(3).default("INR"),
});

export const userInputSchema = z.object({
  name: required("Name").pipe(z.string().max(120, "Name is too long")),
  email,
  roleIds: z.array(id).default([]),
  teamId: id.nullable().optional(),
  phone: optPhone,
  joinedOn: date.nullable().optional(),
  departmentId: id.nullable().optional(),
  address: z.string().optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: optPhone.optional(),
  dateOfBirth: date.nullable().optional(),
  probationEndsOn: date.nullable().optional(),
  noticeStartsOn: date.nullable().optional(),
  lastWorkingDay: date.nullable().optional(),
  costPerHourMinor: money.nullable().optional(),
  status: z.enum(["active", "invited", "disabled"]).optional(),
  employeeCode: z.string().max(40).optional(),
  designation: z.string().max(80).optional(),
  employmentStatus: z.enum(["provisional", "appointed", "notice", "inactive"]).optional(),
  inactiveFrom: date.nullable().optional(),
  reportingManagerId: id.nullable().optional(),
  /** For an Account Manager: the clients, projects, teams and departments they handle. Replaces what was there. */
  accountAccess: z.object({ clientIds: z.array(id).default([]), projectIds: z.array(id).default([]), teamIds: z.array(id).default([]), departmentIds: z.array(id).default([]) }).optional(),
  /** Set a password straight away instead of sending an invite. */
  password: z.string().min(8, "Password must be at least 8 characters").optional(),
});

export const leadInputSchema = z.object({
  /** Set for a lead from an existing client; null or left out for a new one (the client is made once it's won). */
  clientId: id.nullable().optional(),
  /** A short name for the opportunity. Left empty, it becomes "Company · first service". */
  title: z.string().trim().max(200, "Title is too long").default(""),
  contactName: z.string().trim().default(""),
  email: optEmail,
  phone: optPhone,
  company: z.string().trim().default(""),
  country: z.string().trim().max(60).default(""),
  /** Free text, kept for old leads and imports. New leads pick sourceId from the shared source list. */
  source: z.string().default(""),
  sourceId: id.nullable().optional(),
  sourceDetail: z.string().trim().max(300).default(""),
  direction: z.enum(["inbound", "outbound"]).default("inbound"),
  externalRef: z.string().trim().max(300).default(""),
  website: optWebsite,
  industryId: id.nullable().optional(),
  serviceIds: z.array(id).default([]),
  notes: z.string().default(""),
  estimatedValueMinor: z.number().int().min(0, "Estimated value can't be negative").nullable().optional(),
  budgetCurrency: z.string().trim().max(3).default(""),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  consent: z.boolean().default(false),
  callerId: id.nullable().optional(),
  nextFollowUpAt: z.string().nullable().optional(),
});
/** A new lead needs three things: a name, one way to reach them, and where it came from. */
export const leadCreateSchema = leadInputSchema.superRefine((l, ctx) => {
  const err = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (!l.contactName && !l.company) err("contactName", "Enter the contact's name or the company");
  if (!l.email && !l.phone && !l.clientId) err("email", "Enter an email or a phone number");
  if (!l.sourceId && !l.source.trim()) err("sourceId", "Pick where the lead came from");
});
export const leadLostSchema = z.object({ lostReasonId: id, note: z.string().max(2000).default("") });
/** A new enquiry that turned out to be a duplicate: added to the lead or client it matches instead of a second record. */
export const leadEnquirySchema = z.object({
  contactName: z.string().default(""), email: z.string().default(""), phone: z.string().default(""), company: z.string().default(""), notes: z.string().default(""),
});
export const leadCallSchema = z.object({
  outcome: z.enum(["no_answer", "interested", "not_interested", "follow_up", "converted"]),
  notes: z.string().default(""),
  nextFollowUpAt: z.string().nullable().optional(),
  /** Who makes the next call. Left out: the lead keeps its caller. */
  callerId: id.nullable().optional(),
  /** Won only: who won the deal (left out: whoever logs it) and who does the client's billing. */
  winnerId: id.optional(),
  accountManagerId: id.optional(),
  /** Won only: the agreed budget, replacing the lead's estimate. Left out: the lead keeps its budget. */
  estimatedValueMinor: money.nullable().optional(),
  budgetCurrency: z.string().trim().toUpperCase().regex(/^([A-Z]{3})?$/, "Pick the budget currency").optional(),
});

export const clientInputSchema = z.object({
  name: required("Client name"),
  company: z.string().trim().default(""),
  email: optEmail,
  phone: optPhone,
  country: z.string().default("IN"),
  state: z.string().default(""),
  taxId: z.string().default(""),
  address: z.string().default(""),
  clientType: z.enum(["direct", "upwork", "other"]).default("direct"),
  hiringId: z.string().default(""),
  sourceId: id.nullable().optional(),
  accountId: id.nullable().optional(),
  communicationTypeIds: z.array(id).default([]),
  contactName: z.string().default(""),
  website: optWebsite,
  preferredBilling: z.enum(["hourly", "fixed"]).nullable().optional(),
  notes: z.string().default(""),
  status: z.enum(["active", "inactive"]).default("active"),
  /** The client has no tax registration, so invoices carry no tax ID for them. */
  taxNotRegistered: z.boolean().default(false),
  legalName: z.string().trim().default(""),
  /** Default payment terms for this client's projects. */
  dueDays: z.number().int().min(0).max(365).nullable().optional(),
  /** Who does this client's billing. */
  accountManagerId: id.nullable().optional(),
  /** The converted lead this client came from. */
  leadId: id.nullable().optional(),
});

export const billingLineInputSchema = z.object({
  label: required("Each billing line's name"),
  minutes,
  amountMinor: money,
  dueDate: date.nullable().optional(),
});

const contractStatus = z.enum(["not_needed", "to_send", "sent", "signed"]);
/** Contracts and the onboarding checklist on a project. */
export const projectOnboardingSchema = z.object({
  ndaStatus: contractStatus.optional(), ndaSignedOn: date.nullable().optional(),
  msaStatus: contractStatus.optional(), msaSignedOn: date.nullable().optional(),
  onboarding: z.record(z.string(), z.boolean()).optional(),
});

export const projectInputSchema = z.object({
  clientId: id,
  name: required("Project name"),
  code: z.string().trim().max(20, "Code can be 20 characters at most").default(""),
  type: z.enum(["hourly", "fixed", "retainer"]),
  billingType: z.enum(["prepaid", "postpaid"]).nullable().optional(),
  invoicing: z.enum(["one_time", "recurring"]).default("one_time"),
  fixedOption: z.enum(["one_time", "milestones", "installments", "advance_balance"]).nullable().optional(),
  priceMinor: money.nullable().optional(),
  hourlyRateMinor: money.nullable().optional(),
  installmentCount: z.number().int().min(2).max(120).nullable().optional(),
  installmentInterval: z.enum(["week", "two_weeks", "month", "quarter", "half_year", "year"]).nullable().optional(),
  /** Which day installments are invoiced: a weekday (0 = Sunday) for weekly ones, a day of the month (0 = last) otherwise. */
  installmentWeekday: z.number().int().min(0).max(6).nullable().optional(),
  installmentMonthDay: z.number().int().min(0).max(28).nullable().optional(),
  /** The first installment is on the first matching day from this date (default: the start date). */
  installmentStartsOn: date.nullable().optional(),
  advancePercent: z.number().int().min(1).max(99).nullable().optional(),
  /** The advance as an amount; when given it wins over advancePercent. */
  advanceMinor: z.number().int().positive().nullable().optional(),
  deliveryDate: date.nullable().optional(),
  estimatedMinutes: minutes.nullable().optional(),   // fixed price: estimated hours (becomes the project cap)
  billingCapMinutes: minutes.nullable().optional(),
  billingPeriod: z.enum(["week", "month"]).nullable().optional(),
  billingDate: date.nullable().optional(),
  /** Recurring invoice schedule (hourly, recurring): how often and on which day invoices are created. */
  invoiceFrequency: z.string().refine(isFrequency, "Pick how often invoices are created").nullable().optional(),
  invoiceWeekday: z.number().int().min(0).max(6).nullable().optional(),
  invoiceMonthDay: z.number().int().min(0).max(28).nullable().optional(),
  invoiceStartsOn: date.nullable().optional(),
  dueDays: z.number().int().min(0).max(365).nullable().optional(),
  dueSoonDays: z.number().int().min(0).max(60).nullable().optional(),
  dueSoonClientEmail: z.boolean().nullable().optional(),
  pmUserId: id.nullable().optional(),
  pmIds: z.array(id).optional(),
  stageId: id.nullable().optional(),
  salesUserId: id.nullable().optional(),
  leadId: id.nullable().optional(),
  startDate: date.nullable().optional(),
  memberIds: z.array(id).default([]),
  sourceId: id.nullable().optional(),
  accountId: id.nullable().optional(),
  communicationTypeIds: z.array(id).default([]),
  allowOfflineHours: z.boolean().default(true),
  description: z.string().default(""),
  isInternal: z.boolean().default(false),
  estimatorUserId: id.nullable().optional(),
  callerUserId: id.nullable().optional(),
  tags: z.array(z.string().max(40)).max(20).default([]),
  tlIds: z.array(id).default([]),
  billingLines: z.array(billingLineInputSchema).default([]),
  initialPaymentMinor: money.default(0),
  serviceIds: z.array(id).default([]),
  ndaStatus: contractStatus.default("not_needed"),
  ndaSignedOn: date.nullable().optional(),
  msaStatus: contractStatus.default("not_needed"),
  msaSignedOn: date.nullable().optional(),
  /** Onboarding checklist items ticked so far, e.g. { kickoff: true }. */
  onboarding: z.record(z.string(), z.boolean()).default({}),
});
export type ProjectInput = z.infer<typeof projectInputSchema>;

/** Creating a project: the checks that depend on how the client pays. */
export const projectCreateSchema = projectInputSchema.superRefine((p, ctx) => {
  const err = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (p.startDate && p.deliveryDate && p.deliveryDate < p.startDate) err("deliveryDate", "Delivery date can't be before the start date");
  if (p.isInternal) return;
  if (p.type === "fixed") {
    if (!p.priceMinor || p.priceMinor <= 0) err("priceMinor", "Fixed price is required");
    if (!p.fixedOption) err("fixedOption", "Pick how the fixed price is paid");
    if (p.fixedOption === "milestones") {
      if (!p.billingLines.length) err("billingLines", "Add at least one milestone");
      const sum = p.billingLines.reduce((a, l) => a + l.amountMinor, 0);
      if (p.billingLines.length && p.priceMinor && sum !== p.priceMinor) err("billingLines", "The milestones must add up to the fixed price");
    }
    if (p.fixedOption === "installments" && !p.installmentCount) err("installmentCount", "Set how many installments");
    if (p.fixedOption === "advance_balance") {
      if (!p.deliveryDate) err("deliveryDate", "Delivery date is required: the balance is invoiced on it");
      if (p.advanceMinor != null && p.priceMinor && p.advanceMinor >= p.priceMinor) err("advanceMinor", "The advance must be less than the fixed price");
    }
  } else if (p.type === "hourly") {
    if (!p.billingType) err("billingType", "Pick prepaid or postpaid");
    if (p.hourlyRateMinor == null) err("hourlyRateMinor", "Hourly rate is required");
  }
});

/**
 * The New project form, as in the Lead to Payment guide: the project, its billing terms (Hourly, Fixed price or
 * Retainer) and how many hours employees may log. Internal work has no billing; it has an activity tag and an hours budget.
 */
const milestoneSchema = z.object({ id: id.nullable().optional(), label: required("Each milestone's name"), minutes: z.number().int().min(15, "Each milestone needs its hours"), amountMinor: money });
export const projectSetupSchema = z.object({
  kind: z.enum(["client", "internal"]),
  clientId: id.nullable().optional(),
  name: z.string().trim().default(""),
  description: z.string().default(""),
  sourceId: id.nullable().optional(),
  /** The account on that source (an Etsy shop, an Upwork agency); not used for Direct. */
  accountId: id.nullable().optional(),
  communicationTypeIds: z.array(id).default([]),
  startDate: date,
  leadId: id.nullable().optional(),
  salesUserId: id.nullable().optional(),
  callerUserId: id.nullable().optional(),
  serviceIds: z.array(id).default([]),
  ndaStatus: contractStatus.default("not_needed"), ndaSignedOn: date.nullable().optional(),
  msaStatus: contractStatus.default("not_needed"), msaSignedOn: date.nullable().optional(),
  /** Who does this project's billing, when account managers are set per project (not on the client). */
  accountManagerId: id.nullable().optional(),
  // internal work
  internalTag: z.string().trim().max(60).default("In-House"),
  budgetMinutes: minutes.nullable().optional(),
  // billing terms
  billing: z.enum(["hourly", "fixed", "retainer"]).default("hourly"),
  currency: z.string().trim().length(3, "Pick a currency").transform((v) => v.toUpperCase()).default("USD"),
  // No default: a client project must say whether it is billed directly or through a marketplace.
  // Internal work has no channel and sends "", which we treat as not set (the backend forces internal to "direct").
  channel: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["direct", "marketplace"]).optional()),
  marketplace: z.string().trim().max(60).default(""),
  contractRef: z.string().trim().max(120).default(""),
  invoiceMode: z.enum(["auto", "manual"]).default("auto"),
  dueDays: z.number().int().min(0).max(365).default(7),
  hourlyRateMinor: money.nullable().optional(),
  /** How often hourly work is invoiced: a preset ("week", "month", "quarter"…) or any "<n>_<day|week|month>". */
  cycle: z.string().refine(isFrequency, "Pick a billing cycle: every 1–365 days, 1–52 weeks or 1–24 months").default("week"),
  clientCapMinutes: z.number().int().min(15).nullable().optional(),
  /** How the project's cap behaves: "soft" logs over-cap hours as non-billable; "hard" blocks logging past the cap. */
  capMode: z.enum(["soft", "hard"]).default("soft"),
  milestones: z.array(milestoneSchema).default([]),
  retainerKind: z.enum(["hours", "flat"]).default("hours"),
  feeMinor: money.nullable().optional(),
  retainerPeriod: z.string().refine(isFrequency, "Pick how often the fee is billed: every 1–365 days, 1–52 weeks or 1–24 months").default("month"),
  firstInvoiceOn: date.nullable().optional(),
  retainerMinutes: z.number().int().min(15).nullable().optional(),
  // employee hour authorization
  timeTracking: z.boolean().default(true),
  authEnabled: z.boolean().default(true),
  authPeriod: z.enum(["week", "month"]).default("week"),
  authScope: z.enum(["shared", "per_employee"]).default("shared"),
  authMinutes: z.number().int().min(15).nullable().optional(),
}).superRefine((p, ctx) => {
  const err = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (p.kind === "internal") return;
  if (!p.clientId) err("clientId", "Pick the client");
  if (!p.channel) err("channel", "Pick the billing channel");
  if (p.channel === "marketplace" && !p.marketplace) err("marketplace", "Pick the marketplace");
  if (p.billing === "hourly" && !p.hourlyRateMinor) err("hourlyRateMinor", "Enter the client's hourly rate");
  if (p.billing === "fixed") {
    if (!p.milestones.length) err("milestones", "Add at least one milestone with its hours and price");
    else if (!p.milestones.some((m) => m.amountMinor > 0)) err("milestones", "At least one milestone needs a price");
  }
  if (p.billing === "retainer") {
    if (!p.feeMinor) err("feeMinor", "Enter the retainer fee");
    if (p.retainerKind === "hours" && !p.retainerMinutes) err("retainerMinutes", "Enter the hours the fee covers each period");
  }
  if (p.timeTracking && p.authEnabled && !p.authMinutes) err("authMinutes", "Enter how many hours employees can log, or turn authorization off");
});
export type ProjectSetup = z.infer<typeof projectSetupSchema>;

export const extraHoursSchema = z.object({
  label: z.string().default("Extra hours"),
  minutes: z.number().int().min(1),
  amountMinor: money,
  dueDate: date.nullable().optional(),
  paidNowMinor: money.default(0),
});

export const timeEntryInputSchema = z.object({
  projectId: id,
  taskId: id.nullable().optional(),
  minutes: z.number().int().min(1).max(24 * 60),
  description: z.string().default(""),
  source: z.string().default("eszy"),
  activityTypeId: id.nullable().optional(),
  /** Billable, in-house or no work, when the company uses the simple work type list. */
  category: z.enum(["billable", "inhouse", "no_work"]).nullable().optional(),
  trackerId: id.nullable().optional(),
  offline: z.boolean().default(false),           // worked, but not tracked in the client's tracker
  offlineReason: z.string().default(""),
  /** Non-project time: what it was (no tasks, waiting for the client, a meeting…) and, optionally, the project it was about. */
  nonprojectActivityId: id.nullable().optional(),
  relatedProjectId: id.nullable().optional(),
});
export const sheetSaveSchema = z.object({ date, entries: z.array(timeEntryInputSchema) });

export const leaveRequestSchema = z.object({
  leaveTypeId: id,
  startDate: date,
  endDate: date,
  halfDay: z.boolean().default(false),
  /** full day(s), morning or afternoon off, or a short leave of a few hours */
  part: z.enum(["full", "first_half", "second_half", "short"]).optional(),
  shortMinutes: z.number().int().min(15).max(300).nullable().optional(),
  /** Clock start time (HH:MM) for a half-day or short leave, so it can show a from–to window. */
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  reason: z.string().trim().min(1, "Enter a reason"),
});
export const wfhRequestSchema = z.object({ date, kind: z.enum(["full", "half", "hours"]), minutes: z.number().int().min(15).max(600).nullable().optional(), reason: z.string().trim().min(1, "Enter a reason") });

export const paymentSchema = z.object({
  amountMinor: z.number().int().min(1),
  receivedOn: date,
  method: z.string().default("bank_transfer"),
  reference: z.string().default(""),
});
export const refundSchema = z.object({ refundedOn: date, reason: z.string().default("") });
export const manualInvoiceSchema = z.object({
  projectId: id,
  issueDate: date,
  dueDays: z.number().int().min(0).optional(),
  lines: z.array(z.object({ description: z.string().min(1), minutes: minutes.default(0), amountMinor: money })).min(1),
  notes: z.string().default(""),
  initialPaymentMinor: money.default(0),
  /** percent: value is a percentage (e.g. 10 or 12.5); amount: value is in minor units. */
  discount: z.object({ kind: z.enum(["percent", "amount"]), value: z.number().min(0), label: z.string().trim().max(80).default("") }).nullable().optional(),
  taxMode: z.enum(["company", "none", "custom"]).default("company"),
  taxes: z.array(z.object({ name: z.string().trim().min(1).max(40), rateBp: z.number().int().min(0).max(10000) })).max(4).default([]),
  showSignature: z.boolean().nullable().optional(),
});
export const expenseSchema = z.object({ projectId: id.nullable().optional(), date, description: z.string().min(1), amountMinor: money });

