import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus } from "lucide-react";
import { CONTRACT_STATUS_LABEL, CURRENCIES, countryCurrency, formatMoney } from "@eszy/shared";
import { get, post } from "../lib/api";
import { SourcePicker } from "../components/Masters";
import { useSession } from "../lib/session";
import { Button, Combobox, ErrorNote, Field, Input, MoneyInput, Select, Textarea, cx, fmtDate, useToast } from "../components/ui";

/**
 * New project, as in the Lead to Payment guide:
 *  01 Project: client or internal work, and the basics.
 *  02 Billing terms: Hourly, Fixed price (milestones) or Retainer; currency, billing channel and invoicing.
 *  03 Employee hour authorization: how much employees can log. It does not change client billing.
 * The team is assigned on the project page once it exists.
 */
type Billing = "hourly" | "fixed" | "retainer";
type Milestone = { label: string; minutes: number; amountMinor: number };
const MARKETPLACES = ["Upwork", "Fiverr", "Freelancer.com", "Toptal", "Contra"];
const DUE = [[0, "Due on receipt"], [7, "Net 7 days"], [15, "Net 15 days"], [30, "Net 30 days"], [45, "Net 45 days"], [60, "Net 60 days"]] as const;
const PER: Record<string, string> = { week: "week", month: "month", quarter: "quarter", year: "year" };
const h = (m: number | null | undefined) => (m == null ? "" : String(Math.round((m / 60) * 100) / 100));
const toMin = (v: string) => (v.trim() === "" ? null : Math.round(Number(v) * 60));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const firstOfNextMonth = (d: string) => (d.endsWith("-01") ? d : iso(new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 1))));
const nextMonday = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return iso(d); };

function HoursField({ value, onChange, placeholder }: { value: number | null; onChange: (m: number | null) => void; placeholder?: string }) {
  return <Input type="number" min={0} step={0.25} value={h(value)} placeholder={placeholder} onChange={(e) => onChange(toMin(e.target.value))} />;
}
function Switch({ on, onChange, showState }: { on: boolean; onChange: (v: boolean) => void; showState?: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-2.5">
      {showState && <span className={cx("text-[13px] font-semibold", on ? "text-[#1c7a4f]" : "text-[var(--muted)]")}>{on ? "Enabled" : "Disabled"}</span>}
      <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className={cx("relative h-6 w-11 rounded-full transition", on ? "bg-[var(--brand)]" : "bg-black/15 dark:bg-white/20")}>
        <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", on ? "left-[22px]" : "left-0.5")} />
      </button>
    </span>
  );
}
function SwitchLine({ title, text, on, onChange, showState }: { title: string; text: string; on: boolean; onChange: (v: boolean) => void; showState?: boolean }) {
  return <div className="flex items-start justify-between gap-5"><div><b className="text-[14.5px]">{title}</b><p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">{text}</p></div><Switch on={on} onChange={onChange} showState={showState} /></div>;
}
function Choice({ on, onPick, title, text, radio }: { on: boolean; onPick: () => void; title: string; text: string; radio?: boolean }) {
  return (
    <button type="button" onClick={onPick} aria-pressed={on} className={cx("flex gap-3 rounded-xl border p-4 text-left transition", on ? "border-[var(--brand)] bg-[var(--brand-soft)]/50 ring-2 ring-[var(--brand)]/15" : "border-[var(--line)] hover:border-[var(--brand-2)]/50")}>
      {radio && <span className={cx("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2", on ? "border-[var(--brand)]" : "border-[var(--muted)]/50")}>{on && <span className="size-2 rounded-full bg-[var(--brand)]" />}</span>}
      <span><b className={cx("block text-[14.5px]", on && !radio && "text-[var(--brand)] dark:text-white")}>{title}</b><span className="mt-1 block text-[13px] text-[var(--muted)]">{text}</span></span>
    </button>
  );
}
function Remark({ tone, children }: { tone: "green" | "blue" | "warn"; children: ReactNode }) {
  return <div className={cx("rounded-xl border px-4 py-3 text-[13.5px] leading-relaxed", tone === "green" ? "border-[#cdebdc] bg-[#f0faf5] text-[#25704f] dark:bg-[#17623f]/20 dark:text-[#8fd8b2]" : tone === "warn" ? "border-[#fde3b8] bg-[#fff8eb] text-[#8f5d16] dark:bg-[#7a4b00]/20 dark:text-[#f5d08a]" : "border-[#e3e4fb] bg-[#f4f5ff] text-[#4b4f8f] dark:bg-[var(--brand-soft)] dark:text-white")}>{children}</div>;
}
function Section({ n, title, sub, children }: { n: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-[0_1px_2px_rgba(16,24,40,.05)]">
      <h3 className="text-[18px] font-semibold">{n} · {title}</h3><p className="mb-5 mt-1 text-[13.5px] text-[var(--muted)]">{sub}</p>{children}
    </section>
  );
}

export function NewProject() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { me, has, can } = useSession();
  const home = me!.settings.locale.currency;
  const billingOn = has("projects_billing");
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => get<any[]>("/clients") });
  const leadId = params.get("leadId");
  const prefill = useQuery({ queryKey: ["lead-prefill", leadId], queryFn: () => get<any>(`/leads/${leadId}/prefill`), enabled: !!leadId && can("projects.manage", "projects.billing"), retry: false });
  const today = iso(new Date());

  const [kind, setKind] = useState<"client" | "internal">(billingOn ? "client" : "internal");
  const [f, setF] = useState({
    clientId: params.get("clientId") ?? "", name: "", description: "", sourceId: null as string | null, startDate: nextMonday(),
    ndaStatus: "not_needed", ndaSignedOn: "", msaStatus: "not_needed", msaSignedOn: "", internalTag: "In-House", budgetMinutes: null as number | null,
    billing: "hourly" as Billing, currency: home, channel: "direct", marketplace: "Upwork", contractRef: "", invoiceMode: "auto", dueDays: 7,
    hourlyRateMinor: 40_00 as number | null, cycle: "week", capOn: true, clientCapMinutes: 160 * 60 as number | null,
    retainerKind: "hours", feeMinor: 2000_00 as number | null, retainerPeriod: "month", firstInvoiceOn: "", retainerMinutes: 40 * 60 as number | null,
    timeTracking: true, authEnabled: true, authPeriod: "week", authScope: "shared", authMinutes: 35 * 60 as number | null,
    salesUserId: params.get("salesUserId"), callerUserId: null as string | null, serviceIds: [] as string[],
  });
  const [ms, setMs] = useState<Milestone[]>([]);
  const [msOpen, setMsOpen] = useState(false);
  const [draft, setDraft] = useState<{ label: string; minutes: number | null; amountMinor: number | null }>({ label: "", minutes: 20 * 60, amountMinor: 0 });
  const [contractsOpen, setContractsOpen] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const client = (clients.data ?? []).find((c) => c.id === f.clientId);
  const cur = f.currency;
  const m = (minor: number | null | undefined) => formatMoney(minor ?? 0, cur);

  // A client's currency and payment terms become the project's defaults.
  useEffect(() => {
    if (!client) return;
    set({ currency: countryCurrency(client.country) ?? home, dueDays: client.due_days ?? 7 });
  }, [client?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // From a won lead: name, source, notes and the people who sold it.
  useEffect(() => {
    const l = prefill.data;
    if (!l) return;
    setF((x) => ({ ...x, name: x.name || l.name, sourceId: x.sourceId ?? l.source_id ?? null, description: x.description || l.notes || "", salesUserId: x.salesUserId || l.bringer_id,
      callerUserId: x.callerUserId || l.caller_id || l.converter_id || null, serviceIds: x.serviceIds.length ? x.serviceIds : l.service_ids ?? [] }));
  }, [prefill.data]);
  useEffect(() => { if (!clients.data?.length || f.clientId) return; set({ clientId: clients.data[0].id }); }, [clients.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const firstInvoice = f.firstInvoiceOn || (f.retainerPeriod === "week" ? f.startDate : firstOfNextMonth(f.startDate));
  const per = f.authPeriod === "month" ? "month" : "week";
  const isC = kind === "client";
  const msHours = ms.reduce((a, x) => a + x.minutes, 0), msTotal = ms.reduce((a, x) => a + x.amountMinor, 0);
  const authOn = f.timeTracking && f.authEnabled;
  const name = f.name;

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await post("/projects/setup", {
        kind, clientId: isC ? f.clientId || null : null, name: f.name, description: f.description, sourceId: isC ? f.sourceId : null, startDate: f.startDate,
        leadId, salesUserId: f.salesUserId || null, callerUserId: f.callerUserId, serviceIds: f.serviceIds,
        ndaStatus: f.ndaStatus, ndaSignedOn: f.ndaStatus === "signed" ? f.ndaSignedOn || today : null, msaStatus: f.msaStatus, msaSignedOn: f.msaStatus === "signed" ? f.msaSignedOn || today : null,
        internalTag: f.internalTag, budgetMinutes: f.budgetMinutes,
        billing: f.billing, currency: f.currency, channel: f.channel, marketplace: f.channel === "marketplace" ? f.marketplace : "", contractRef: f.contractRef,
        invoiceMode: f.invoiceMode, dueDays: f.dueDays, hourlyRateMinor: f.hourlyRateMinor, cycle: f.cycle, clientCapMinutes: f.capOn ? f.clientCapMinutes : null,
        milestones: ms, retainerKind: f.retainerKind, feeMinor: f.feeMinor, retainerPeriod: f.retainerPeriod, firstInvoiceOn: firstInvoice, retainerMinutes: f.retainerKind === "hours" ? f.retainerMinutes : null,
        timeTracking: f.timeTracking, authEnabled: f.authEnabled, authPeriod: f.authPeriod, authScope: f.authScope, authMinutes: authOn ? f.authMinutes : null,
      });
      toast(r.invoices?.length ? `${r.project.name} created · ${r.invoices.length} invoice${r.invoices.length > 1 ? "s" : ""}` : `${r.project.name} created`);
      nav(`/projects/${r.project.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  // ---------- 01 Project ----------
  const project = (
    <Section n="01" title="Project" sub="Client or internal work, and the basics.">
      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        {billingOn && <Choice radio on={isC} onPick={() => setKind("client")} title="Client project" text="Work for a client. Billed; invoices and caps apply." />}
        <Choice radio on={!isC} onPick={() => setKind("internal")} title="Internal work" text="Your own work, not billed: company work (In-House) or your products (Product-Lab)." />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {isC && <Field label="Client"><Select value={f.clientId} onChange={(e) => set({ clientId: e.target.value })}>{(clients.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
        <Field label="Project name" className={isC ? "" : "sm:col-span-2"}><Input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder={isC ? "e.g. Website redesign" : "e.g. TAS website, lookOn v2"} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea plain rows={3} value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="Scope, goals and what is delivered." /></Field>
        {isC
          ? <Field label="Source" hint={prefill.data ? "Copied from the lead." : "Where this project came from."}><SourcePicker value={f.sourceId} onChange={(x) => set({ sourceId: x })} placeholder="Choose…" /></Field>
          : <Field label="Activity tag" hint="Every hour on this project gets this tag."><Combobox value={f.internalTag} clearable={false} onChange={(x) => set({ internalTag: x ?? "In-House" })} onCreate={async (n) => n} options={[...new Set(["In-House", "Product-Lab", f.internalTag])].map((t) => ({ value: t, label: t }))} /></Field>}
        <Field label="Start date"><Input type="date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
      </div>
      {isC && (
        <div className="mt-5 rounded-xl border border-[var(--line)]">
          <button type="button" onClick={() => setContractsOpen(!contractsOpen)} className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] font-semibold">
            <span className={cx("text-[11px] text-[var(--muted)] transition", contractsOpen && "rotate-90")}>▸</span>Contracts (NDA, MSA) <span className="font-normal text-[var(--muted)]">· optional</span>
          </button>
          {contractsOpen && (
            <div className="grid gap-4 border-t border-[var(--line)] p-4 sm:grid-cols-2">
              {([["nda", "NDA", "Non-disclosure agreement"], ["msa", "MSA", "Master services agreement"]] as const).map(([k, l, full]) => (
                <Field key={k} label={`${l} · ${full}`}>
                  <div className="flex gap-2">
                    <Select value={(f as any)[`${k}Status`]} onChange={(e) => set({ [`${k}Status`]: e.target.value } as any)}>{Object.entries(CONTRACT_STATUS_LABEL).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>
                    {(f as any)[`${k}Status`] === "signed" && <Input type="date" className="w-40" value={(f as any)[`${k}SignedOn`] || today} onChange={(e) => set({ [`${k}SignedOn`]: e.target.value } as any)} />}
                  </div>
                </Field>
              ))}
            </div>
          )}
        </div>
      )}
    </Section>
  );

  // ---------- 02 Billing terms ----------
  const curSel = <Field label="Currency"><Select value={f.currency} onChange={(e) => set({ currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>;
  const chSel = <Field label="Billing channel"><Select value={f.channel} onChange={(e) => set({ channel: e.target.value })}><option value="direct">Direct Client</option><option value="marketplace">Marketplace</option></Select></Field>;
  const mkt = f.channel === "marketplace" && (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label="Marketplace"><Combobox value={f.marketplace} clearable={false} onChange={(x) => set({ marketplace: x ?? "Upwork" })} onCreate={async (n) => n} options={[...new Set([...MARKETPLACES, f.marketplace])].map((x) => ({ value: x, label: x }))} /></Field>
      <Field label="Contract ID · optional"><Input value={f.contractRef} onChange={(e) => set({ contractRef: e.target.value })} placeholder="e.g. UPW-AG-2401" /></Field>
    </div>
  );
  const dueSel = <Field label="Payment due"><Select value={String(f.dueDays)} onChange={(e) => set({ dueDays: Number(e.target.value) })}>{DUE.map(([d, t]) => <option key={d} value={d}>{t}</option>)}</Select></Field>;
  const remarks: [("green" | "blue" | "warn"), ReactNode][] = [];
  if (f.channel === "marketplace") remarks.push(["blue", `Invoices are still created here and tagged ${f.marketplace}${f.contractRef ? ` · ${f.contractRef}` : ""}, so you can match them to the marketplace's billing. Record each payout as the payment.`]);
  let terms: ReactNode = null;
  if (f.billing === "hourly") {
    const cap = f.capOn && f.clientCapMinutes ? f.clientCapMinutes : null;
    remarks.push(["green", `Each invoice = approved billable hours × ${m(f.hourlyRateMinor)}/h. ${cap ? `The client pays for up to ${h(cap)} h in total (max ${m(Math.round(((f.hourlyRateMinor ?? 0) * cap) / 60))}).` : "No client hour cap: every approved hour is billable."}`]);
    remarks.push(["blue", f.invoiceMode === "manual" ? "Manual: the billing manager creates each invoice from the project, for the approved hours not yet invoiced." : `Automatic creates the invoice at cycle close (every ${f.cycle}), for the hours approved in that ${f.cycle}.`]);
    terms = <>
      <div className="grid gap-4 sm:grid-cols-2">
        {curSel}{chSel}
        <Field label={`Client hourly rate (${cur})`}><MoneyInput currency={cur} value={f.hourlyRateMinor} onChange={(x) => set({ hourlyRateMinor: x })} /></Field>
        <Field label="Billing cycle"><Select value={f.cycle} onChange={(e) => set({ cycle: e.target.value })}><option value="week">Weekly</option><option value="month">Monthly</option></Select></Field>
        <Field label="Invoice creation"><Select value={f.invoiceMode} onChange={(e) => set({ invoiceMode: e.target.value })}><option value="auto">Automatic — cycle close</option><option value="manual">Manual — billing manager</option></Select></Field>
        {dueSel}
      </div>
      {mkt}
      <div className="my-5 h-px bg-[var(--line)]" />
      <SwitchLine title="Overall cap" text="Billable hours the client pays for across the whole project. Extra hours are logged but not billed." on={f.capOn} onChange={(v) => set({ capOn: v })} showState />
      {f.capOn && <div className="mt-3 grid gap-4 sm:grid-cols-2"><Field label="Billable hours overall"><HoursField value={f.clientCapMinutes} onChange={(x) => set({ clientCapMinutes: x })} /></Field></div>}
    </>;
  } else if (f.billing === "fixed") {
    remarks.push(["green", `Total milestone value ${m(msTotal)} for ${h(msHours) || 0} approved hours${msHours ? ` (${m(Math.round((msTotal * 60) / msHours))} per approved hour)` : ""}. ${f.invoiceMode === "manual" ? "The billing manager creates each milestone's invoice from the project page when it's ready." : `Saving creates an invoice for each milestone immediately; a ${m(0)} milestone gets no charge.`} The billing manager records full or partial payments on each invoice.`]);
    remarks.push(["blue", "Fixed-price billing is based on the milestone amounts, not logged hours. Employees can't log more than the milestones' approved hours."]);
    terms = <>
      <div className="grid gap-4 sm:grid-cols-2">
        {curSel}{chSel}
        <Field label="Invoice creation"><Select value={f.invoiceMode} onChange={(e) => set({ invoiceMode: e.target.value })}><option value="auto">Automatic — when project is saved</option><option value="manual">Manual — billing manager</option></Select></Field>
        {dueSel}
      </div>
      {mkt}
      <div className="mt-5"><b className="text-[14.5px]">Fixed-price milestones / tasks</b><p className="text-[13px] text-[var(--muted)]">Each milestone has its own approved hours and client price.</p></div>
      <table className="mt-3 w-full text-[14px]">
        <thead><tr className="border-b border-[var(--line)] text-left text-[12.5px] text-[var(--muted)]"><th className="py-2 font-medium">Task / milestone</th><th className="py-2 text-right font-medium">Hours</th><th className="py-2 text-right font-medium">Price</th><th className="py-2 text-right font-medium">Used</th><th className="py-2 pl-4 font-medium">Invoice</th><th /></tr></thead>
        <tbody>
          {ms.length ? ms.map((x, i) => (
            <tr key={i} className="border-b border-[var(--line)]">
              <td className="py-2.5"><b>{x.label}</b><div className="text-[12.5px] text-[var(--muted)]">{h(x.minutes)} h remaining</div></td>
              <td className="py-2.5 text-right tabnum">{h(x.minutes)} h</td><td className="py-2.5 text-right tabnum">{m(x.amountMinor)}</td><td className="py-2.5 text-right tabnum">0 h</td>
              <td className="py-2.5 pl-4"><span className="rounded-full bg-[var(--bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--muted)]">{x.amountMinor ? (f.invoiceMode === "manual" ? "Manual" : "On save") : "No charge"}</span></td>
              <td className="py-2.5 text-right"><button type="button" className="text-[13px] font-semibold text-[var(--brand)] hover:underline" onClick={() => setMs(ms.filter((_, j) => j !== i))}>Remove</button></td>
            </tr>
          )) : <tr><td colSpan={6} className="py-4 text-[var(--muted)]">No milestones yet</td></tr>}
          {ms.length > 0 && <tr className="font-semibold"><td className="py-2.5">Total</td><td className="py-2.5 text-right tabnum">{h(msHours)} h</td><td className="py-2.5 text-right tabnum">{m(msTotal)}</td><td colSpan={3} /></tr>}
        </tbody>
      </table>
      <div className="my-5 h-px bg-[var(--line)]" />
      <Button variant={msOpen ? "secondary" : "primary"} onClick={() => setMsOpen(!msOpen)}>{msOpen ? "Cancel new milestone" : <><Plus />Add task / milestone</>}</Button>
      {msOpen && (
        <div className="mt-4 rounded-xl border border-[#e9eaf9] bg-[#f9faff] p-4 dark:bg-[var(--brand-soft)]/40">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Task / milestone name"><Input autoFocus value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="e.g. Design & setup" /></Field>
            <Field label="Approved work hours"><HoursField value={draft.minutes} onChange={(x) => setDraft({ ...draft, minutes: x })} /></Field>
            <Field label={`Client price (${cur})`}><MoneyInput currency={cur} value={draft.amountMinor} onChange={(x) => setDraft({ ...draft, amountMinor: x })} /></Field>
          </div>
          <p className="my-3 text-[13px] text-[var(--muted)]">{f.invoiceMode === "manual" ? "The billing manager invoices it from the project when it's done." : "Its invoice is created when you save the project. A price of 0 makes it a no-charge milestone."}</p>
          <Button disabled={!draft.label.trim() || !draft.minutes} onClick={() => { setMs([...ms, { label: draft.label.trim(), minutes: draft.minutes!, amountMinor: draft.amountMinor ?? 0 }]); setDraft({ label: "", minutes: 20 * 60, amountMinor: 0 }); setMsOpen(false); }}>Add milestone</Button>
        </div>
      )}
    </>;
  } else {
    remarks.push(["green", `${m(f.feeMinor)} is billed upfront at the start of every ${PER[f.retainerPeriod]}, starting ${fmtDate(firstInvoice, { day: "numeric", month: "short" })}.`]);
    remarks.push(["blue", f.invoiceMode === "manual" ? "Manual: no invoice is created automatically. The billing manager creates each period's invoice from the project page; the project starts right away." : "Automatic: the first invoice is created on save and a new one at the start of each period."]);
    remarks.push(["blue", f.retainerKind === "hours" ? `Hourly retainer: the fee covers ${h(f.retainerMinutes) || 0} h each ${PER[f.retainerPeriod]}. Hours above that are logged but not billed; unused hours expire.` : "Fixed retainer: a flat fee. Hours are tracked to measure profit, never billed."]);
    terms = <>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Choice on={f.retainerKind === "hours"} onPick={() => set({ retainerKind: "hours" })} title="Hourly retainer" text="A set number of hours each period" />
        <Choice on={f.retainerKind === "flat"} onPick={() => set({ retainerKind: "flat" })} title="Fixed retainer" text="A flat fee, no hour count" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {curSel}{chSel}
        <Field label={`Fee (${cur})`}><MoneyInput currency={cur} value={f.feeMinor} onChange={(x) => set({ feeMinor: x })} /></Field>
        <Field label="Billed every"><Select value={f.retainerPeriod} onChange={(e) => set({ retainerPeriod: e.target.value, firstInvoiceOn: "" })}><option value="week">Week</option><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option></Select></Field>
        <Field label="First invoice"><Input type="date" value={firstInvoice} onChange={(e) => set({ firstInvoiceOn: e.target.value })} /></Field>
        <Field label="Invoice creation"><Select value={f.invoiceMode} onChange={(e) => set({ invoiceMode: e.target.value })}><option value="auto">Automatic — start of each period</option><option value="manual">Manual — billing manager</option></Select></Field>
        {dueSel}
        {f.retainerKind === "hours" && <Field label={`Hours per ${PER[f.retainerPeriod]}`}><HoursField value={f.retainerMinutes} onChange={(x) => set({ retainerMinutes: x })} /></Field>}
      </div>
      {mkt}
    </>;
  }
  const billing = (
    <Section n="02" title="Billing terms" sub="Contract, billing channel and invoicing.">
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {([["hourly", "Hourly", "Pay per hour worked"], ["fixed", "Fixed price", "One price, paid by milestone"], ["retainer", "Retainer", "A fixed fee every period"]] as const).map(([k, t, d]) => (
          <Choice key={k} on={f.billing === k} onPick={() => set({ billing: k, invoiceMode: "auto" })} title={t} text={d} />
        ))}
      </div>
      {terms}
      <div className="mt-5 grid gap-3">{remarks.map(([t, x], i) => <Remark key={i} tone={t}>{x}</Remark>)}</div>
    </Section>
  );
  const hours = (
    <Section n="02" title="Hours" sub="Hours budget for this work.">
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Hours budget" hint="Shared out between the project's tasks. Leave empty for no budget."><HoursField value={f.budgetMinutes} onChange={(x) => set({ budgetMinutes: x })} placeholder="No budget" /></Field></div>
    </Section>
  );

  // ---------- 03 Employee hour authorization ----------
  const authNote = (() => {
    if (!f.timeTracking) return { tone: "warn" as const, text: "Time tracking is off: this project is hidden from employee time entry." };
    if (!f.authEnabled) return { tone: "warn" as const, text: "No authorization set: employees can log unlimited hours." };
    const who = f.authScope === "per_employee" ? `Each assigned employee can log up to ${h(f.authMinutes) || 0} h a ${per}.` : `Hours are shared across all employees assigned to this project.`;
    const tail = f.billing === "fixed" ? " Each milestone's approved hours also apply." : f.billing === "retainer" ? (f.retainerKind === "flat" ? " Hours are tracked to measure profit, never billed." : ` The retainer covers ${h(f.retainerMinutes) || 0} h each ${PER[f.retainerPeriod]}; hours above that are logged but not billed.`) : " Client caps do not block time entry; over-cap hours are non-billable.";
    return { tone: "blue" as const, text: `${who} Entries beyond authorization are blocked.${tail}` };
  })();
  const auth = (
    <Section n="03" title="Employee hour authorization" sub="How much employees can log. It does not change client billing.">
      <SwitchLine title="Enable time tracking" text="Enabled by default. Turning it off hides this project from employee time entry choices." on={f.timeTracking} onChange={(v) => set({ timeTracking: v })} />
      {f.timeTracking && <>
        <div className="my-5 h-px bg-[var(--line)]" />
        <SwitchLine title={`${per === "month" ? "Monthly" : "Weekly"} authorization`} text={`Hours employees can log each ${per}.`} on={f.authEnabled} onChange={(v) => set({ authEnabled: v })} showState />
        {f.authEnabled && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Authorization period"><Select value={f.authPeriod} onChange={(e) => set({ authPeriod: e.target.value })}><option value="week">Weekly</option><option value="month">Monthly</option></Select></Field>
            <Field label="Authorization applies to"><Select value={f.authScope} onChange={(e) => set({ authScope: e.target.value })}><option value="shared">Shared project team</option><option value="per_employee">Each assigned employee</option></Select></Field>
            <Field label={f.authScope === "per_employee" ? `Maximum hours per employee per ${per}` : `Team authorized hours per ${per}`} hint={f.authScope === "per_employee" ? "Employees are assigned after the project is created." : undefined}><HoursField value={f.authMinutes} onChange={(x) => set({ authMinutes: x })} /></Field>
          </div>
        )}
      </>}
      <div className="mt-5"><Remark tone={authNote.tone}>{authNote.text}</Remark></div>
    </Section>
  );

  // ---------- Summary ----------
  const rows: [string, ReactNode][] = [];
  const r = (k: string, v: ReactNode) => v && rows.push([k, v]);
  r("Project", <>{name && <b>{name}</b>}{isC ? ` · ${client?.name ?? ""}` : ` · ${f.internalTag}`}</>);
  r("Team", me!.user.name);
  r("Start", fmtDate(f.startDate, { day: "numeric", month: "short", year: "numeric" }));
  if (isC) {
    r("Contracts", `NDA: ${CONTRACT_STATUS_LABEL[f.ndaStatus]} · MSA: ${CONTRACT_STATUS_LABEL[f.msaStatus]}`);
    r("Pricing", f.billing === "hourly" ? "Hourly (time & materials) · Billed in arrears" : f.billing === "fixed" ? "Fixed price · Milestones" : `Retainer · ${f.retainerKind === "hours" ? `${h(f.retainerMinutes) || 0} h block` : "Flat fee"} · per ${PER[f.retainerPeriod]}`);
    r("Billing channel", f.channel === "marketplace" ? `${f.marketplace}${f.contractRef ? ` · ${f.contractRef}` : ""}` : "Direct client");
    r(f.billing === "hourly" ? "Rate" : f.billing === "fixed" ? "Price" : "Fee", f.billing === "hourly" ? `${m(f.hourlyRateMinor)}/h` : f.billing === "fixed" ? m(msTotal) : `${m(f.feeMinor)} per ${PER[f.retainerPeriod]}`);
    const dueTxt = f.dueDays ? `due ${f.dueDays} days after` : "due on receipt";
    r("Invoices", (f.channel === "marketplace" ? `${f.marketplace} · ` : "") + (f.billing === "hourly" ? `${f.cycle === "month" ? "Monthly" : "Weekly"} · ${f.invoiceMode === "manual" ? "manual, by the billing manager" : "automatic at cycle close"}`
      : f.billing === "fixed" ? (f.invoiceMode === "manual" ? "One invoice per milestone, created by the billing manager" : "One invoice per milestone, created now")
      : `every ${PER[f.retainerPeriod]} · ${f.invoiceMode === "manual" ? "manual, by the billing manager" : "automatic at the start of each period"} · ${dueTxt}`));
    if (f.billing === "hourly") r("Client hour cap", f.capOn && f.clientCapMinutes ? `${h(f.clientCapMinutes)} h overall` : "None");
    if (f.billing === "fixed") { r("Total hours", `${h(msHours) || 0} h (sum of milestones)`); r("Milestone invoices", f.invoiceMode === "manual" ? "Manual — billing manager creates each one" : "Automatic — created when the project is saved"); if (ms.length) r("Milestones", ms.map((x) => `${x.label} ${h(x.minutes)} h · ${x.amountMinor ? m(x.amountMinor) : "no charge"}`).join(" · ")); }
    r("Authorization", !f.timeTracking ? "Time tracking off" : f.authEnabled ? `${h(f.authMinutes) || 0} h ${f.authScope === "per_employee" ? "per employee" : "shared"} per ${per}` : "No limit");
  } else r("Hours budget", f.budgetMinutes ? `${h(f.budgetMinutes)} h` : "None");
  const firstPay = isC && f.billing === "retainer" && f.invoiceMode === "auto"
    ? <Remark tone="warn">First {PER[f.retainerPeriod]}'s fee of <b>{m(f.feeMinor)}</b> is {f.channel === "marketplace" ? `requested through ${f.marketplace}` : "invoiced now"}. The project waits in <b>Awaiting payment</b> until it is paid.</Remark>
    : <Remark tone="green">{isC ? "No payment needed before work starts. The project is active right away." : "Internal work is never billed. The project is active right away."}</Remark>;
  const summary = (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-[0_1px_2px_rgba(16,24,40,.05)] xl:sticky xl:top-4">
      <h3 className="mb-4 text-[18px] font-semibold">Summary</h3>
      <dl className="grid grid-cols-[130px_1fr] gap-x-4 gap-y-2.5 text-[14px]">{rows.map(([k, v]) => <Fragment key={k}><dt className="text-[var(--muted)]">{k}</dt><dd>{v}</dd></Fragment>)}</dl>
      <div className="mt-5">{firstPay}</div>
    </section>
  );

  return (
    <>
      <button onClick={() => nav("/projects")} className="mb-4 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--muted)] hover:text-[var(--text)]"><ArrowLeft className="size-4" />Back to projects</button>
      <h1 className="mb-1 text-[24px] font-bold tracking-[-0.02em]">New project</h1>
      <p className="mb-6 text-[14px] text-[var(--muted)]">{prefill.data ? `Onboarding the won lead “${prefill.data.title}”. Name, source and notes are filled in from it.` : "Set up the work, how the client pays, and how much the team can log."}</p>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="grid gap-5">{project}{isC ? billing : hours}</div>
        <div className="grid gap-5">{isC && auth}{summary}</div>
      </div>
      <div className="sticky bottom-0 z-10 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] px-5 py-3.5 shadow-[0_-4px_16px_rgba(15,23,42,.06)]">
        <span className="text-[14px] text-[var(--muted)]">Review the summary, then create the project.</span>
        <span className="flex gap-2"><Button variant="secondary" onClick={() => nav("/projects")}>Cancel</Button><Button busy={busy} disabled={isC && !f.clientId} onClick={submit}>Create project</Button></span>
      </div>
      {err ? <div className="mt-4"><ErrorNote error={err} /></div> : null}
    </>
  );
}
