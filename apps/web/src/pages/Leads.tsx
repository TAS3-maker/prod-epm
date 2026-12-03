import { ActivityLog } from "../components/ActivityLog";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, CalendarClock, CalendarDays, Check, Factory, Flag, Globe, Headset, Link2, Mail, MapPin, Package, Pencil, Phone, PhoneCall, Plus, ShieldCheck, Tag, Trophy, Upload, User, UserPlus, Wallet, X } from "lucide-react";
import { ImportModal } from "./People";
import { Chip, PropRow, RecordActivityPanel, RecordHeader } from "./ProjectParts";
import { validateCall, validateLead, LEAD_CLOSED, LEAD_MANUAL_STAGES, LEAD_STATUS_LABEL, countryCurrency, countryName, formatMoney, onboardingState } from "@eszy/shared";
import { get, post, put, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { CountrySelect, CurrencyPicker, IndustryPicker, LostReasonPicker, ServicePicker, SourcePicker, UserPicker } from "../components/Masters";
import {
  asFieldErrors, focusFirstError, Choose, Button, Card, Checkbox, Combobox, cx, DataTable, ErrorNote, Field, Input, Modal, MoneyInput, PageHeader, Pill, Segmented, Spinner, Tabs, Textarea,
  fmtDate, fmtDateTime, useToast, RichText, type Column,
} from "../components/ui";

const label = (s: string) => LEAD_STATUS_LABEL[s] ?? s;
/** Stages on the pipeline board, in order. Pending and rejected leads aren't in the pipeline yet (or ever). */
const BOARD = ["new", "contacted", "follow_up", "qualified", "proposal_sent", "negotiation", "converted", "lost"];
/** The stage bar on a lead: follow-up is a kind of Contacted, so it lights up that step. */
const BAR = ["pending_approval", "new", "contacted", "qualified", "proposal_sent", "negotiation", "converted", "onboarded"];
const barIndex = (s: string) => (s === "follow_up" ? BAR.indexOf("contacted") : BAR.indexOf(s));
const budget = (l: any, fallback: string) => (l.estimated_value_minor == null ? null : formatMoney(l.estimated_value_minor, l.budget_currency || fallback));

export function Leads() {
  const { can, me } = useSession();
  const cur = me!.settings.locale.currency;
  const approver = can("leads.approve");
  const [tab, setTab] = useState<string>("open");
  const [view, setView] = useState<"list" | "board">("list");
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [review, setReview] = useState<{ lead: any; kind: "approve" | "reject" } | null>(null);
  const q = useQuery({ queryKey: ["leads", "all"], queryFn: () => get<any[]>("/leads") });
  const all = q.data ?? [];
  const count = (s: string) => all.filter((l) => l.status === s).length;
  const openRows = all.filter((l) => !["pending_approval", "rejected"].includes(l.status));
  const rows = tab === "open" ? openRows : all.filter((l) => l.status === tab);
  const pending = count("pending_approval");

  const cols: Column<any>[] = [
    { key: "l", header: "Lead", cell: (l) => <>{l.title}<div className="text-[12.5px] font-normal text-[var(--muted)]">{[l.contact_name, l.company].filter(Boolean).join(", ")}</div></>, sort: (l) => l.title, text: (l) => `${l.title} ${l.contact_name ?? ""} ${l.company ?? ""} ${l.email ?? ""}`, filter: false },
    { key: "src", header: "Source", cell: (l) => <>{l.source_name ?? "—"}{l.source_detail && <div className="text-[12.5px] text-[var(--muted)]">{l.source_detail}</div>}</>, sort: (l) => l.source_name ?? "", filter: (l) => l.source_name ?? "None" },
    { key: "dir", header: "Direction", cell: (l) => (l.direction === "outbound" ? "Outbound" : "Inbound"), filter: (l) => (l.direction === "outbound" ? "Outbound" : "Inbound"), optional: true },
    { key: "b", header: "Brought by", cell: (l) => l.bringer_name ?? "—", sort: (l) => l.bringer_name ?? "", text: (l) => l.bringer_name ?? "" },
    { key: "cl", header: "Caller", cell: (l) => l.caller_name ?? <span className="text-[var(--muted)]">Not assigned</span>, sort: (l) => l.caller_name ?? "", filter: (l) => l.caller_name ?? "Not assigned" },
    { key: "ind", header: "Industry · services", optional: true, cell: (l) => <>{l.industry_name ?? "—"}{l.service_names?.length > 0 && <div className="text-[12.5px] text-[var(--muted)]">{l.service_names.join(", ")}</div>}</>, text: (l) => `${l.industry_name ?? ""} ${(l.service_names ?? []).join(" ")}`, filter: (l) => l.industry_name ?? "None" },
    { key: "co", header: "Country", optional: true, cell: (l) => countryName(l.country) || "—", filter: (l) => countryName(l.country) || "None" },
    { key: "bud", header: "Budget", cell: (l) => budget(l, cur) ?? <span className="text-[var(--muted)]">—</span>, sort: (l) => Number(l.estimated_value_minor ?? -1), align: "right", filter: false },
    { key: "cv", header: "Converted by", cell: (l) => l.converter_name ?? "—", sort: (l) => l.converter_name ?? "", optional: true },
    { key: "cli", header: "Client", cell: (l) => (l.client_id ? <Link to={`/clients/${l.client_id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-[var(--brand)] hover:underline dark:text-[var(--accent)]">{l.client_name}</Link> : <span className="text-[var(--muted)]">—</span>), sort: (l) => l.client_name ?? "", text: (l) => l.client_name ?? "", filter: false, optional: true },
    { key: "n", header: "Calls", cell: (l) => l.call_count, sort: (l) => l.call_count, align: "right", optional: true },
    { key: "f", header: "Next follow-up", cell: (l) => (l.next_follow_up_at ? fmtDateTime(l.next_follow_up_at) : "—"), sort: (l) => l.next_follow_up_at ?? "" },
    { key: "c", header: "Added", cell: (l) => fmtDate(l.created_at), sort: (l) => l.created_at ?? "", optional: tab !== "pending_approval" },
    { key: "s", header: "Stage", cell: (l) => <>{<Pill status={l.status}>{label(l.status)}</Pill>}{l.status === "lost" && l.lost_reason_name && <div className="mt-0.5 text-[12px] text-[var(--muted)]">{l.lost_reason_name}</div>}{l.status === "rejected" && l.rejection_comment && <div className="mt-0.5 max-w-56 truncate text-[12px] text-[var(--muted)]" title={l.rejection_comment}>{l.rejection_comment}</div>}</>, sort: (l) => BOARD.indexOf(l.status), filter: (l) => label(l.status) },
    {
      key: "act", header: "", hide: !(approver && tab === "pending_approval"), cell: (l) => (
        <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="secondary" onClick={() => setReview({ lead: l, kind: "reject" })}><X />Reject</Button>
          <Button size="sm" onClick={() => setReview({ lead: l, kind: "approve" })}><Check />Approve</Button>
        </div>
      ),
    },
  ];
  const tabs = [
    { id: "open", label: "All leads", count: openRows.length },
    { id: "pending_approval", label: "Pending approval", count: pending, hide: !pending && !approver },
    ...["new", "contacted", "follow_up", "qualified", "proposal_sent", "negotiation", "converted", "onboarded", "lost", "rejected"].map((s) => ({ id: s, label: label(s), count: count(s), hide: s === "rejected" && !count(s) })),
  ];
  return (
    <>
      <PageHeader title="Leads" sub={can("leads.view_all") ? "Every lead in the company. New leads wait for the Sales TL's approval before anyone works on them." : "Leads you brought in, and leads assigned to you to call."}
        actions={<>
          <Segmented<"list" | "board"> value={view} onChange={setView} options={[{ id: "list", label: "List" }, { id: "board", label: "Pipeline" }]} />
          {can("leads.create") && can("import_export") && <Button variant="secondary" onClick={() => setImporting(true)}><Upload />Import</Button>}
          {can("leads.create") && <Button onClick={() => setOpen(true)}><Plus />New lead</Button>}
        </>} />
      <ImportModal open={importing} onClose={() => setImporting(false)} entity="leads" title="Import leads" invalidate={["leads"]} />
      {approver && pending > 0 && tab !== "pending_approval" && (
        <button onClick={() => { setTab("pending_approval"); setView("list"); }} className="mb-4 flex w-full items-center justify-between rounded-xl border border-[#f0c36d]/60 bg-[#fff7e6] px-4 py-3 text-left text-[13.5px] text-[#7a4b00] dark:bg-[#7a4b00]/20 dark:text-[#f5d08a]">
          <span><b>{pending} new lead{pending > 1 ? "s" : ""}</b> waiting for your approval. Nobody works on them until you approve.</span><span className="font-semibold">Review →</span>
        </button>
      )}
      {view === "board" ? <LeadBoard leads={openRows} currency={cur} /> : (
        <>
          <Tabs value={tab} onChange={setTab} tabs={tabs} />
          {tab === "pending_approval" && <p className="mb-3 text-[13px] text-[var(--muted)]">Check each lead is genuine. Approved leads move to New; rejected leads need a comment and never enter the pipeline.</p>}
          <DataTable rows={rows} loading={q.isLoading} rowKey={(l: any) => l.id} rowHref={(l: any) => `/leads/${l.id}`} searchPlaceholder="Search title, company, contact or email" exportName="leads" tableId="leads"
            empty={tab === "pending_approval" ? "No leads waiting for approval." : "No leads here yet."} initialSort={{ key: "c", dir: "desc" }} dateFilter="c" columns={cols} />
        </>
      )}
      <LeadForm open={open} onClose={() => setOpen(false)} />
      <ReviewModal review={review} onClose={() => setReview(null)} />
    </>
  );
}

function LeadBoard({ leads, currency }: { leads: any[]; currency: string }) {
  const nav = useNavigate();
  return (
    <div className="no-scrollbar grid auto-cols-[minmax(220px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {BOARD.map((s) => {
        const ls = leads.filter((l) => l.status === s);
        return (
          <div key={s} className="min-h-60 rounded-2xl border border-[var(--line)] bg-[var(--bg)]/60 p-2.5">
            <div className="mb-2 flex items-center justify-between px-1.5 text-[13px] font-bold"><span>{label(s)}</span><span className="rounded-full bg-[var(--card)] px-2 text-[11.5px] text-[var(--muted)] ring-1 ring-[var(--line)]">{ls.length}</span></div>
            <div className="grid gap-2">
              {ls.map((l) => (
                <button key={l.id} onClick={() => nav(`/leads/${l.id}`)} className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-3 text-left shadow-sm transition hover:border-[var(--brand)]/50">
                  <div className="text-[13px] font-semibold">{l.company || l.title}</div>
                  <div className="text-[12.5px] text-[var(--muted)]">{[l.contact_name, countryName(l.country)].filter(Boolean).join(" · ")}</div>
                  <div className="mt-2 flex items-center justify-between border-t border-[var(--line)] pt-2 text-[12.5px]">
                    <span className="tabnum">{budget(l, currency) ?? "—"}</span><span className="text-[var(--muted)]">{l.caller_name ?? l.bringer_name}</span>
                  </div>
                  {l.next_follow_up_at && new Date(l.next_follow_up_at) <= new Date() && s !== "lost" && s !== "converted" && <div className="mt-1.5"><Pill status="follow_up">Follow-up due</Pill></div>}
                  {s === "lost" && l.lost_reason_name && <div className="mt-1.5 text-[12px] text-[var(--muted)]">{l.lost_reason_name}</div>}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Approve (optionally setting the caller) or reject with a comment. Only people with "Approve leads". */
function ReviewModal({ review, onClose }: { review: { lead: any; kind: "approve" | "reject" } | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [caller, setCaller] = useState<string | null | undefined>(undefined);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const close = () => { setCaller(undefined); setComment(""); setErr(null); onClose(); };
  if (!review) return null;
  const l = review.lead;
  const approve = review.kind === "approve";
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      if (approve) await post(`/leads/${l.id}/approve`, caller === undefined ? {} : { callerId: caller });
      else await post(`/leads/${l.id}/reject`, { comment });
      toast(approve ? "Lead approved · moved to New" : "Lead rejected · comment sent to the person who added it");
      qc.invalidateQueries({ queryKey: ["leads"] }); qc.invalidateQueries({ queryKey: ["lead", l.id] });
      close();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={close} title={`${approve ? "Approve" : "Reject"} ${l.title}`}
      footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button variant={approve ? "primary" : "danger"} busy={busy} disabled={!approve && !comment.trim()} onClick={save}>{approve ? "Approve · move to New" : "Reject lead"}</Button></>}>
      <div className="grid gap-4">
        <p className="text-[13.5px]"><b>{[l.contact_name, l.company].filter(Boolean).join(", ")}</b><span className="text-[var(--muted)]"> · {[l.email, l.phone, l.source_name].filter(Boolean).join(" · ")}</span></p>
        {approve ? (
          <Field label="Caller" hint="Who makes the calls. They're told once you approve. Leave as is to keep what the bringer picked.">
            <UserPicker value={caller === undefined ? l.caller_id ?? null : caller} onChange={(x) => setCaller(x)} empty="Not assigned (the bringer calls)" />
          </Field>
        ) : (
          <Field label="Why isn't it genuine?" required hint="The person who added the lead sees this comment. A rejected lead can't be reopened.">
            <Textarea plain value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Spam form submission, not a real business" />
          </Field>
        )}
        <ErrorNote error={err} />
      </div>
    </Modal>
  );
}

type LeadDraft = {
  title: string; contactName: string; company: string; email: string; phone: string; country: string; sourceId: string | null; sourceDetail: string; direction: string;
  externalRef: string; website: string; industryId: string | null; serviceIds: string[]; estimatedValueMinor: number | null; budgetCurrency: string; priority: string;
  consent: boolean; callerId: string; nextFollowUpAt: string; notes: string;
};
const draftOf = (l: any, cur: string): LeadDraft => ({
  title: l?.title ?? "", contactName: l?.contact_name ?? "", company: l?.company ?? "", email: l?.email ?? "", phone: l?.phone ?? "", country: l?.country ?? "",
  sourceId: l?.source_id ?? null, sourceDetail: l?.source_detail ?? "", direction: l?.direction ?? "inbound", externalRef: l?.external_ref ?? "", website: l?.website ?? "",
  industryId: l?.industry_id ?? null, serviceIds: l?.service_ids ?? [], estimatedValueMinor: l?.estimated_value_minor ?? null, budgetCurrency: l?.budget_currency || cur,
  priority: l?.priority ?? "normal", consent: !!l?.consent, callerId: l?.caller_id ?? "", nextFollowUpAt: l?.next_follow_up_at ? l.next_follow_up_at.slice(0, 16) : "", notes: l?.notes ?? "",
});

/**
 * New lead or edit. Only three things are required: a name, one contact detail and the source. Before a new lead is
 * saved, eszy looks for the same email, phone or company and offers to add the enquiry to what already exists.
 */
function LeadForm({ open, onClose, lead }: { open: boolean; onClose: () => void; lead?: any }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const { me } = useSession();
  const cur = me!.settings.locale.currency;
  const [f, setF] = useState<LeadDraft | null>(null);
  const [dups, setDups] = useState<{ leads: any[]; clients: any[] } | null>(null);
  const dupRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (dups) dupRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [dups]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const v = f ?? draftOf(lead, cur);
  const set = (p: Partial<LeadDraft>) => { setF({ ...v, ...p }); setDups(null); };
  const close = () => { setF(null); setDups(null); setErr(null); setTried(false); onClose(); };
  const [tried, setTried] = useState(false);
  const checks = validateLead({ ...v, budgetCurrency: v.budgetCurrency || cur }, { isNew: !lead });
  const fe: Record<string, string[] | undefined> = { ...((err as any)?.fields ?? (err as any)?.body?.error?.fields ?? {}), ...(tried ? asFieldErrors(checks) : {}) };
  const body = () => ({ ...v, country: v.country, callerId: v.callerId || null, nextFollowUpAt: v.nextFollowUpAt ? new Date(v.nextFollowUpAt).toISOString() : null, budgetCurrency: v.budgetCurrency === cur ? "" : v.budgetCurrency });
  const enquiry = { contactName: v.contactName, company: v.company, email: v.email, phone: v.phone, notes: v.notes };
  const done = () => { qc.invalidateQueries({ queryKey: ["leads"] }); close(); };

  const save = async (force = false) => {
    setErr(null); setTried(true);
    if (Object.keys(checks).length) { focusFirstError(); return; }
    setBusy(true);
    try {
      if (lead) {
        await put(`/leads/${lead.id}`, body()); toast("Lead saved"); qc.invalidateQueries({ queryKey: ["lead", lead.id] }); done(); return;
      }
      if (!force) {
        const d = await get<{ leads: any[]; clients: any[] }>(`/leads/duplicates${qs({ email: v.email, phone: v.phone, company: v.company })}`);
        if (d.leads.length || d.clients.length) { setDups(d); return; }
      }
      const l = await post("/leads", body());
      toast("Lead saved · sent for approval");
      done(); nav(`/leads/${l.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const addTo = async (kind: "lead" | "client", x: any) => {
    setBusy(true); setErr(null);
    try {
      await post(kind === "lead" ? `/leads/${x.id}/enquiry` : `/clients/${x.id}/enquiry`, enquiry);
      toast(kind === "lead" ? `Added to lead “${x.title}”` : `Added to client ${x.name}`);
      done();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={close} title={lead ? "Edit lead" : "New lead"} wide
      footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button busy={busy} onClick={() => save(false)}>{lead ? "Save" : "Save lead"}</Button></>}>
      <div className="grid gap-5">
        {dups && (
          <div ref={dupRef} className="scroll-mt-4 rounded-xl border border-[#f0c36d]/70 bg-[#fff7e6] p-4 text-[13.5px] text-[#5c3a00] dark:bg-[#7a4b00]/20 dark:text-[#f5d08a]">
            <b>This looks like someone you already have.</b> Add the enquiry to the existing record instead of creating a second one.
            <ul className="mt-3 grid gap-2">
              {dups.leads.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/70 px-3 py-2 dark:bg-black/20">
                  <span>Lead <b>{x.title}</b> · {label(x.status)} · brought by {x.bringer_name} <span className="opacity-70">({x.why})</span></span>
                  <Button size="sm" variant="secondary" busy={busy} onClick={() => addTo("lead", x)}>Add to this lead</Button>
                </li>
              ))}
              {dups.clients.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/70 px-3 py-2 dark:bg-black/20">
                  <span>Client <b>{x.name}</b>{x.company && x.company !== x.name ? ` (${x.company})` : ""} <span className="opacity-70">({x.why})</span></span>
                  <Button size="sm" variant="secondary" busy={busy} onClick={() => addTo("client", x)}>Add to this client</Button>
                </li>
              ))}
            </ul>
            <Button className="mt-3" size="sm" variant="ghost" busy={busy} onClick={() => save(true)}>It's different, save as a new lead</Button>
          </div>
        )}
        {!lead && <p className="text-[13px] text-[var(--muted)]">Only three things are required: a name, one contact detail and the source. New leads go to the Sales TL for approval.</p>}
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact name" required error={fe.contactName?.[0]}><Input value={v.contactName} onChange={(e) => set({ contactName: e.target.value })} placeholder="Full name" /></Field>
          <Field label="Company" error={fe.company?.[0]}><Input value={v.company} onChange={(e) => set({ company: e.target.value })} /></Field>
          <Field label="Email" required error={fe.email?.[0]} hint="An email or a phone number is required."><Input type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} /></Field>
          <Field label="Phone with country code" error={fe.phone?.[0]}><Input value={v.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="+44 20 7946 0000" /></Field>
          <Field label="Source" required error={fe.sourceId?.[0]} hint="Leads and projects share this list. Not there? Type it and choose Add."><SourcePicker value={v.sourceId} onChange={(x) => set({ sourceId: x })} /></Field>
          <Field label="Source detail"><Input value={v.sourceDetail} onChange={(e) => set({ sourceDetail: e.target.value })} placeholder="Campaign, job post or who referred them" /></Field>
          <Field label="Direction"><Choose value={v.direction} onChange={(x) => set({ direction: x })} options={[["inbound", "Inbound: they contacted us"], ["outbound", "Outbound: we reached out"]]} /></Field>
          <Field label="ID or profile link" hint="On the platform it came from, e.g. the Upwork job or LinkedIn profile."><Input value={v.externalRef} onChange={(e) => set({ externalRef: e.target.value })} /></Field>
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="text-[13px] font-bold text-[var(--muted)] sm:col-span-2">What they want</h3>
          <Field label="Country" hint="Sets the budget currency."><CountrySelect allowEmpty value={v.country} onChange={(c) => set({ country: c, ...(!lead && countryCurrency(c) && !v.estimatedValueMinor ? { budgetCurrency: countryCurrency(c)! } : {}) })} /></Field>
          <Field label="Website" error={fe.website?.[0]}><Input value={v.website} onChange={(e) => set({ website: e.target.value })} placeholder="company.com" /></Field>
          <Field label="Industry"><IndustryPicker value={v.industryId} onChange={(x) => set({ industryId: x })} /></Field>
          <Field label="Services interested in"><ServicePicker value={v.serviceIds} onChange={(x) => set({ serviceIds: x })} /></Field>
          <Field label="Budget" error={fe.estimatedValueMinor?.[0]}>
            <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
              <MoneyInput currency={v.budgetCurrency} value={v.estimatedValueMinor} onChange={(m) => set({ estimatedValueMinor: m })} />
              <CurrencyPicker aria-label="Budget currency" value={v.budgetCurrency} onChange={(c) => set({ budgetCurrency: c })} />
            </div>
          </Field>
          <Field label="Priority"><Choose value={v.priority} onChange={(x) => set({ priority: x })} options={[["high", "High"], ["normal", "Normal"], ["low", "Low"]]} /></Field>
          <Field label="Next follow-up" error={fe.nextFollowUpAt?.[0]}><Input type="datetime-local" value={v.nextFollowUpAt} onChange={(e) => set({ nextFollowUpAt: e.target.value })} /></Field>
          {!lead && (
            <Field label="Caller" hint="Who makes the calls: you or anyone else. They're told once the lead is approved.">
              <UserPicker value={v.callerId || null} onChange={(x) => set({ callerId: x ?? "" })} empty="Me / decide later" />
            </Field>
          )}
          <Field label="Title" error={fe.title?.[0]} hint="A short name for the opportunity. Left empty: “Company · Service”." className={lead ? "" : "sm:col-span-2"}><Input value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Shopify store rebuild" /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Checkbox label="Consent to contact given" hint="The date is saved with it (GDPR)." checked={v.consent} onChange={(x) => set({ consent: x })} /></div>
        </section>
        <ErrorNote error={err} />
      </div>
    </Modal>
  );
}

const OUTCOMES = [
  ["interested", "Interested"], ["follow_up", "Call back later"], ["no_answer", "No answer"], ["not_interested", "Not interested"], ["converted", "Said yes"],
] as const;
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
function Person({ name, role, children }: { name: string | null; role: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cx("grid size-9 shrink-0 place-items-center rounded-full text-[12.5px] font-bold", name ? "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white" : "bg-[var(--bg)] text-[var(--muted)] ring-1 ring-[var(--line)]")}>{name ? initials(name) : "–"}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium uppercase tracking-wide text-[var(--muted)]">{role}</div>
        {children ?? <div className={cx("truncate text-[13.5px] font-semibold", !name && "font-normal text-[var(--muted)]")}>{name ?? "Not yet"}</div>}
      </div>
    </div>
  );
}
function Fact({ label: l, children, tone }: { label: string; children: ReactNode; tone?: "warn" | "late" }) {
  return (
    <div className="min-w-0 rounded-xl bg-[var(--bg)] px-3.5 py-2.5 dark:bg-white/[.03]">
      <div className="text-[12px] font-medium text-[var(--muted)]">{l}</div>
      <div className={cx("mt-0.5 truncate text-[13.5px] font-semibold", tone === "late" && "text-[#b4441f]", tone === "warn" && "text-[#8a5300] dark:text-[#f0a531]")}>{children}</div>
    </div>
  );
}

export function LeadDetail() {
  const { id } = useParams();
  const { me, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["lead", id], queryFn: () => get(`/leads/${id}`) });
  const blankCall = { outcome: "interested", notes: "", nextFollowUpAt: "" };
  const [call, setCall] = useState(blankCall);
  const [callTried, setCallTried] = useState(false);
  const [modal, setModal] = useState<null | "edit" | "won" | "lost" | "approve" | "reject">(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (q.isLoading || !q.data) return <Spinner page />;
  const l = q.data;
  const cur = me!.settings.locale.currency;
  const uid = me!.user.id;
  const isBringer = l.bringer_id === uid;
  const pending = l.status === "pending_approval", rejected = l.status === "rejected";
  const closed = LEAD_CLOSED.includes(l.status);
  const canEdit = (isBringer || can("leads.manage")) && !rejected;
  const canAssign = (isBringer || can("leads.assign")) && !["converted", "onboarded", "rejected"].includes(l.status);
  const canCall = (l.caller_id === uid || isBringer || can("leads.manage")) && !closed && !pending;
  const canStage = canEdit && !closed && !pending;
  const name = (x: string | null) => l.people.find((p: any) => p.id === x)?.name ?? null;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["lead", id] }); qc.invalidateQueries({ queryKey: ["leads"] }); qc.invalidateQueries({ queryKey: ["record-activity", `/leads/${id}`] }); };
  const run = async (fn: () => Promise<any>, msg: string) => { setBusy(true); setErr(null); try { await fn(); toast(msg); refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const at = barIndex(l.status);
  const callChecks = validateCall(call);
  const callFe: Record<string, string | undefined> = { ...Object.fromEntries(Object.entries((err as any)?.fields ?? {}).map(([k, v]: any) => [k, v?.[0]])), ...(callTried ? callChecks : {}) };
  const saveCall = () => {
    setCallTried(true);
    if (Object.keys(callChecks).length) return;
    run(() => post(`/leads/${l.id}/calls`, { ...call, nextFollowUpAt: call.nextFollowUpAt ? new Date(call.nextFollowUpAt).toISOString() : null }).then(() => { setCall(blankCall); setCallTried(false); }), "Call logged");
  };
  const followUp = l.next_follow_up_at ? new Date(l.next_follow_up_at) : null;
  const overdue = !!followUp && followUp.getTime() < Date.now() && !closed;
  const ageDays = Math.max(0, Math.floor((Date.now() - new Date(l.created_at).getTime()) / 86_400_000));
  const link = (href: string, text: ReactNode) => <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]">{text}</a>;
  const site = l.website ? (/^https?:\/\//.test(l.website) ? l.website : `https://${l.website}`) : null;
  const details: [string, ReactNode][] = [
    ["Source", l.source_name], ["Source detail", l.source_detail], ["Direction", l.direction === "outbound" ? "Outbound: we reached out" : "Inbound: they contacted us"],
    ["ID or profile", l.external_ref && (/^https?:\/\//.test(l.external_ref) ? link(l.external_ref, "Open link") : l.external_ref)],
    ["Country", l.country ? countryName(l.country) : null], ["Industry", l.industry_name],
    ["Services", l.service_names?.length ? <span className="flex flex-wrap gap-1">{l.service_names.map((n: string) => <span key={n} className="rounded-md bg-[var(--bg)] px-2 py-0.5 text-[12.5px] font-semibold ring-1 ring-[var(--line)]">{n}</span>)}</span> : null],
    ["Consent to contact", l.consent ? `Yes${l.consent_at ? `, ${fmtDate(l.consent_at)}` : ""}` : "No"],
    ["Added", fmtDateTime(l.created_at)],
  ];

  const tone = LEAD_TONES[l.status] ?? "#64748b";
  const linkCls = "font-medium text-[var(--brand)] hover:underline dark:text-[var(--accent)]";
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0">
        <RecordHeader back={{ to: "/leads", label: "Leads" }} name={l.title}
          meta={<>
            <span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-[.03em] text-white" style={{ background: tone }}>{label(l.status)}</span>
            {(l.contact_name || l.company) && <span className="inline-flex items-center gap-1"><User className="size-3.5" />{[l.contact_name, l.company].filter(Boolean).join(" · ")}</span>}
            {site && <a href={site} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-[var(--text)]"><Globe className="size-3.5" />{l.website}</a>}
          </>}
          actions={<>
            {l.email && <a href={`mailto:${l.email}`}><Button variant="secondary" size="sm"><Mail />Email</Button></a>}
            {l.phone && <a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`}><Button variant="secondary" size="sm"><Phone />Call</Button></a>}
            {canEdit && <Button variant="secondary" size="sm" onClick={() => setModal("edit")}><Pencil />Edit</Button>}
          </>} />
        <ErrorNote error={err} />
        {pending && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c36d]/60 bg-[#fff7e6] px-4 py-3 text-[13px] text-[#7a4b00] dark:bg-[#7a4b00]/20 dark:text-[#f5d08a]">
            <span><b>Waiting for approval.</b> Nobody works on this lead until the Sales TL approves it.</span>
            {can("leads.approve") && <span className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => setModal("reject")}><X />Reject</Button><Button size="sm" onClick={() => setModal("approve")}><Check />Approve</Button></span>}
          </div>
        )}
        {rejected && (
          <div className="mb-4 rounded-xl border border-[#f3b7a8] bg-[#fdf0ec] px-4 py-3 text-[13px] text-[#8a2a16] dark:bg-[#8a2a16]/20 dark:text-[#f5b4a3]">
            <b>Rejected</b> by {l.reviewer_name ?? "the Sales TL"}{l.reviewed_at ? ` on ${fmtDate(l.reviewed_at)}` : ""}: “{l.rejection_comment}”. A rejected lead is kept with its comment and can't be reopened.
          </div>
        )}

        {/* The pipeline: where the lead is, moving it, and closing it. Each stage has its own colour. */}
        <div className="mb-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
          <ol className="scrollbar-none flex gap-1 overflow-x-auto" aria-label="Lead stage">
            {(rejected ? ["pending_approval", "rejected"] : BAR).map((st, i) => {
              const done = rejected ? i === 0 : l.status !== "lost" && i < at;
              const now = rejected ? i === 1 : l.status !== "lost" && i === at;
              const clickable = canStage && (LEAD_MANUAL_STAGES as readonly string[]).includes(st) && !now && !busy;
              const text = st === "contacted" && l.status === "follow_up" ? "Follow-up" : SHORT[st] ?? label(st);
              const c = LEAD_TONES[st] ?? "#64748b";
              return (
                <li key={st} className="min-w-[72px] flex-1">
                  <button type="button" disabled={!clickable} title={clickable ? `Move to ${label(st)}` : undefined}
                    onClick={() => run(() => put(`/leads/${l.id}`, { status: st }), `Moved to ${label(st)}`)}
                    className={cx("flex w-full items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-[12px] font-semibold transition [&>svg]:shrink-0", clickable && "cursor-pointer hover:brightness-110", !now && !done && "hover:bg-[var(--bg)]")}
                    style={now ? { background: c, color: "#fff" } : done ? { background: `${c}1f`, color: c } : { color: "var(--muted)", boxShadow: "inset 0 0 0 1px var(--line)" }}>
                    {done ? <Check className="size-3.5" /> : <span className="size-2 rounded-full" style={{ background: now ? "#fff" : c }} />}{text}
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12.5px] text-[var(--muted)]">{canStage ? "Calls move a new lead along. Click a stage to move it by hand." : closed ? "This lead is closed." : pending ? "The pipeline starts once the lead is approved." : ""}</p>
            {canStage && (
              <div className="flex flex-wrap gap-2">
                {["contacted", "follow_up"].includes(l.status) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => put(`/leads/${l.id}`, { status: l.status === "follow_up" ? "contacted" : "follow_up" }), l.status === "follow_up" ? "Follow-up done" : "Marked for follow-up")}>{l.status === "follow_up" ? "Follow-up done" : "Needs follow-up"}</Button>}
                <Button size="sm" variant="secondary" onClick={() => setModal("lost")}>Mark as lost</Button>
                {canCall && <Button size="sm" onClick={() => setModal("won")}><Check />Mark won</Button>}
              </div>
            )}
          </div>
          {l.status === "lost" && <p className="mt-3 rounded-lg bg-[#fde8e4] px-3 py-2 text-[13px] text-[#a1301b]"><b>Lost</b>{l.lost_reason_name ? `: ${l.lost_reason_name}` : ""}{l.lost_note ? `. ${l.lost_note}` : ""}</p>}
        </div>

        <div className="grid gap-x-8 border-b border-[var(--line)] pb-4 md:grid-cols-2">
          <PropRow icon={<UserPlus />} color="#2563eb" label="Brought by">{name(l.bringer_id)}</PropRow>
          <PropRow icon={<Wallet />} color="#16a34a" label="Budget">{budget(l, cur) ?? <span className="text-[var(--muted)]">Not given</span>}</PropRow>
          <PropRow icon={<Headset />} color="#0891b2" label="Caller">{canAssign ? <UserPicker value={l.caller_id} empty="Not assigned" onChange={(x) => run(() => post(`/leads/${l.id}/assign`, { callerId: x }), "Caller assigned")} /> : name(l.caller_id) ?? <span className="text-[var(--muted)]">Not assigned</span>}</PropRow>
          <PropRow icon={<Flag />} color={l.priority === "high" ? "#dc2626" : l.priority === "low" ? "#64748b" : "#ca8a04"} label="Priority"><span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold uppercase text-white" style={{ background: l.priority === "high" ? "#dc2626" : l.priority === "low" ? "#64748b" : "#ca8a04" }}>{l.priority === "high" ? "High" : l.priority === "low" ? "Low" : "Normal"}</span></PropRow>
          <PropRow icon={<Trophy />} color="#16a34a" label="Converted by">{name(l.converter_id) ?? <span className="text-[var(--muted)]">Not yet</span>}</PropRow>
          <PropRow icon={<CalendarClock />} color={overdue ? "#dc2626" : "#ea580c"} label="Next follow-up">{followUp ? <span className={cx(overdue && "font-semibold text-[#b4441f]")}>{fmtDateTime(l.next_follow_up_at)}{overdue && " · overdue"}</span> : <span className="text-[var(--muted)]">None set</span>}</PropRow>
          <PropRow icon={<Tag />} color="#be123c" label="Source">{l.source_name ? <span className="flex flex-wrap gap-1"><Chip text={l.source_name} big />{l.source_detail && <span className="text-[var(--muted)]">{l.source_detail}</span>}</span> : null}</PropRow>
          <PropRow icon={<PhoneCall />} color="#4f46e5" label="Calls"><b>{l.calls.length}</b> <span className="text-[var(--muted)]">· {ageDays === 0 ? "added today" : `${ageDays} day${ageDays > 1 ? "s" : ""} old`}</span></PropRow>
          <PropRow icon={<ArrowLeftRight />} color="#0d9488" label="Direction">{l.direction === "outbound" ? "Outbound" : "Inbound"}</PropRow>
          <PropRow icon={<MapPin />} color="#ea580c" label="Country">{l.country ? countryName(l.country) : null}</PropRow>
          <PropRow icon={<Factory />} color="#7c3aed" label="Industry">{l.industry_name}</PropRow>
          <PropRow icon={<Package />} color="#db2777" label="Services">{l.service_names?.length ? <span className="flex flex-wrap gap-1">{l.service_names.map((n: string) => <Chip key={n} text={n} big />)}</span> : null}</PropRow>
          <PropRow icon={<Mail />} color="#2563eb" label="Email">{l.email ? <a href={`mailto:${l.email}`} className={linkCls}>{l.email}</a> : null}</PropRow>
          <PropRow icon={<Phone />} color="#0891b2" label="Phone">{l.phone ? <a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`} className={linkCls}>{l.phone}</a> : null}</PropRow>
          <PropRow icon={<Link2 />} color="#475569" label="ID or profile">{l.external_ref ? (/^https?:\/\//.test(l.external_ref) ? link(l.external_ref, "Open link") : l.external_ref) : null}</PropRow>
          <PropRow icon={<ShieldCheck />} color="#16a34a" label="Consent">{l.consent ? `Yes${l.consent_at ? `, ${fmtDate(l.consent_at)}` : ""}` : "No"}</PropRow>
          {l.reviewed_by && !rejected && <PropRow icon={<Check />} color="#16a34a" label="Approved by">{l.reviewer_name}{l.reviewed_at ? <span className="text-[var(--muted)]"> · {fmtDate(l.reviewed_at)}</span> : null}</PropRow>}
          <PropRow icon={<CalendarDays />} color="#0369a1" label="Added">{fmtDateTime(l.created_at)}</PropRow>
        </div>

        <div className="mt-5 grid content-start gap-5">
          {["converted", "onboarded"].includes(l.status) && <OnboardingCard lead={l} canAct={isBringer || can("clients.manage")} onChange={refresh} />}
          {canCall && (
            <Card title="Log a call" sub="The outcome moves the lead along. Calls show in the activity on the right.">
              <div className="grid gap-3">
                <div role="radiogroup" aria-label="Outcome" className="flex flex-wrap gap-1.5">
                  {OUTCOMES.map(([v, t]) => (
                    <button key={v} type="button" role="radio" aria-checked={call.outcome === v} onClick={() => setCall({ ...call, outcome: v })}
                      className={cx("rounded-full px-3 py-1.5 text-[13px] font-semibold ring-1 transition", call.outcome === v ? "bg-[var(--brand-soft)] text-[var(--brand)] ring-[var(--brand-2)]/50 dark:text-white" : "bg-[var(--card)] text-[var(--muted)] ring-[var(--line)] hover:text-[var(--text)]")}>{t}</button>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_230px]">
                  <Field label="Notes" required={call.outcome === "not_interested"} error={callFe.notes}><Textarea value={call.notes} onChange={(e) => setCall({ ...call, notes: e.target.value })} /></Field>
                  <Field label="Next follow-up" required={call.outcome === "follow_up"} error={callFe.nextFollowUpAt}><Input type="datetime-local" value={call.nextFollowUpAt} onChange={(e) => setCall({ ...call, nextFollowUpAt: e.target.value })} /></Field>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button busy={busy} onClick={saveCall}>Save call</Button>
                  {call.outcome === "converted" && <span className="text-[13px] text-[var(--muted)]">The lead is marked won and you're recorded as the person who converted it.</span>}
                </div>
              </div>
            </Card>
          )}
          {l.notes && <Card title="Notes"><RichText className="text-[13.5px]" text={l.notes} /></Card>}
        </div>
      </div>
      <RecordActivityPanel base={`/leads/${l.id}`} created={l.created_at} kinds={[["comment", "Comments"], ["call", "Calls"], ["change", "Changes"]]} />
      <LeadForm open={modal === "edit"} onClose={() => setModal(null)} lead={l} />
      <ReviewModal review={modal === "approve" || modal === "reject" ? { lead: { ...l, source_name: l.source_name }, kind: modal } : null} onClose={() => setModal(null)} />
      <WonModal open={modal === "won"} lead={l} onClose={() => setModal(null)} onDone={refresh} />
      <LostModal open={modal === "lost"} lead={l} onClose={() => setModal(null)} onDone={refresh} />
    </div>
  );
}

/** Short stage names so the whole pipeline fits on one line. */
const SHORT: Record<string, string> = { pending_approval: "Approval", proposal_sent: "Proposal", negotiation: "Negotiate" };
/** Lead stage colours, like ClickUp statuses. */
const LEAD_TONES: Record<string, string> = {
  pending_approval: "#ca8a04", new: "#2563eb", contacted: "#0891b2", follow_up: "#ea580c", qualified: "#7c3aed", proposal_sent: "#db2777", negotiation: "#c2410c",
  converted: "#16a34a", onboarded: "#0d9488", lost: "#dc2626", rejected: "#64748b",
};

/** Won by hand when the proposal is signed: logged as a converted call, so the converter and sales stats stay right. */
function WonModal({ open, lead: l, onClose, onDone }: { open: boolean; lead: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState("Proposal signed");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  return (
    <Modal open={open} onClose={onClose} title="Mark won"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={async () => { setBusy(true); setErr(null); try { await post(`/leads/${l.id}/calls`, { outcome: "converted", notes: note }); toast("Lead won · now onboard the client"); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Mark won</Button></>}>
      <div className="grid gap-4">
        <p className="text-[13.5px] text-[var(--muted)]">You're recorded as the person who converted it. Next: create or link the client, then set up the project.</p>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorNote error={err} />
      </div>
    </Modal>
  );
}

function LostModal({ open, lead: l, onClose, onDone }: { open: boolean; lead: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  return (
    <Modal open={open} onClose={onClose} title="Mark as lost"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" busy={busy} disabled={!reason} onClick={async () => { setBusy(true); setErr(null); try { await post(`/leads/${l.id}/lost`, { lostReasonId: reason, note }); toast("Marked as lost"); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Mark lost</Button></>}>
      <div className="grid gap-4">
        <Field label="Reason" required hint="Saved for reports. A lost lead can still be called again later."><LostReasonPicker value={reason} onChange={setReason} /></Field>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Went with a cheaper freelancer" /></Field>
        <ErrorNote error={err} />
      </div>
    </Modal>
  );
}

/**
 * A converted lead's path to a client and projects: link the suggested client, link another, or create one; then set
 * up the project. Someone who can't create projects (a salesperson) sends it to the people who can instead.
 */
function OnboardingCard({ lead: l, canAct, onChange }: { lead: any; canAct: boolean; onChange: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useSession();
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const canProject = can("projects.manage", "projects.billing");
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => get<any[]>("/clients"), enabled: canAct && !l.client && can("clients.manage") });
  const projectUrl = (clientId: string) => `/projects/new?clientId=${clientId}&leadId=${l.id}&salesUserId=${l.bringer_id}`;
  const act = async (fn: () => Promise<any>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const requestProject = () => act(async () => { const r = await post<any>(`/leads/${l.id}/request-project`, {}); toast(r.notified ? `Sent to ${r.notified} ${r.notified > 1 ? "people" : "person"} who set up projects` : "Nobody can set up projects yet. Ask an admin."); });
  const link = (clientId: string) => act(async () => { await post(`/leads/${l.id}/link-client`, { clientId }); toast("Client linked"); onChange(); });
  const first = l.projects[0];
  const ob = first ? onboardingState(first, first.has_team) : null;
  const steps = [
    { done: true, label: "Lead won" },
    { done: !!l.client, label: l.client ? <>Client <Link className="font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]" to={`/clients/${l.client.id}`}>{l.client.name}</Link></> : "Client created or linked" },
    { done: l.projects.length > 0, label: l.projects.length ? <>Project{l.projects.length > 1 ? "s" : ""} {l.projects.map((p: any, i: number) => <span key={p.id}>{i > 0 && ", "}<Link className="font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]" to={`/projects/${p.id}`}>{p.name}</Link></span>)}</> : "Project set up: billing, contracts and team" },
    { done: !!ob && ob.mustLeft === 0, label: ob ? <>Onboarding checklist: {ob.done} of {ob.total} done{ob.mustLeft > 0 && <span className="text-[#8a5300] dark:text-[#f0a531]"> · {ob.mustLeft} must-do left</span>}</> : "Onboarding checklist" },
  ];
  return (
    <Card title="Onboarding" sub="From won lead to client and project.">
      <ErrorNote error={err} />
      <ol className="grid gap-2.5">
        {steps.map((st, i) => (
          <li key={i} className="flex items-center gap-3 text-[13.5px]">
            <span className={cx("grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold", st.done ? "bg-[#e2f3ea] text-[#17623f] dark:bg-[#17623f]/30 dark:text-[#8fd8b2]" : "bg-[var(--bg)] text-[var(--muted)] ring-1 ring-[var(--line)]")}>{st.done ? "✓" : i + 1}</span>
            <span className={st.done ? "" : "text-[var(--muted)]"}>{st.label}</span>
          </li>
        ))}
      </ol>
      {canAct && !l.client && (
        <div className="mt-4 grid gap-3">
          {l.suggestedClient && can("clients.manage") && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#a8dcc0] bg-[#ecf8f1] px-4 py-3 text-[13.5px] text-[#17623f] dark:bg-[#17623f]/20 dark:text-[#8fd8b2]">
              <span>Suggested match: <b>{l.suggestedClient.name}</b> (same {l.suggestedClient.why}). Its billing profile already exists.</span>
              <Button size="sm" busy={busy} onClick={() => link(l.suggestedClient.id)}>Link {l.suggestedClient.name}</Button>
            </div>
          )}
          <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-4 sm:grid-cols-[auto_1fr] sm:items-end">
            <Button busy={busy} variant={l.suggestedClient ? "secondary" : "primary"} onClick={() => act(async () => { const c = await post<any>(`/leads/${l.id}/client`, {}); if (canProject) nav(projectUrl(c.id)); else { toast(`Client ${c.name} created`); onChange(); } })}>
              {canProject ? "Create client and project" : "Create client"}
            </Button>
            {can("clients.manage") && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-56 flex-1"><Field label="Or link a client that already exists"><Combobox value={pick} onChange={setPick} options={(clients.data ?? []).map((c: any) => ({ value: c.id, label: c.name, sub: c.company }))} placeholder="Search clients" /></Field></div>
                <Button variant="secondary" disabled={!pick || busy} onClick={() => pick && link(pick)}>Link</Button>
              </div>
            )}
          </div>
        </div>
      )}
      {canAct && l.client && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {canProject
            ? <Button variant={l.projects.length ? "secondary" : "primary"} onClick={() => nav(projectUrl(l.client.id))}>{l.projects.length ? "Add another project" : "Set up the project"}</Button>
            : <><Button variant={l.projects.length ? "secondary" : "primary"} busy={busy} onClick={requestProject}>Ask for the project to be set up</Button><span className="text-[13px] text-[var(--muted)]">Project Managers and admins get a link with the form filled in from this lead.</span></>}
        </div>
      )}
    </Card>
  );
}
