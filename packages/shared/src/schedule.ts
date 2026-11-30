/**
 * Recurring invoice schedules: how often, and on which day, a project's invoices are created.
 * Dates are "YYYY-MM-DD" strings. The server uses these to create invoices; the app uses them to preview the next dates.
 */
export const INVOICE_FREQUENCIES = ["week", "two_weeks", "month", "quarter", "half_year", "year"] as const;
/** A preset ("week", "quarter"…) or any interval written "<n>_<day|week|month>", e.g. "10_day", "3_week", "2_month". */
export type InvoiceFrequency = (typeof INVOICE_FREQUENCIES)[number] | `${number}_${"day" | "week" | "month"}`;
export type FrequencyUnit = "day" | "week" | "month";
const PRESET_SPAN: Record<(typeof INVOICE_FREQUENCIES)[number], [FrequencyUnit, number]> = {
  week: ["week", 1], two_weeks: ["week", 2], month: ["month", 1], quarter: ["month", 3], half_year: ["month", 6], year: ["month", 12],
};
export const MAX_INTERVAL: Record<FrequencyUnit, number> = { day: 365, week: 52, month: 24 };
/** How long one period is: a unit and how many of it. Null for anything that isn't a valid frequency. */
export function frequencySpan(f: string | null | undefined): { unit: FrequencyUnit; n: number } | null {
  if (!f) return null;
  if (f in PRESET_SPAN) { const [unit, n] = PRESET_SPAN[f as keyof typeof PRESET_SPAN]; return { unit, n }; }
  const m = /^(\d{1,3})_(day|week|month)$/.exec(f);
  if (!m) return null;
  const n = Number(m[1]), unit = m[2] as FrequencyUnit;
  return n >= 1 && n <= MAX_INTERVAL[unit] ? { unit, n } : null;
}
export const isFrequency = (f: unknown): f is InvoiceFrequency => typeof f === "string" && frequencySpan(f) != null;
/** The stored name for "every n units": presets keep their old names, anything else is "<n>_<unit>". */
export function toFrequency(unit: FrequencyUnit, n: number): InvoiceFrequency {
  for (const [k, [u, c]] of Object.entries(PRESET_SPAN)) if (u === unit && c === n) return k as InvoiceFrequency;
  return `${n}_${unit}` as InvoiceFrequency;
}
/** "Every week", "Every 2 weeks", "Every 10 days", "Every year". */
export function frequencyLabel(f: string | null | undefined): string {
  const s = frequencySpan(f);
  if (!s) return "—";
  if (s.unit === "month" && s.n === 12) return "Every year";
  return s.n === 1 ? `Every ${s.unit}` : `Every ${s.n} ${s.unit}s`;
}
/** Short form for summaries: "Weekly", "Monthly", "Quarterly", "Every 2 weeks". */
export function frequencyShort(f: string | null | undefined): string {
  const named: Record<string, string> = { week: "Weekly", two_weeks: "Bi-weekly", month: "Monthly", quarter: "Quarterly", half_year: "Half-yearly", year: "Yearly" };
  return f && named[f] ? named[f] : frequencyLabel(f);
}
/** The period in words, for "hours approved in that …": "week", "2 weeks", "10 days". */
export function frequencyPeriod(f: string | null | undefined): string {
  const s = frequencySpan(f);
  if (!s) return "period";
  return s.n === 1 ? s.unit : `${s.n} ${s.unit}s`;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface InvoiceSchedule {
  frequency: InvoiceFrequency;
  /** 0 = Sunday … 6 = Saturday, for weekly schedules. */
  weekday?: number | null;
  /** 1–28, or 0 for the last day of the month, for monthly schedules. */
  monthDay?: number | null;
  /** The first invoice is on the first matching day on or after this date. */
  startsOn: string;
}

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return fmt(x); };
const span = (f: string) => frequencySpan(f) ?? { unit: "month" as FrequencyUnit, n: 1 };
export const isWeekly = (f: string) => span(f).unit === "week";
/** Day-based intervals ("every 10 days") have no weekday or month day: they run every n days from the start date. */
export const isDaily = (f: string) => span(f).unit === "day";

/** The given day of the month that `d` is in (0 = last day). */
function dayInMonth(y: number, m: number, day: number) {
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fmt(new Date(Date.UTC(y, m, day === 0 ? last : Math.min(day, last))));
}

/** The first invoice date of a schedule. */
export function firstRun(s: InvoiceSchedule): string {
  if (isDaily(s.frequency)) return s.startsOn;
  if (isWeekly(s.frequency)) {
    const wd = s.weekday ?? utc(s.startsOn).getUTCDay();
    return plusDays(s.startsOn, (wd - utc(s.startsOn).getUTCDay() + 7) % 7);
  }
  const st = utc(s.startsOn);
  const day = s.monthDay ?? st.getUTCDate();
  const here = dayInMonth(st.getUTCFullYear(), st.getUTCMonth(), day);
  return here >= s.startsOn ? here : dayInMonth(st.getUTCFullYear(), st.getUTCMonth() + 1, day);
}

/** The invoice date after `run` (which should itself be a run of the schedule). */
export function nextRun(s: InvoiceSchedule, run: string): string {
  const { unit, n } = span(s.frequency);
  if (unit === "day") return plusDays(run, n);
  if (unit === "week") return plusDays(run, 7 * n);
  const r = utc(run);
  return dayInMonth(r.getUTCFullYear(), r.getUTCMonth() + n, s.monthDay ?? utc(firstRun(s)).getUTCDate());
}

/** The invoice date before `run`. */
export function prevRun(s: InvoiceSchedule, run: string): string {
  const { unit, n } = span(s.frequency);
  if (unit === "day") return plusDays(run, -n);
  if (unit === "week") return plusDays(run, -7 * n);
  const r = utc(run);
  return dayInMonth(r.getUTCFullYear(), r.getUTCMonth() - n, s.monthDay ?? utc(firstRun(s)).getUTCDate());
}

/** The next `count` invoice dates on or after `from`. */
export function upcomingRuns(s: InvoiceSchedule, count = 4, from?: string): string[] {
  let d = firstRun(s);
  const out: string[] = [];
  for (let guard = 0; guard < 600 && out.length < count; guard++) { if (!from || d >= from) out.push(d); d = nextRun(s, d); }
  return out;
}

/**
 * How many of the project's billing-cap periods fit in one invoice period, for prepaid blocks:
 * a weekly cap invoiced every 2 weeks is 2 caps; a monthly cap invoiced quarterly is 3. Null when they don't line up.
 */
export function capPeriodsPerInvoice(capPeriod: "week" | "month" | null | undefined, f: string): number | null {
  if (!capPeriod) return 1;
  const { unit, n } = span(f);
  return unit === capPeriod ? n : null;
}

/** "Every month on the 1st", "Every week on Monday". */
export function describeSchedule(s: Pick<InvoiceSchedule, "frequency" | "weekday" | "monthDay">): string {
  if (isDaily(s.frequency)) return frequencyLabel(s.frequency);
  if (isWeekly(s.frequency)) return `${frequencyLabel(s.frequency)} on ${WEEKDAYS[s.weekday ?? 1]}`;
  const d = s.monthDay ?? 1;
  const nth = d === 0 ? "the last day" : `the ${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
  return `${frequencyLabel(s.frequency)} on ${nth}`;
}
