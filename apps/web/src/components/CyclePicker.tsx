import { useState } from "react";
import { MAX_INTERVAL, frequencyShort, frequencySpan, toFrequency, type FrequencyUnit } from "@eszy/shared";
import { Choose, Input, cx } from "./ui";

const PRESETS = ["week", "two_weeks", "month", "quarter", "half_year", "year"] as const;
const UNITS: [FrequencyUnit, string][] = [["day", "Days"], ["week", "Weeks"], ["month", "Months"]];

/** "3 weeks", "2_month", "every 10 days" → a frequency, or null if it can't be read. */
function parse(q: string) {
  const m = /(\d{1,3})\s*(d|day|days|w|wk|week|weeks|m|mo|month|months)\b/i.exec(q.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit: FrequencyUnit = m[2][0].toLowerCase() === "d" ? "day" : m[2][0].toLowerCase() === "w" ? "week" : "month";
  return n >= 1 && n <= MAX_INTERVAL[unit] ? toFrequency(unit, n) : null;
}

/**
 * How often invoices go out: Weekly, Bi-weekly, Monthly, Quarterly… or any interval ("every 10 days", "every 3 weeks").
 * Type it in the search ("3 weeks") or choose Custom interval and set the number and unit.
 */
export function CyclePicker({ value, onChange, units = ["day", "week", "month"], "aria-label": ariaLabel }: {
  value: string; onChange: (f: string) => void; units?: FrequencyUnit[]; "aria-label"?: string;
}) {
  const span = frequencySpan(value) ?? { unit: "week" as FrequencyUnit, n: 1 };
  const preset = (PRESETS as readonly string[]).includes(value);
  const [custom, setCustom] = useState(!preset);
  const presets = PRESETS.filter((p) => units.includes(frequencySpan(p)!.unit));
  const options = [
    ...presets.map((p) => [p, frequencyShort(p)] as const),
    ...(!preset ? [[value, frequencyShort(value)] as const] : []),
    ["__custom", "Custom interval…"] as const,
  ];
  const setN = (n: number) => onChange(toFrequency(span.unit, Math.min(MAX_INTERVAL[span.unit], Math.max(1, Math.round(n) || 1))));
  return (
    <div className="grid gap-2">
      <Choose aria-label={ariaLabel} value={custom && preset ? "__custom" : value} searchPlaceholder="Search, or type e.g. 3 weeks"
        onChange={(v) => { if (v === "__custom") { setCustom(true); return; } setCustom(!(PRESETS as readonly string[]).includes(v)); onChange(v); }}
        options={options}
        onCreate={async (q) => { const f = parse(q); if (!f) return null; setCustom(!(PRESETS as readonly string[]).includes(f)); onChange(f); return f; }}
        createLabel={(q) => { const f = parse(q); return f ? <>Use “{frequencyShort(f)}”</> : "Type e.g. 10 days, 3 weeks or 2 months"; }} />
      {custom && (
        <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
          <span className="text-[var(--muted)]">Every</span>
          <Input type="number" min={1} max={MAX_INTERVAL[span.unit]} value={span.n} onChange={(e) => setN(Number(e.target.value))} className="h-9 w-16" aria-label="How many" />
          <div className="flex min-w-0 rounded-xl border border-[var(--line)] p-0.5">
            {UNITS.filter(([u]) => units.includes(u)).map(([u, l]) => (
              <button key={u} type="button" onClick={() => onChange(toFrequency(u, Math.min(span.n, MAX_INTERVAL[u])))}
                className={cx("rounded-lg px-2.5 py-1 text-[13px] font-semibold", span.unit === u ? "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white" : "text-[var(--muted)] hover:text-[var(--text)]")}>{l}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
