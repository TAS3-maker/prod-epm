import { htmlToMd } from "../components/RichEditor";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { CONTRACT_STATUS_LABEL, countryCurrency, formatMoney, frequencyPeriod, frequencyShort, frequencySpan, validateMilestone, validateProjectSetup } from "@eszy/shared";
import { get, post, put } from "../lib/api";
import { AccountManagerPicker, AccountPicker, ChannelPicker, ClientPicker, CurrencyPicker, DueDaysPicker } from "../components/Masters";
import { useList } from "../lib/hooks";
import { CyclePicker } from "../components/CyclePicker";
import { useSession } from "../lib/session";
import { Button, Choose, PageTitle, Combobox, ErrorNote, Field, Input, MoneyInput, Textarea, cx, fmtDate, focusFirstError, Spinner, useToast } from "../components/ui";

/**
 * New project, as in the Lead to Payment guide:
 *  01 Project: client or internal work, and the basics.
 *  02 Billing terms: Hourly, Fixed price (milestones) or Retainer; currency, billing channel and invoicing.
 *  03 Employee hour authorization: how much employees can log. It does not change client billing.
 * The team is assigned on the project page once it exists.
 */
type Billing = "hourly" | "fixed" | "retainer";
type Milestone = { id?: string | null; label: string; minutes: number; amountMinor: number; invoiced?: boolean };
const MARKETPLACES = ["Upwork", "Fiverr", "Freelancer.com", "Toptal", "Contra"];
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
  return <div className="flex items-start justify-between gap-5"><div><b className="text-[13.5px]">{title}</b><p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">{text}</p></div><Switch on={on} onChange={onChange} showState={showState} /></div>;
}
function Choice({ on, onPick, title, text, radio }: { on: boolean; onPick: () => void; title: string; text: string; radio?: boolean }) {
  return (
    <button type="button" onClick={onPick} aria-pressed={on} className={cx("flex gap-3 rounded-xl border p-4 text-left transition", on ? "border-[var(--brand)] bg-[var(--brand-soft)]/50 ring-2 ring-[var(--brand)]/15" : "border-[var(--line)] hover:border-[var(--brand-2)]/50")}>
      {radio && <span className={cx("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2", on ? "border-[var(--brand)]" : "border-[var(--muted)]/50")}>{on && <span className="size-2 rounded-full bg-[var(--brand)]" />}</span>}
      <span><b className={cx("block text-[13.5px]", on && !radio && "text-[var(--brand)] dark:text-white")}>{title}</b><span className="mt-1 block text-[13px] text-[var(--muted)]">{text}</span></span>
    </button>
  );
}
function Remark({ tone, children }: { tone: "green" | "blue" | "warn"; children: ReactNode }) {
  return <div className={cx("rounded-xl border px-4 py-3 text-[13px] leading-relaxed", tone === "green" ? "border-[#cdebdc] bg-[#f0faf5] text-[#25704f] dark:bg-[#17623f]/20 dark:text-[#8fd8b2]" : tone === "warn" ? "border-[#fde3b8] bg-[#fff8eb] text-[#8f5d16] dark:bg-[#7a4b00]/20 dark:text-[#f5d08a]" : "border-[#e3e4fb] bg-[#f4f5ff] text-[#4b4f8f] dark:bg-[var(--brand-soft)] dark:text-white")}>{children}</div>;
}
function Section({ n, title, sub, children }: { n: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-[0_1px_2px_rgba(16,24,40,.05)]">
      <h3 className="text-[16px] font-semibold">{n} · {title}</h3><p className="mb-5 mt-1 text-[13px] text-[var(--muted)]">{sub}</p>{children}
    </section>
  );
}

/** New project, or Edit project when there's an :id in the address: the same form, filled in from the project. */
export function NewProject() {
  const { id: editId } = useParams();
  const editing = useQuery({ queryKey: ["project", editId], queryFn: () => get<any>(`/projects/${editId}`), enabled: !!editId });
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { me, has, can } = useSession();
  const home = me!.settings.locale.currency;
  const billingOn = has("projects_billing");
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => get<any[]>("/clients") });
  const leadId = params.get("leadId");
  const prefill = useQuery({ queryKey: ["lead-prefill", leadId], queryFn: () => get<any>(`/leads/${leadId}/prefill`), enabled: !!leadId && can("projects.manage", "projects.billing"), retry: false });
  const today = iso(new Date());

  const [kind, setKind] = useState<"client" | "internal">(billingOn ? "client" : "internal");
  const [f, setF] = useState({
    clientId: params.get("clientId") ?? "", name: "", description: "", sourceId: null as string | null, accountId: null as string | null, communicationTypeIds: [] as string[], startDate: nextMonday(),
    ndaStatus: "not_needed", ndaSignedOn: "", msaStatus: "not_needed", msaSignedOn: "", internalTag: "In-House", budgetMinutes: null as number | null,
    billing: "hourly" as Billing, currency: home, channel: "", marketplace: "Upwork", contractRef: "", invoiceMode: "auto", dueDays: 7,
    hourlyRateMinor: 40_00 as number | null, cycle: "week", capOn: true, clientCapMinutes: 160 * 60 as number | null,
    capMode: "soft" as "soft" | "hard", capModeTouched: false,
    retainerKind: "hours", feeMinor: 2000_00 as number | null, retainerPeriod: "month", firstInvoiceOn: "", retainerMinutes: 40 * 60 as number | null,
    timeTracking: true, authEnabled: true, authPeriod: "week", authScope: "shared", authMinutes: 35 * 60 as number | null,
    salesUserId: params.get("salesUserId"), callerUserId: null as string | null, serviceIds: [] as string[],
    accountManagerId: null as string | null,
  });
  const [ms, setMs] = useState<Milestone[]>([]);
  // Edit: fill the form from the project once it has loaded.
  const loaded = useRef<string | null>(null);
  const hasInvoices = !!editId && (editing.data?.invoices ?? []).some((i: any) => i.status !== "cancelled");
  useEffect(() => {
    const p = editing.data;
    if (!p || loaded.current === p.id) return;
    loaded.current = p.id;
    setKind(p.is_internal ? "internal" : "client");
    const billing: Billing = p.type === "fixed" ? "fixed" : p.type === "retainer" ? "retainer" : "hourly";
    setF((x) => ({ ...x,
      clientId: p.client_id ?? "", name: p.name ?? "", description: htmlToMd(p.description), sourceId: p.source_id ?? null, accountId: p.account_id ?? null,
      communicationTypeIds: p.communication_type_ids ?? [], startDate: String(p.start_date ?? x.startDate).slice(0, 10),
      ndaStatus: p.nda_status ?? "not_needed", ndaSignedOn: String(p.nda_signed_on ?? "").slice(0, 10), msaStatus: p.msa_status ?? "not_needed", msaSignedOn: String(p.msa_signed_on ?? "").slice(0, 10),
      internalTag: p.internal_tag || "In-House", budgetMinutes: p.task_budget_minutes ?? null,
      billing, currency: p.currency ?? home, channel: p.billing_channel ?? "direct", marketplace: p.marketplace || "Upwork", contractRef: p.contract_ref ?? "",
      invoiceMode: p.invoice_mode ?? (p.invoicing === "recurring" ? "auto" : "manual"), dueDays: p.due_days ?? 7,
      hourlyRateMinor: p.hourly_rate_minor ?? null, cycle: p.invoice_frequency ?? "week", capOn: p.client_cap_minutes != null, clientCapMinutes: p.client_cap_minutes ?? 160 * 60,
      capMode: p.cap_mode === "hard" ? "hard" : "soft", capModeTouched: true,
      retainerKind: p.retainer_kind ?? "hours", feeMinor: p.price_minor ?? null, retainerPeriod: p.type === "retainer" ? p.invoice_frequency ?? "month" : x.retainerPeriod,
      firstInvoiceOn: (p.type === "retainer" || p.type === "hourly") ? String(p.invoice_starts_on ?? "").slice(0, 10) : "", retainerMinutes: p.retainer_minutes ?? 40 * 60,
      timeTracking: p.time_tracking !== false, authEnabled: p.billing_cap_minutes != null, authPeriod: p.billing_period ?? "week", authScope: p.auth_scope ?? "shared", authMinutes: p.billing_cap_minutes ?? 35 * 60,
      salesUserId: p.sales_user_id ?? null, callerUserId: p.caller_user_id ?? null, serviceIds: p.service_ids ?? [],
      accountManagerId: p.account_manager_id ?? null,
    }));
    setMs((p.billingLines ?? []).filter((l: any) => l.kind === "plan").map((l: any) => ({ id: l.id, label: l.label, minutes: l.minutes, amountMinor: l.amount_minor ?? 0, invoiced: !!l.invoice_id })));
    if (p.nda_status !== "not_needed" || p.msa_status !== "not_needed") setContractsOpen(true);
  }, [editing.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [msOpen, setMsOpen] = useState(false);
  const [draft, setDraft] = useState<{ label: string; minutes: number | null; amountMinor: number | null }>({ label: "", minutes: 20 * 60, amountMinor: 0 });
  const msErr = validateMilestone(draft, ms);
  const [contractsOpen, setContractsOpen] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [msTried, setMsTried] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const client = (clients.data ?? []).find((c) => c.id === f.clientId);
  // The source isn't asked for: a marketplace project's comes from its marketplace (which has accounts on it, e.g. the
  // Upwork account the work came through); otherwise it's the won lead's, kept as it was.
  const sources = useList("project-sources");
  const mktSource = f.channel === "marketplace" ? (sources.data ?? []).find((x: any) => x.name.trim().toLowerCase() === f.marketplace.trim().toLowerCase()) : undefined;
  const sourceId = mktSource?.id ?? f.sourceId;
  const source = (sources.data ?? []).find((x: any) => x.id === sourceId);
  const needsAccount = !!mktSource;
  const accounts = useList("project-accounts");
  const account = (accounts.data ?? []).find((a: any) => a.id === f.accountId);
  const comms = useList("communication-types");
  const cur = f.currency;
  const m = (minor: number | null | undefined) => formatMoney(minor ?? 0, cur);

  // A client's currency and payment terms become the project's defaults.
  useEffect(() => {
    if (!client || (editId && editing.data?.client_id === client.id)) return;
    set({ currency: countryCurrency(client.country) ?? home, dueDays: client.due_days ?? 7 });
  }, [client?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // From a won lead: name, source, notes and the people who sold it.
  useEffect(() => {
    const l = prefill.data;
    if (!l) return;
    setF((x) => ({ ...x, name: x.name || l.name, sourceId: x.sourceId ?? l.source_id ?? null, description: x.description || l.notes || "", salesUserId: x.salesUserId || l.bringer_id,
      callerUserId: x.callerUserId || l.caller_id || l.converter_id || null, serviceIds: x.serviceIds.length ? x.serviceIds : l.service_ids ?? [],
      accountManagerId: x.accountManagerId ?? l.account_manager_id ?? null }));
  }, [prefill.data]);

  const invCycle = f.billing === "retainer" ? f.retainerPeriod : f.cycle;
  const firstInvoice = f.firstInvoiceOn || (frequencySpan(invCycle)?.unit === "month" ? firstOfNextMonth(f.startDate) : f.startDate);
  const per = f.authPeriod === "month" ? "month" : "week";
  const isC = kind === "client";
  const msHours = ms.reduce((a, x) => a + x.minutes, 0), msTotal = ms.reduce((a, x) => a + x.amountMinor, 0);
  const authOn = f.timeTracking && f.authEnabled;
  const name = f.name;

  // Checks run on save; after a failed save they update live as the fields are fixed.
  const checks = validateProjectSetup({ ...f, kind, milestones: ms, firstInvoiceOn: (f.billing === "retainer" || (f.billing === "hourly" && f.invoiceMode === "auto")) ? firstInvoice : null, ndaSignedOn: f.ndaStatus === "signed" ? f.ndaSignedOn || today : null, msaSignedOn: f.msaStatus === "signed" ? f.msaSignedOn || today : null } as any);
  const serverFe = (err as any)?.fields ?? {};
  const E: Record<string, string | undefined> = { ...Object.fromEntries(Object.entries(serverFe).map(([k, v]: any) => [k, v?.[0]])), ...(tried ? checks : {}) };
  const submit = async () => {
    setTried(true); setErr(null);
    if (Object.keys(checks).length) { focusFirstError(); return; }
    setBusy(true);
    try {
      const r = await (editId ? put : post)(editId ? `/projects/${editId}/setup` : "/projects/setup", {
        kind, clientId: isC ? f.clientId || null : null, name: f.name, description: f.description, sourceId: isC ? sourceId : null,
        accountId: isC && needsAccount ? f.accountId : null, communicationTypeIds: isC ? f.communicationTypeIds : [], startDate: f.startDate,
        leadId, salesUserId: f.salesUserId || null, callerUserId: f.callerUserId, serviceIds: f.serviceIds,
        ndaStatus: f.ndaStatus, ndaSignedOn: f.ndaStatus === "signed" ? f.ndaSignedOn || today : null, msaStatus: f.msaStatus, msaSignedOn: f.msaStatus === "signed" ? f.msaSignedOn || today : null,
        internalTag: f.internalTag, budgetMinutes: f.budgetMinutes,
        accountManagerId: isC && me?.amPerProject ? f.accountManagerId : null,
        billing: f.billing, currency: f.currency, channel: f.channel, marketplace: f.channel === "marketplace" ? f.marketplace : "", contractRef: f.contractRef,
        invoiceMode: f.invoiceMode, dueDays: f.dueDays, hourlyRateMinor: f.hourlyRateMinor, cycle: f.cycle, clientCapMinutes: f.capOn ? f.clientCapMinutes : null,
        capMode: f.capModeTouched ? f.capMode : (f.billing === "fixed" ? "hard" : "soft"),
        milestones: ms.map(({ invoiced, ...x }) => x), retainerKind: f.retainerKind, feeMinor: f.feeMinor, retainerPeriod: f.retainerPeriod, firstInvoiceOn: firstInvoice, retainerMinutes: f.retainerKind === "hours" ? f.retainerMinutes : null,
        timeTracking: f.timeTracking, authEnabled: f.authEnabled, authPeriod: f.authPeriod, authScope: f.authScope, authMinutes: authOn ? f.authMinutes : null,
      });
      const verb = editId ? "saved" : "created";
      toast(r.invoices?.length ? `${r.project.name} ${verb} · ${r.invoices.length} invoice${r.invoices.length > 1 ? "s" : ""}` : `${r.project.name} ${verb}`);
      if (editId) { qc.invalidateQueries({ queryKey: ["project", editId] }); qc.invalidateQueries({ queryKey: ["projects"] }); }
      nav(`/projects/${r.project.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  // ---------- 01 Project ----------
  const project = (
    <Section n="01" title="Project" sub="Client or internal work, and the basics.">
      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        {billingOn && <Choice radio on={isC} onPick={() => !hasInvoices && setKind("client")} title="Client project" text="Work for a client. Billed; invoices and caps apply." />}
        <Choice radio on={!isC} onPick={() => !hasInvoices && setKind("internal")} title="Internal work" text="Your own work, not billed: company work (In-House) or your products (Product-Lab)." />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {isC && <Field label="Client" required error={E.clientId}><ClientPicker value={f.clientId || null} onChange={(x) => set({ clientId: x ?? "" })} /></Field>}
        <Field label="Project name" required error={E.name} className={isC ? "" : "sm:col-span-2"}><Input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder={isC ? "e.g. Website redesign" : "e.g. TAS website, lookOn v2"} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea mention rows={5} value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="Scope, goals and what is delivered." /></Field>
        {!isC && <Field label="Activity tag" hint="Every hour on this project gets this tag."><Combobox value={f.internalTag} clearable={false} onChange={(x) => set({ internalTag: x ?? "In-House" })} onCreate={async (n) => n} options={[...new Set(["In-House", "Product-Lab", f.internalTag])].map((t) => ({ value: t, label: t }))} /></Field>}
        <Field label="Start date" required error={E.startDate}><Input type="date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
        {isC && <Field label="Communication types" className="sm:col-span-2" hint="How you talk to the client. Pick several, or type a new one and choose Add."><ChannelPicker value={f.communicationTypeIds} onChange={(x) => set({ communicationTypeIds: x })} placeholder="Search communications" /></Field>}
      </div>
      {isC && (
        <div className="mt-5 rounded-xl border border-[var(--line)]">
          <button type="button" onClick={() => setContractsOpen(!contractsOpen)} className="flex w-full items-center gap-2 px-4 py-3 text-left text-[13.5px] font-semibold">
            <span className={cx("text-[11px] text-[var(--muted)] transition", contractsOpen && "rotate-90")}>▸</span>Contracts (NDA, MSA) <span className="font-normal text-[var(--muted)]">· optional</span>
          </button>
          {contractsOpen && (
            <div className="grid gap-4 border-t border-[var(--line)] p-4 sm:grid-cols-2">
              {([["nda", "NDA", "Non-disclosure agreement"], ["msa", "MSA", "Master services agreement"]] as const).map(([k, l, full]) => (
                <Field key={k} label={`${l} · ${full}`} error={E[`${k}SignedOn`]}>
                  <div className="flex gap-2">
                    <div className="min-w-0 flex-1"><Choose value={(f as any)[`${k}Status`]} onChange={(v) => set({ [`${k}Status`]: v } as any)} options={Object.entries(CONTRACT_STATUS_LABEL)} /></div>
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
  const curSel = <Field label="Currency" required error={E.currency}><CurrencyPicker value={f.currency} onChange={(c) => set({ currency: c })} /></Field>;
  const chSel = <Field label="Billing channel" required error={E.channel}><Choose value={f.channel} placeholder="Direct client or marketplace" onChange={(v) => set({ channel: v })} options={[["direct", "Direct Client"], ["marketplace", "Marketplace"]]} /></Field>;
  const mkt = f.channel === "marketplace" && (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label="Marketplace" required error={E.marketplace}><Combobox value={f.marketplace} clearable={false} onChange={(x) => set({ marketplace: x ?? "Upwork" })} onCreate={async (n) => n} options={[...new Set([...MARKETPLACES, f.marketplace])].map((x) => ({ value: x, label: x }))} /></Field>
      <Field label="Contract ID · optional"><Input value={f.contractRef} onChange={(e) => set({ contractRef: e.target.value })} placeholder="e.g. UPW-AG-2401" /></Field>
      {mktSource && <Field label={`${mktSource.name} account · optional`} hint={`The ${mktSource.name} account this work came through. Type “1046 shop name” and choose Add for a new one.`}><AccountPicker value={f.accountId} onChange={(x) => set({ accountId: x })} sourceId={mktSource.id} /></Field>}
    </div>
  );
  const dueSel = <Field label="Payment due" error={E.dueDays}><DueDaysPicker value={f.dueDays} onChange={(d) => set({ dueDays: d })} /></Field>;
  // Account managers are set per project (not on the client) when the Account Manager role is configured that way.
  const amSel = me?.amPerProject ? <Field label="Account manager" info="Who does this project's billing. An Account Manager gets the project in their accounts."><AccountManagerPicker value={f.accountManagerId} onChange={(x) => set({ accountManagerId: x })} /></Field> : null;
  // Soft caps log over-cap hours as non-billable; hard caps block logging once the cap is reached.
  const setCapMode = (m: "soft" | "hard") => set({ capMode: m, capModeTouched: true });
  const capModeChoice = (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <Choice on={f.capMode === "soft"} onPick={() => setCapMode("soft")} title="Soft cap" text="Extra hours can still be logged — they're just marked non-billable." />
      <Choice on={f.capMode === "hard"} onPick={() => setCapMode("hard")} title="Hard cap" text="Block the sheet once the cap is reached. No hours past it." />
    </div>
  );
  const remarks: [("green" | "blue" | "warn"), ReactNode][] = [];
  if (f.channel === "marketplace") remarks.push(["blue", `Invoices are still created here and tagged ${f.marketplace}${f.contractRef ? ` · ${f.contractRef}` : ""}, so you can match them to the marketplace's billing. Record each payout as the payment.`]);
  let terms: ReactNode = null;
  if (f.billing === "hourly") {
    const cap = f.capOn && f.clientCapMinutes ? f.clientCapMinutes : null;
    remarks.push(["green", `Each invoice = approved billable hours × ${m(f.hourlyRateMinor)}/h. ${cap ? `The client pays for up to ${h(cap)} h in total (max ${m(Math.round(((f.hourlyRateMinor ?? 0) * cap) / 60))}).` : "No client hour cap: every approved hour is billable."}`]);
    remarks.push(["blue", f.invoiceMode === "manual" ? "Manual: the billing manager creates each invoice from the project, for the approved hours not yet invoiced." : `Automatic creates the invoice at cycle close (${frequencyShort(f.cycle).toLowerCase()}), for the hours approved in that ${frequencyPeriod(f.cycle)}.`]);
    terms = <>
      <div className="grid gap-4 sm:grid-cols-2">
        {curSel}{chSel}{amSel}
        <Field label={`Client hourly rate (${cur})`} required error={E.hourlyRateMinor}><MoneyInput currency={cur} value={f.hourlyRateMinor} onChange={(x) => set({ hourlyRateMinor: x })} /></Field>
        <Field label="Billing cycle" required error={E.cycle}><CyclePicker value={f.cycle} onChange={(c) => set({ cycle: c, firstInvoiceOn: "" })} /></Field>
        <Field label="Invoice creation"><Choose value={f.invoiceMode} onChange={(v) => set({ invoiceMode: v })} options={[["auto", "Automatic — cycle close"], ["manual", "Manual — billing manager"]]} /></Field>
        {f.invoiceMode === "auto" && <Field label="First invoice" error={E.firstInvoiceOn} hint="Sets which day each cycle closes on."><Input type="date" value={firstInvoice} onChange={(e) => set({ firstInvoiceOn: e.target.value })} /></Field>}
        {dueSel}
      </div>
      {mkt}
      <div className="my-5 h-px bg-[var(--line)]" />
      <SwitchLine title="Overall cap" text="Billable hours the client pays for across the whole project. Extra hours are logged but not billed." on={f.capOn} onChange={(v) => set({ capOn: v })} showState />
      {f.capOn && <div className="mt-3 grid gap-4 sm:grid-cols-2"><Field label="Billable hours overall" required error={E.clientCapMinutes}><HoursField value={f.clientCapMinutes} onChange={(x) => set({ clientCapMinutes: x })} /></Field></div>}
      {f.capOn && capModeChoice}
      {!f.capOn && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Project hours for tasks" error={E.budgetMinutes} hint="Not billed: shared out between the project's tasks. Leave empty if you don't split the work into tasks."><HoursField value={f.budgetMinutes} onChange={(x) => set({ budgetMinutes: x })} /></Field>
        </div>
      )}
    </>;
  } else if (f.billing === "fixed") {
    remarks.push(["green", `Total milestone value ${m(msTotal)} for ${h(msHours) || 0} approved hours${msHours ? ` (${m(Math.round((msTotal * 60) / msHours))} per approved hour)` : ""}. ${f.invoiceMode === "manual" ? "The billing manager creates each milestone's invoice from the project page when it's ready." : `Saving creates an invoice for each milestone immediately; a ${m(0)} milestone gets no charge.`} The billing manager records full or partial payments on each invoice.`]);
    remarks.push(["blue", "Fixed-price billing is based on the milestone amounts, not logged hours. Employees can't log more than the milestones' approved hours."]);
    terms = <>
      <div className="grid gap-4 sm:grid-cols-2">
        {curSel}{chSel}{amSel}
        <Field label="Invoice creation"><Choose value={f.invoiceMode} onChange={(v) => set({ invoiceMode: v })} options={[["auto", "Automatic — when project is saved"], ["manual", "Manual — billing manager"]]} /></Field>
        {dueSel}
      </div>
      {mkt}
      <div className="mt-5" data-invalid={E.milestones ? "true" : undefined}><b className="text-[13.5px]">Fixed-price milestones / tasks</b>{E.milestones && <span className="ml-2 text-[12.5px] font-semibold text-[#b4441f]">{E.milestones}</span>}<p className="text-[13px] text-[var(--muted)]">Each milestone has its own approved hours and client price.</p></div>
      <table className="mt-3 w-full text-[13.5px]">
        <thead><tr className="border-b border-[var(--line)] text-left text-[12.5px] text-[var(--muted)]"><th className="py-2 font-medium">Task / milestone</th><th className="py-2 text-right font-medium">Hours</th><th className="py-2 text-right font-medium">Price</th><th className="py-2 text-right font-medium">Used</th><th className="py-2 pl-4 font-medium">Invoice</th><th /></tr></thead>
        <tbody>
          {ms.length ? ms.map((x, i) => (
            <tr key={i} className="border-b border-[var(--line)]">
              <td className="py-2.5"><b>{x.label}</b><div className="text-[12.5px] text-[var(--muted)]">{h(x.minutes)} h remaining</div></td>
              <td className="py-2.5 text-right tabnum">{h(x.minutes)} h</td><td className="py-2.5 text-right tabnum">{m(x.amountMinor)}</td><td className="py-2.5 text-right tabnum">0 h</td>
              <td className="py-2.5 pl-4"><span className="rounded-full bg-[var(--bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--muted)]">{x.invoiced ? "Invoiced" : x.amountMinor ? (f.invoiceMode === "manual" ? "Manual" : "On save") : "No charge"}</span></td>
              <td className="py-2.5 text-right">{x.invoiced ? <span className="text-[12.5px] text-[var(--muted)]">Locked</span> : <button type="button" className="text-[13px] font-semibold text-[var(--brand)] hover:underline" onClick={() => setMs(ms.filter((_, j) => j !== i))}>Remove</button>}</td>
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
            <Field label="Task / milestone name" required error={msTried ? msErr.label : undefined}><Input autoFocus value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="e.g. Design & setup" /></Field>
            <Field label="Approved work hours" required error={msTried ? msErr.minutes : undefined}><HoursField value={draft.minutes} onChange={(x) => setDraft({ ...draft, minutes: x })} /></Field>
            <Field label={`Client price (${cur})`} error={msTried ? msErr.amountMinor : undefined}><MoneyInput currency={cur} value={draft.amountMinor} onChange={(x) => setDraft({ ...draft, amountMinor: x })} /></Field>
          </div>
          <p className="my-3 text-[13px] text-[var(--muted)]">{f.invoiceMode === "manual" ? "The billing manager invoices it from the project when it's done." : "Its invoice is created when you save the project. A price of 0 makes it a no-charge milestone."}</p>
          <Button onClick={() => { setMsTried(true); if (Object.keys(msErr).length) return; setMs([...ms, { label: draft.label.trim(), minutes: draft.minutes!, amountMinor: draft.amountMinor ?? 0 }]); setDraft({ label: "", minutes: 20 * 60, amountMinor: 0 }); setMsOpen(false); setMsTried(false); }}>Add milestone</Button>
        </div>
      )}
      {capModeChoice}
    </>;
  } else {
    remarks.push(["green", `${m(f.feeMinor)} is billed upfront at the start of every ${frequencyPeriod(f.retainerPeriod)}, starting ${fmtDate(firstInvoice, { day: "numeric", month: "short" })}.`]);
    remarks.push(["blue", f.invoiceMode === "manual" ? "Manual: no invoice is created automatically. The billing manager creates each period's invoice from the project page; the project starts right away." : "Automatic: the first invoice is created on save and a new one at the start of each period."]);
    remarks.push(["blue", f.retainerKind === "hours" ? `Hourly retainer: the fee covers ${h(f.retainerMinutes) || 0} h each ${frequencyPeriod(f.retainerPeriod)}. Hours above that are logged but not billed; unused hours expire.` : "Fixed retainer: a flat fee. Hours are tracked to measure profit, never billed."]);
    terms = <>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Choice on={f.retainerKind === "hours"} onPick={() => set({ retainerKind: "hours" })} title="Hourly retainer" text="A set number of hours each period" />
        <Choice on={f.retainerKind === "flat"} onPick={() => set({ retainerKind: "flat" })} title="Fixed retainer" text="A flat fee, no hour count" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {curSel}{chSel}{amSel}
        <Field label={`Fee (${cur})`} required error={E.feeMinor}><MoneyInput currency={cur} value={f.feeMinor} onChange={(x) => set({ feeMinor: x })} /></Field>
        <Field label="Billed every" required error={E.retainerPeriod}><CyclePicker value={f.retainerPeriod} onChange={(c) => set({ retainerPeriod: c, firstInvoiceOn: "" })} /></Field>
        <Field label="First invoice" error={E.firstInvoiceOn}><Input type="date" value={firstInvoice} onChange={(e) => set({ firstInvoiceOn: e.target.value })} /></Field>
        <Field label="Invoice creation"><Choose value={f.invoiceMode} onChange={(v) => set({ invoiceMode: v })} options={[["auto", "Automatic — start of each period"], ["manual", "Manual — billing manager"]]} /></Field>
        {dueSel}
        {f.retainerKind === "hours" && <Field label={`Hours per ${frequencyPeriod(f.retainerPeriod)}`} required error={E.retainerMinutes}><HoursField value={f.retainerMinutes} onChange={(x) => set({ retainerMinutes: x })} /></Field>}
      </div>
      {f.retainerKind === "hours" && capModeChoice}
      {mkt}
    </>;
  }
  const billing = (
    <Section n="02" title="Billing terms" sub="Contract, billing channel and invoicing.">
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {([["hourly", "Hourly", "Pay per hour worked"], ["fixed", "Fixed price", "One price, paid by milestone"], ["retainer", "Retainer", "A fixed fee every period"]] as const).map(([k, t, d]) => (
          <Choice key={k} on={f.billing === k} onPick={() => { if (!hasInvoices) set({ billing: k, invoiceMode: "auto" }); }} title={t} text={hasInvoices && f.billing !== k ? "Locked: this project has invoices" : d} />
        ))}
      </div>
      {terms}
      <div className="mt-5 grid gap-3">{remarks.map(([t, x], i) => <Remark key={i} tone={t}>{x}</Remark>)}</div>
    </Section>
  );
  const hours = (
    <Section n="02" title="Hours" sub="Hours budget for this work.">
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Hours budget" error={E.budgetMinutes} hint="Shared out between the project's tasks. Leave empty for no budget."><HoursField value={f.budgetMinutes} onChange={(x) => set({ budgetMinutes: x })} placeholder="No budget" /></Field></div>
    </Section>
  );

  // ---------- 03 Employee hour authorization ----------
  const authNote = (() => {
    if (!f.timeTracking) return { tone: "warn" as const, text: "Time tracking is off: this project is hidden from employee time entry." };
    if (!f.authEnabled) return { tone: "warn" as const, text: "No authorization set: employees can log unlimited hours." };
    const who = f.authScope === "per_employee" ? `Each assigned employee can log up to ${h(f.authMinutes) || 0} h a ${per}.` : `Hours are shared across all employees assigned to this project.`;
    const capWord = f.capMode === "hard" ? "A hard cap blocks logging once the cap is reached." : "A soft cap lets hours past it be logged as non-billable.";
    const tail = f.billing === "fixed" ? ` Each milestone's approved hours also apply. ${capWord}` : f.billing === "retainer" ? (f.retainerKind === "flat" ? " Hours are tracked to measure profit, never billed." : ` The retainer covers ${h(f.retainerMinutes) || 0} h each ${frequencyPeriod(f.retainerPeriod)}. ${capWord}`) : (f.capOn ? ` ${capWord}` : " No overall cap set.");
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
            <Field label="Authorization period"><Choose value={f.authPeriod} onChange={(v) => set({ authPeriod: v })} options={[["week", "Weekly"], ["month", "Monthly"]]} /></Field>
            <Field required error={E.authMinutes} label={f.authScope === "per_employee" ? `Maximum hours per employee per ${per}` : `Team authorized hours per ${per}`} hint={f.authScope === "per_employee" ? "Employees are assigned after the project is created." : undefined}><HoursField value={f.authMinutes} onChange={(x) => set({ authMinutes: x })} /></Field>
          </div>
        )}
      </>}
      <div className="mt-5"><Remark tone={authNote.tone}>{authNote.text}</Remark></div>
    </Section>
  );

  // ---------- Summary ----------
  const rows: [string, ReactNode][] = [];
  const r = (k: string, v: ReactNode) => v && rows.push([k, v]);
  r("Project", name || (isC ? client : true) ? <>{name ? <b>{name}</b> : <span className="text-[var(--muted)]">Unnamed</span>}{isC ? (client ? ` · ${client.name}` : "") : ` · ${f.internalTag}`}</> : <span className="text-[var(--muted)]">Not set yet</span>);
  r("Start", fmtDate(f.startDate, { day: "numeric", month: "short", year: "numeric" }));
  if (isC) {
    r("Contracts", `NDA: ${CONTRACT_STATUS_LABEL[f.ndaStatus]} · MSA: ${CONTRACT_STATUS_LABEL[f.msaStatus]}`);
    r("Pricing", f.billing === "hourly" ? "Hourly (time & materials) · Billed in arrears" : f.billing === "fixed" ? "Fixed price · Milestones" : `Retainer · ${f.retainerKind === "hours" ? `${h(f.retainerMinutes) || 0} h block` : "Flat fee"} · per ${frequencyPeriod(f.retainerPeriod)}`);
    if (source && !mktSource) r("Source", needsAccount && account ? `${source.name} · ${account.account_ref ? `ID: ${account.account_ref} (${account.name})` : account.name}` : source.name);
    if (f.communicationTypeIds.length) r("Communication", (comms.data ?? []).filter((c: any) => f.communicationTypeIds.includes(c.id)).map((c: any) => c.name).join(", "));
    r("Billing channel", f.channel === "marketplace" ? `${f.marketplace}${account ? ` · ${account.account_ref ? `ID: ${account.account_ref} (${account.name})` : account.name}` : ""}${f.contractRef ? ` · ${f.contractRef}` : ""}` : f.channel === "direct" ? "Direct client" : "Not picked yet");
    r(f.billing === "hourly" ? "Rate" : f.billing === "fixed" ? "Price" : "Fee", f.billing === "hourly" ? `${m(f.hourlyRateMinor)}/h` : f.billing === "fixed" ? m(msTotal) : `${m(f.feeMinor)} per ${frequencyPeriod(f.retainerPeriod)}`);
    const dueTxt = f.dueDays ? `due ${f.dueDays} days after` : "due on receipt";
    r("Invoices", (f.channel === "marketplace" ? `${f.marketplace} · ` : "") + (f.billing === "hourly" ? `${frequencyShort(f.cycle)} · ${f.invoiceMode === "manual" ? "manual, by the billing manager" : "automatic at cycle close"}`
      : f.billing === "fixed" ? (f.invoiceMode === "manual" ? "One invoice per milestone, created by the billing manager" : "One invoice per milestone, created now")
      : `every ${frequencyPeriod(f.retainerPeriod)} · ${f.invoiceMode === "manual" ? "manual, by the billing manager" : "automatic at the start of each period"} · ${dueTxt}`));
    if (f.billing === "hourly") r("Client hour cap", f.capOn && f.clientCapMinutes ? `${h(f.clientCapMinutes)} h overall` : "None");
    if (f.billing === "fixed") { r("Total hours", `${h(msHours) || 0} h (sum of milestones)`); r("Milestone invoices", f.invoiceMode === "manual" ? "Manual — billing manager creates each one" : "Automatic — created when the project is saved"); if (ms.length) r("Milestones", ms.map((x) => `${x.label} ${h(x.minutes)} h · ${x.amountMinor ? m(x.amountMinor) : "no charge"}`).join(" · ")); }
    r("Authorization", !f.timeTracking ? "Time tracking off" : f.authEnabled ? `${h(f.authMinutes) || 0} h ${f.authScope === "per_employee" ? "per employee" : "shared"} per ${per}` : "No limit");
  } else r("Hours budget", f.budgetMinutes ? `${h(f.budgetMinutes)} h` : "None");
  const firstPay = isC && f.billing === "retainer" && f.invoiceMode === "auto"
    ? <Remark tone="warn">First {frequencyPeriod(f.retainerPeriod)}'s fee of <b>{m(f.feeMinor)}</b> is {f.channel === "marketplace" ? `requested through ${f.marketplace}` : "invoiced now"}. The project waits in <b>Awaiting payment</b> until it is paid.</Remark>
    : <Remark tone="green">{isC ? "No payment needed before work starts. The project is active right away." : "Internal work is never billed. The project is active right away."}</Remark>;
  const summary = (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-[0_1px_2px_rgba(16,24,40,.05)] xl:sticky xl:top-4">
      <h3 className="mb-4 text-[16px] font-semibold">Summary</h3>
      <dl className="grid grid-cols-[130px_1fr] gap-x-4 gap-y-2.5 text-[13.5px]">{rows.map(([k, v]) => <Fragment key={k}><dt className="text-[var(--muted)]">{k}</dt><dd>{v}</dd></Fragment>)}</dl>
      <div className="mt-5">{firstPay}</div>
    </section>
  );

  if (editId && (editing.isLoading || !editing.data)) return <Spinner page />;
  return (
    <>
      <PageTitle back={{ to: editId ? `/projects/${editId}` : "/projects", label: editId ? "Back to the project" : "Back to projects" }} title={editId ? `Edit project${editing.data ? ` · ${editing.data.name}` : ""}` : "New project"} sub={editId ? (hasInvoices ? "This project has invoices, so its pricing and currency stay as they are. Everything else can change." : "Change the work, how the client pays, and how much the team can log.") : prefill.data ? `Onboarding the won lead “${prefill.data.title}”. Name, source and notes are filled in from it.` : "Set up the work, how the client pays, and how much the team can log."} />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="grid gap-5">{project}{isC ? billing : hours}</div>
        <div className="grid gap-5">{isC && auth}{summary}</div>
      </div>
      <div className="sticky bottom-0 z-10 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] px-5 py-3.5 shadow-[0_-4px_16px_rgba(15,23,42,.06)]">
        <span className="text-[13.5px] text-[var(--muted)]">{editId ? "Review the summary, then save your changes." : "Review the summary, then create the project."}</span>
        <span className="flex gap-2"><Button variant="secondary" onClick={() => nav(editId ? `/projects/${editId}` : "/projects")}>Cancel</Button><Button busy={busy} onClick={submit}>{editId ? "Save changes" : "Create project"}</Button></span>
      </div>
      {err ? <div className="mt-4"><ErrorNote error={err} /></div> : null}
    </>
  );
}
