import { ActivityLog } from "../components/ActivityLog";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Building2, CalendarClock, CalendarDays, Check, ChevronDown, Factory, Flag, Globe, Link2, Mail, MapPin, Package, Pencil, Phone, PhoneCall, Plus, Tag, Trophy, Upload, User, UserCog, UserPlus, Wallet, X } from "lucide-react";
import { ImportModal } from "./People";
import { Avatar } from "../components/Avatar";
import { Board } from "../components/Board";
import { Chip, PropRow, RecordActivityPanel, RecordHeader } from "./ProjectParts";
import { validateCall, validateLead, LEAD_CLOSED, LEAD_MANUAL_STAGES, LEAD_STATUS_LABEL, countryCurrency, countryName, formatMoney, onboardingState } from "@eszy/shared";
import { get, post, put, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { CountrySelect, CurrencyPicker, IndustryPicker, LostReasonPicker, ServicePicker, SourcePicker, AccountManagerPicker, UserPicker } from "../components/Masters";
import {
  asFieldErrors, focusFirstError, Choose, Button, Card, Combobox, cx, DataTable, ErrorNote, Field, Input, Modal, MoneyInput, PageHeader, Pill, Segmented, Spinner, Tabs, Textarea,
  fmtDate, fmtDateTime, useToast, TaggedText, type Column,
} from "../components/ui";

const label = (s: string) => LEAD_STATUS_LABEL[s] ?? s;
/** Stages on the pipeline board, in order. Rejected leads (from when leads were approved) aren't in the pipeline, and won leads leave it: they're under Converted in the list. */
const BOARD = ["new", "contacted", "follow_up", "qualified", "proposal_sent", "negotiation", "lost"];
/** The stage bar on a lead: follow-up is a kind of Contacted, so it lights up that step. */
const BAR = ["new", "contacted", "qualified", "proposal_sent", "negotiation", "converted", "onboarded"];
const barIndex = (s: string) => (s === "follow_up" ? BAR.indexOf("contacted") : BAR.indexOf(s));
const budget = (l: any, fallback: string) => (l.estimated_value_minor == null ? null : formatMoney(l.estimated_value_minor, l.budget_currency || fallback));

export function Leads() {
  const { can, me } = useSession();
  const cur = me!.settings.locale.currency;
  const [tab, setTab] = useState<string>("open");
  const [view, setView] = useState<"list" | "board">("list");
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const q = useQuery({ queryKey: ["leads", "all"], queryFn: () => get<any[]>("/leads") });
  const all = q.data ?? [];
  const count = (s: string) => all.filter((l) => l.status === s).length;
  const openRows = all.filter((l) => l.status !== "rejected");
  const rows = tab === "open" ? openRows : all.filter((l) => l.status === tab);

  const cols: Column<any>[] = [
    { key: "l", header: "Lead", cell: (l) => <>{l.title}<div className="text-[12.5px] font-normal text-[var(--muted)]">{[l.contact_name, l.company].filter(Boolean).join(", ")}</div></>, sort: (l) => l.title, text: (l) => `${l.title} ${l.contact_name ?? ""} ${l.company ?? ""} ${l.email ?? ""}`, filter: false },
    { key: "src", header: "Source", cell: (l) => <>{l.source_name ?? "—"}{l.source_detail && <div className="text-[12.5px] text-[var(--muted)]">{l.source_detail}</div>}</>, sort: (l) => l.source_name ?? "", filter: (l) => l.source_name ?? "None" },
    { key: "dir", header: "Direction", cell: (l) => (l.direction === "outbound" ? "Outbound" : "Inbound"), filter: (l) => (l.direction === "outbound" ? "Outbound" : "Inbound"), optional: true },
    { key: "b", header: "Brought by", cell: (l) => l.bringer_name ?? "—", sort: (l) => l.bringer_name ?? "", text: (l) => l.bringer_name ?? "" },
    { key: "cl", header: "Caller", cell: (l) => l.caller_name ?? <span className="text-[var(--muted)]">Not assigned</span>, sort: (l) => l.caller_name ?? "", filter: (l) => l.caller_name ?? "Not assigned" },
    { key: "ind", header: "Industry · services", optional: true, cell: (l) => <>{l.industry_name ?? "—"}{l.service_names?.length > 0 && <div className="text-[12.5px] text-[var(--muted)]">{l.service_names.join(", ")}</div>}</>, text: (l) => `${l.industry_name ?? ""} ${(l.service_names ?? []).join(" ")}`, filter: (l) => l.industry_name ?? "None" },
    { key: "co", header: "Country", optional: true, cell: (l) => countryName(l.country) || "—", filter: (l) => countryName(l.country) || "None" },
    { key: "bud", header: "Budget", cell: (l) => budget(l, cur) ?? <span className="text-[var(--muted)]">—</span>, sort: (l) => Number(l.estimated_value_minor ?? -1), align: "right", filter: false },
    { key: "cv", header: "Deal winner", cell: (l) => l.converter_name ?? "—", sort: (l) => l.converter_name ?? "", optional: true },
    { key: "cli", header: "Client", cell: (l) => (l.client_id ? <Link to={`/clients/${l.client_id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-[var(--brand)] hover:underline dark:text-[var(--accent)]">{l.client_name}</Link> : <span className="text-[var(--muted)]">—</span>), sort: (l) => l.client_name ?? "", text: (l) => l.client_name ?? "", filter: false, optional: true },
    { key: "n", header: "Calls", cell: (l) => l.call_count, sort: (l) => l.call_count, align: "right", optional: true },
    { key: "f", header: "Next follow-up", cell: (l) => (l.next_follow_up_at ? fmtDateTime(l.next_follow_up_at) : "—"), sort: (l) => l.next_follow_up_at ?? "" },
    { key: "c", header: "Added", cell: (l) => fmtDate(l.created_at), sort: (l) => l.created_at ?? "", optional: true },
    { key: "s", header: "Stage", cell: (l) => <>{<Pill status={l.status}>{label(l.status)}</Pill>}{l.status === "lost" && l.lost_reason_name && <div className="mt-0.5 text-[12px] text-[var(--muted)]">{l.lost_reason_name}</div>}{l.status === "rejected" && l.rejection_comment && <div className="mt-0.5 max-w-56 truncate text-[12px] text-[var(--muted)]" title={l.rejection_comment}>{l.rejection_comment}</div>}</>, sort: (l) => Object.keys(LEAD_STATUS_LABEL).indexOf(l.status), filter: (l) => label(l.status) },
  ];
  const tabs = [
    { id: "open", label: "All leads", count: openRows.length },
    ...["new", "contacted", "follow_up", "qualified", "proposal_sent", "negotiation", "converted", "onboarded", "lost", "rejected"].map((s) => ({ id: s, label: label(s), count: count(s), hide: s === "rejected" && !count(s) })),
  ];
  return (
    <>
      <PageHeader title="Leads" sub={can("leads.view_all") ? "Every lead in the company." : "Leads you brought in, and leads assigned to you to call."}
        actions={<>
          <Segmented<"list" | "board"> value={view} onChange={setView} options={[{ id: "list", label: "List" }, { id: "board", label: "Pipeline" }]} />
          {can("leads.create") && can("import_export") && <Button variant="secondary" onClick={() => setImporting(true)}><Upload />Import</Button>}
          {can("leads.create") && <Button onClick={() => setOpen(true)}><Plus />New lead</Button>}
        </>} />
      <ImportModal open={importing} onClose={() => setImporting(false)} entity="leads" title="Import leads" invalidate={["leads"]} />
      {view === "board" ? <LeadBoard leads={openRows} currency={cur} /> : (
        <>
          <Tabs value={tab} onChange={setTab} tabs={tabs} />
          <DataTable rows={rows} loading={q.isLoading} rowKey={(l: any) => l.id} rowHref={(l: any) => `/leads/${l.id}`} searchPlaceholder="Search title, company, contact or email" exportName="leads" tableId="leads"
            empty="No leads here yet." initialSort={{ key: "c", dir: "desc" }} dateFilter="c" columns={cols} />
        </>
      )}
      <LeadForm open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * The pipeline, on the same board as Projects. Dropping a lead on a stage saves it straight away; Lost asks for the
 * reason, and a lost lead can be dragged back. A lead is won from its own page (Mark won) and then leaves the board.
 */
function LeadBoard({ leads, currency }: { leads: any[]; currency: string }) {
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { me, can } = useSession();
  const uid = me!.user.id;
  // Where a card was just dropped, shown until the server's answer is in.
  const [local, setLocal] = useState<Record<string, string>>({});
  const [losing, setLosing] = useState<any>(null);
  const stage = (l: any) => local[l.id] ?? l.status;
  const canMove = (l: any) => l.bringer_id === uid || can("leads.manage");
  const refresh = (id: string) => Promise.all([qc.invalidateQueries({ queryKey: ["leads"] }), qc.invalidateQueries({ queryKey: ["lead", id] }), qc.invalidateQueries({ queryKey: ["record-activity", `/leads/${id}`] })]);
  const move = async (id: string, to: string) => {
    const l = leads.find((x) => x.id === id);
    if (!l || stage(l) === to) return;
    if (to === "lost") { setLosing(l); return; }
    setLocal((m) => ({ ...m, [id]: to }));
    try { await put(`/leads/${id}`, { status: to }); await refresh(id); }
    catch (e: any) { toast(e?.message ?? "Couldn't move it", "err"); }
    finally { setLocal((m) => { const n = { ...m }; delete n[id]; return n; }); }
  };
  return (
    <>
      <Board compact foldKey="eszy.leads.board.folded" columns={BOARD.map((s) => ({ id: s, name: SHORT[s] ?? label(s), tone: LEAD_TONES[s] }))}
        itemsIn={(s) => leads.filter((l) => stage(l) === s)} canMove={canMove} onMove={move} onOpen={(l) => nav(`/leads/${l.id}`)} empty="Drop a lead here"
        card={(l, s) => {
          const people = [[l.bringer_id, l.bringer_name, "Brought by"], [l.caller_id, l.caller_name, "Caller"]].filter(([id], i, a) => id && a.findIndex(([x]) => x === id) === i);
          const value = budget(l, currency);
          const sub = [l.contact_name, countryName(l.country)].filter(Boolean).join(" · ");
          const due = l.next_follow_up_at && new Date(l.next_follow_up_at) <= new Date() && !LEAD_CLOSED.includes(s);
          return (
            <>
              <h4 className="line-clamp-2 text-[13px] font-medium leading-snug" title={l.title}>{l.company || l.title}</h4>
              {sub && <p className="truncate text-[12px] text-[var(--muted)]">{sub}</p>}
              <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="flex shrink-0 -space-x-1.5">
                  {people.map(([id, name, what]) => <span key={id} title={`${what}: ${name}`} className="rounded-full ring-2 ring-[var(--card)]"><Avatar id={id} name={name} size={22} /></span>)}
                </span>
                <span className="flex min-w-0 max-w-full flex-1 basis-[84px] flex-wrap gap-1">
                  {due && <Chip text="follow-up due" tone="#b45309" />}
                  {s === "lost" && l.lost_reason_name && <Chip text={l.lost_reason_name} tone="#64748b" />}
                  {l.source_name && <Chip text={l.source_name} />}
                </span>
                {value && <span className="shrink-0 text-[12px] font-semibold tabnum">{value.replace(/\.00$/, "")}</span>}
              </div>
            </>
          );
        }} />
      <LostModal open={!!losing} lead={losing} onClose={() => setLosing(null)} onDone={() => refresh(losing.id)} />
    </>
  );
}

type LeadDraft = {
  existing: boolean; clientId: string | null;
  title: string; contactName: string; company: string; email: string; phone: string; country: string; sourceId: string | null; sourceDetail: string; direction: string;
  externalRef: string; website: string; industryId: string | null; serviceIds: string[]; estimatedValueMinor: number | null; budgetCurrency: string; priority: string;
  notes: string;
};
const draftOf = (l: any, cur: string): LeadDraft => ({
  existing: !!l?.existing_client, clientId: l?.existing_client ? l.client_id : null,
  title: l?.title ?? "", contactName: l?.contact_name ?? "", company: l?.company ?? "", email: l?.email ?? "", phone: l?.phone ?? "", country: l?.country ?? "",
  sourceId: l?.source_id ?? null, sourceDetail: l?.source_detail ?? "", direction: l?.direction ?? "inbound", externalRef: l?.external_ref ?? "", website: l?.website ?? "",
  industryId: l?.industry_id ?? null, serviceIds: l?.service_ids ?? [], estimatedValueMinor: l?.estimated_value_minor ?? null, budgetCurrency: l?.budget_currency || cur,
  priority: l?.priority ?? "normal", notes: l?.notes ?? "",
});

/** One of the two big choices at the top of the lead form. */
function ClientChoice({ checked, onPick, icon, title, sub }: { checked: boolean; onPick: () => void; icon: ReactNode; title: string; sub: string }) {
  return (
    <label className={cx("flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand)]/40",
      checked ? "border-[var(--brand)] bg-[var(--brand)]/[.05] dark:border-[var(--accent)]" : "border-[var(--line)] hover:border-[var(--brand)]/40")}>
      <input type="radio" name="lead-client" className="sr-only" checked={checked} onChange={onPick} />
      <span className={cx("grid size-9 shrink-0 place-items-center rounded-lg [&_svg]:size-[18px]", checked ? "bg-[var(--brand)] text-white" : "bg-[var(--bg)] text-[var(--muted)]")}>{icon}</span>
      <span className="min-w-0"><span className="block text-[13.5px] font-semibold">{title}</span><span className="block text-[12.5px] text-[var(--muted)]">{sub}</span></span>
    </label>
  );
}
/** A titled group of fields in the lead form. */
const FormPart = ({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) => (
  <section className="grid grid-cols-[minmax(0,1fr)] gap-3">
    <div><h3 className="text-[14px] font-bold">{title}</h3>{sub && <p className="text-[12.5px] text-[var(--muted)]">{sub}</p>}</div>
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">{children}</div>
  </section>
);

/**
 * New lead or edit. Only three things are required: a name or company, one contact detail and the source; the footer says what is missing. Before a new lead is
 * saved, eszy looks for the same email, phone or company and offers to add the enquiry to what already exists.
 */
function LeadForm({ open, onClose, lead }: { open: boolean; onClose: () => void; lead?: any }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const { me, can } = useSession();
  const cur = me!.settings.locale.currency;
  const [f, setF] = useState<LeadDraft | null>(null);
  const [dups, setDups] = useState<{ leads: any[]; clients: any[] } | null>(null);
  const dupRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (dups) dupRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [dups]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const v = f ?? draftOf(lead, cur);
  const set = (p: Partial<LeadDraft>) => { setF({ ...v, ...p }); setDups(null); };
  const close = () => { setF(null); setDups(null); setErr(null); setTried(false); setMore(false); setEditContact(false); onClose(); };
  const [tried, setTried] = useState(false);
  const [more, setMore] = useState(false);
  const [editContact, setEditContact] = useState(false);
  const hidden = !!lead?.contact_hidden; // phone and email are for sales: not shown, not changed
  // New or existing client, until the lead is won (then the client is set on the lead's page).
  const canPick = can("clients.view", "projects.view_all", "clients.manage") && !["converted", "onboarded"].includes(lead?.status);
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => get<any[]>("/clients"), enabled: open && canPick });
  const pickClient = (cid: string | null) => {
    const c = (clients.data ?? []).find((x: any) => x.id === cid);
    // Their details are filled in from the client; on a saved lead only where it has none.
    const fill = (key: "contactName" | "company" | "email" | "phone" | "country" | "website", val?: string) => ({ [key]: lead && v[key] ? v[key] : val || "" });
    set({ existing: true, clientId: cid, ...(c ? { ...fill("contactName", c.contact_name || c.name), ...fill("company", c.company || c.name), ...fill("email", c.email), ...fill("phone", c.phone), ...fill("country", c.country), ...fill("website", c.website),
      ...(!lead && countryCurrency(c.country) && !v.estimatedValueMinor ? { budgetCurrency: countryCurrency(c.country)! } : {}) } : {}) });
  };
  const checks = validateLead({ ...v, budgetCurrency: v.budgetCurrency || cur }, { isNew: !lead });
  if (canPick && v.existing && !v.clientId) checks.clientId = "Choose the client";
  if (hidden) { delete checks.email; delete checks.phone; }
  const fe: Record<string, string[] | undefined> = { ...((err as any)?.fields ?? (err as any)?.body?.error?.fields ?? {}), ...(tried ? asFieldErrors(checks) : {}) };
  const { existing: _, clientId, ...fields } = v;
  // Less used fields stay closed until opened, or until one of them needs fixing.
  const filled = ([["country", v.country], ["website", v.website], ["industry", v.industryId], ["source detail", v.sourceDetail], ["profile link", v.externalRef]] as const).filter(([, x]) => x).map(([n]) => n);
  const moreOpen = more || !!fe.website;
  const folded = canPick && v.existing && !!v.clientId && !editContact && !["contactName", "company", "email", "phone"].some((k) => fe[k]);
  const missing = [checks.clientId && "client", !checks.clientId && checks.contactName && !v.contactName.trim() && "name or company", !checks.clientId && checks.email && !v.email.trim() && "email or phone", checks.sourceId && "source"].filter(Boolean) as string[];
  const setKind = (existing: boolean) => {
    if (existing === v.existing) return;
    setEditContact(false);
    set({ existing, clientId: null, ...(!lead && v.clientId ? { contactName: "", company: "", email: "", phone: "", country: "", website: "" } : {}) });
  };
  const body = () => ({ ...fields, ...(canPick ? { clientId: v.existing ? clientId : null } : {}), country: v.country, budgetCurrency: v.budgetCurrency === cur ? "" : v.budgetCurrency });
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
        // For an existing client, only a lead that is still open could be the same one.
        const same = v.existing ? { leads: d.leads.filter((x) => !LEAD_CLOSED.includes(x.status)), clients: [] } : d;
        if (same.leads.length || same.clients.length) { setDups(same); return; }
      }
      const l = await post("/leads", body());
      toast("Lead saved");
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
      footer={<>{missing.length > 0 && <span className="mr-auto hidden self-center text-[12.5px] text-[var(--muted)] sm:block">Still needed: {missing.join(", ")}</span>}<Button variant="secondary" onClick={close}>Cancel</Button><Button busy={busy} onClick={() => save(false)}>{lead ? "Save" : "Save lead"}</Button></>}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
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
                  <span className="flex flex-wrap gap-2">
                    {canPick && <Button size="sm" disabled={busy} onClick={() => pickClient(x.id)}>New lead for this client</Button>}
                    <Button size="sm" variant="secondary" busy={busy} onClick={() => addTo("client", x)}>Add as a note</Button>
                  </span>
                </li>
              ))}
            </ul>
            <Button className="mt-3" size="sm" variant="ghost" busy={busy} onClick={() => save(true)}>It's different, save as a new lead</Button>
          </div>
        )}
        {canPick && (
          <div className="grid gap-4">
            <div role="radiogroup" aria-label="Who is the lead from?" className="grid gap-3 sm:grid-cols-2">
              <ClientChoice checked={!v.existing} onPick={() => setKind(false)} icon={<UserPlus />} title="New client" sub="Create the client once it's won" />
              <ClientChoice checked={v.existing} onPick={() => setKind(true)} icon={<Building2 />} title="Existing client" sub="The project goes under this client" />
            </div>
            {v.existing && (
              <Field label="Client" required error={fe.clientId?.[0]}>
                <Combobox value={v.clientId} onChange={pickClient} clearable={false} placeholder="Choose a client" searchPlaceholder="Search clients"
                  options={(clients.data ?? []).map((c: any) => ({ value: c.id, label: c.name, sub: [c.company !== c.name && c.company, countryName(c.country)].filter(Boolean).join(" · ") }))} />
              </Field>
            )}
          </div>
        )}
        {folded ? (
          // Already on file: one line, opened only to change something for this lead.
          <div className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 px-3.5 py-3">
            <Avatar id={v.clientId!} name={v.contactName || v.company} size={34} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-semibold">{[v.contactName, v.company !== v.contactName && v.company].filter(Boolean).join(" · ")}</p>
              <p className="truncate text-[12.5px] text-[var(--muted)]">{hidden ? "Email and phone are visible to sales only" : [v.email, v.phone].filter(Boolean).join(" · ") || "No email or phone on file"}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setEditContact(true)}><Pencil />Change</Button>
          </div>
        ) : !(canPick && v.existing && !v.clientId) && (
          <FormPart title="Contact" sub={v.existing ? "Changes here are for this lead only." : "A name or company, and an email or phone number."}>
            <Field label="Contact name" error={fe.contactName?.[0]}><Input value={v.contactName} onChange={(e) => set({ contactName: e.target.value })} placeholder="Full name" autoComplete="off" /></Field>
            <Field label="Company" error={fe.company?.[0]}><Input value={v.company} onChange={(e) => set({ company: e.target.value })} placeholder="Company name" autoComplete="off" /></Field>
            {hidden ? <p className="text-[13px] text-[var(--muted)] sm:col-span-2">The email and phone number are visible to sales only.</p> : <>
              <Field label="Email" error={fe.email?.[0]}><Input type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} placeholder="name@company.com" autoComplete="off" /></Field>
              <Field label="Phone" error={fe.phone?.[0]} info="Start with the country code, e.g. +44 for the UK."><Input type="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="+44 20 7946 0000" autoComplete="off" /></Field>
            </>}
          </FormPart>
        )}
        <FormPart title="The lead">
          <Field label="Source" required error={fe.sourceId?.[0]} info="Where it came from. Not in the list? Type it and choose Add."><SourcePicker value={v.sourceId} onChange={(x) => set({ sourceId: x })} /></Field>
          <Field label="Direction" info="Inbound: they contacted you. Outbound: you reached out to them.">
            <Segmented value={v.direction} onChange={(x) => set({ direction: x })} options={[{ id: "inbound", label: "Inbound" }, { id: "outbound", label: "Outbound" }]} />
          </Field>
          <Field label="Services"><ServicePicker value={v.serviceIds} onChange={(x) => set({ serviceIds: x })} /></Field>
          <Field label="Budget" error={fe.estimatedValueMinor?.[0]}>
            <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
              <MoneyInput currency={v.budgetCurrency} value={v.estimatedValueMinor} onChange={(m) => set({ estimatedValueMinor: m })} />
              <CurrencyPicker aria-label="Budget currency" value={v.budgetCurrency} onChange={(c) => set({ budgetCurrency: c })} />
            </div>
          </Field>
          <Field label="Title" error={fe.title?.[0]} info="A short name for the lead. Left empty, it's made from the company and service."><Input value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Shopify store rebuild" /></Field>
          <Field label="Priority">
            <Segmented value={v.priority} onChange={(x) => set({ priority: x })} options={[{ id: "low", label: "Low" }, { id: "normal", label: "Normal" }, { id: "high", label: "High" }]} />
          </Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea mention value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        </FormPart>
        <section className="rounded-xl border border-[var(--line)]">
          <button type="button" aria-expanded={moreOpen} onClick={() => setMore(!moreOpen)} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-black/[.02] dark:hover:bg-white/[.03]">
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-semibold">More details</span>
              <span className="block truncate text-[12.5px] text-[var(--muted)]">{filled.length ? `Filled in: ${filled.join(", ")}` : "Country, website, industry, source detail, profile link"}</span>
            </span>
            <ChevronDown className={cx("size-4 shrink-0 text-[var(--muted)] transition-transform", moreOpen && "rotate-180")} />
          </button>
          {moreOpen && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-[var(--line)] p-4 sm:grid-cols-2">
              <Field label="Country" info="Also sets the budget currency."><CountrySelect allowEmpty value={v.country} onChange={(c) => set({ country: c, ...(!lead && countryCurrency(c) && !v.estimatedValueMinor ? { budgetCurrency: countryCurrency(c)! } : {}) })} /></Field>
              <Field label="Website" error={fe.website?.[0]}><Input value={v.website} onChange={(e) => set({ website: e.target.value })} placeholder="company.com" /></Field>
              <Field label="Industry"><IndustryPicker value={v.industryId} onChange={(x) => set({ industryId: x })} /></Field>
              <Field label="Source detail"><Input value={v.sourceDetail} onChange={(e) => set({ sourceDetail: e.target.value })} placeholder="Campaign, job post or who referred them" /></Field>
              <Field label="ID or profile link" className="sm:col-span-2"><Input value={v.externalRef} onChange={(e) => set({ externalRef: e.target.value })} placeholder="e.g. the Upwork job or LinkedIn profile" /></Field>
            </div>
          )}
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
  const nav = useNavigate();
  const blankCall = { outcome: "interested", notes: "", nextFollowUpAt: "", callerId: null as string | null };
  const [call, setCall] = useState(blankCall);
  const [callTried, setCallTried] = useState(false);
  const [modal, setModal] = useState<null | "edit" | "won" | "lost">(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (q.isError && !q.data) {
    const gone = [403, 404].includes((q.error as any)?.status);
    return (
      <Card className="mx-auto mt-16 max-w-md text-center">
        <p className="text-[15px] font-bold">{gone ? "This lead isn't available" : "This lead couldn't load"}</p>
        <p className="mt-1.5 text-[13px] text-[var(--muted)]">{gone ? "It may have been deleted, or it isn't shared with you." : "Check your connection and try again."}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="ghost" onClick={() => nav("/leads")}>Back to leads</Button>
          {!gone && <Button onClick={() => q.refetch()}>Try again</Button>}
        </div>
      </Card>
    );
  }
  if (q.isLoading || !q.data) return <Spinner page />;
  const l = q.data;
  const cur = me!.settings.locale.currency;
  const uid = me!.user.id;
  const isBringer = l.bringer_id === uid;
  const rejected = l.status === "rejected";
  const closed = LEAD_CLOSED.includes(l.status);
  const canEdit = (isBringer || can("leads.manage")) && !rejected;
  const canCall = (l.caller_id === uid || isBringer || can("leads.manage")) && !closed;
  const canStage = canEdit && !closed;
  const name = (x: string | null) => l.people.find((p: any) => p.id === x)?.name ?? null;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["lead", id] }); qc.invalidateQueries({ queryKey: ["leads"] }); qc.invalidateQueries({ queryKey: ["record-activity", `/leads/${id}`] }); };
  const run = async (fn: () => Promise<any>, msg: string) => { setBusy(true); setErr(null); try { await fn(); toast(msg); refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const at = barIndex(l.status);
  const steps = rejected ? ["new", "rejected"] : BAR;
  const callChecks = validateCall(call);
  // Who makes the next call: whoever calls now, until someone else is picked. A won or lost lead has no next call.
  const nextCaller = call.callerId ?? l.caller_id ?? uid;
  const hasNext = !["converted", "not_interested"].includes(call.outcome);
  const callFe: Record<string, string | undefined> = { ...Object.fromEntries(Object.entries((err as any)?.fields ?? {}).map(([k, v]: any) => [k, v?.[0]])), ...(callTried ? callChecks : {}) };
  const saveCall = () => {
    setCallTried(true);
    if (Object.keys(callChecks).length) return;
    if (call.outcome === "converted") { setModal("won"); return; } // asks for the deal winner and account manager first
    const { callerId: _, ...c } = call;
    run(async () => {
      const r = await post<any>(`/leads/${l.id}/calls`, { ...c, ...(hasNext ? { callerId: nextCaller } : {}), nextFollowUpAt: call.nextFollowUpAt ? new Date(call.nextFollowUpAt).toISOString() : null });
      setCall(blankCall); setCallTried(false);
      // Handed to someone else: it's off this person's list now.
      if (!r.stillYours) nav("/leads");
    }, hasNext && nextCaller !== uid && (call.nextFollowUpAt || nextCaller !== l.caller_id) ? "Call logged · the next caller has been told" : "Call logged");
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
        {rejected && (
          <div className="mb-4 rounded-xl border border-[#f3b7a8] bg-[#fdf0ec] px-4 py-3 text-[13px] text-[#8a2a16] dark:bg-[#8a2a16]/20 dark:text-[#f5b4a3]">
            <b>Rejected</b> by {l.reviewer_name ?? "the Sales TL"}{l.reviewed_at ? ` on ${fmtDate(l.reviewed_at)}` : ""}: “{l.rejection_comment}”. A rejected lead is kept with its comment and can't be reopened.
          </div>
        )}

        {/* The pipeline: where the lead is, moving it, and closing it. Each stage has its own colour. */}
        <div className="mb-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
          <ol className="scrollbar-none flex overflow-x-auto rounded-md" aria-label="Lead stage">
            {steps.map((st, i) => {
              const done = rejected ? i === 0 : l.status !== "lost" && i < at;
              const now = rejected ? i === 1 : l.status !== "lost" && i === at;
              const win = st === "converted" && canCall;
              const clickable = win || canStage && (LEAD_MANUAL_STAGES as readonly string[]).includes(st) && !now && !busy;
              const last = i === steps.length - 1;
              const text = st === "contacted" && l.status === "follow_up" ? "Follow-up" : SHORT[st] ?? label(st);
              return (
                <li key={st} aria-current={now ? "step" : undefined} className={cx("min-w-[84px] flex-1", i > 0 && "-ml-[7px]")}>
                  <button type="button" disabled={!clickable} title={win ? "Mark won" : clickable ? `Move to ${label(st)}` : STAGE_INFO[st]}
                    onClick={() => (win ? setModal("won") : run(() => put(`/leads/${l.id}`, { status: st }), `Moved to ${label(st)}`))}
                    className={cx("flex h-11 w-full items-center justify-center whitespace-nowrap text-[12px] font-semibold outline-none transition focus-visible:underline sm:text-[12.5px]", last ? "pr-1" : "pr-2.5", i ? "pl-3" : "pl-1",
                      clickable && "cursor-pointer hover:brightness-95", !now && !done && "bg-[#eceef3] text-[var(--muted)] dark:bg-white/[.07]", done && "text-[var(--text)]")}
                    style={{ clipPath: arrow(i === 0, last), ...(now ? { background: tone, color: "#fff" } : done ? { background: `color-mix(in srgb, ${tone} 28%, var(--card))` } : {}) }}>
                    {text}{done && <span className="sr-only"> (done)</span>}
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12.5px] text-[var(--muted)]">{canStage ? "Calls move a new lead along. Click a stage to move it by hand." : l.status === "converted" ? "Won. It moves to Onboarded by itself once its project is created." : l.status === "onboarded" ? "Won, and its project is set up." : closed ? "This lead is closed." : ""}</p>
            {canStage && (
              <div className="flex flex-wrap gap-2">
                {["contacted", "follow_up"].includes(l.status) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => put(`/leads/${l.id}`, { status: l.status === "follow_up" ? "contacted" : "follow_up" }), l.status === "follow_up" ? "Follow-up done" : "Marked for follow-up")}>{l.status === "follow_up" ? "Follow-up done" : "Needs follow-up"}</Button>}
                <Button size="sm" variant="secondary" onClick={() => setModal("lost")}>Mark as lost</Button>
                {canCall && <Button size="sm" onClick={() => setModal("won")}><Check />Mark won</Button>}
              </div>
            )}
          </div>
          {l.status === "lost" && <p className="mt-3 rounded-lg bg-[#fde8e4] px-3 py-2 text-[13px] text-[#a1301b]"><b>Lost</b>{l.lost_reason_name ? `: ${l.lost_reason_name}` : ""}</p>}
          {l.status === "lost" && l.lost_note && <TaggedText className="mt-2 rounded-lg bg-[var(--bg)] px-3 py-2 text-[13px]" text={l.lost_note} />}
        </div>

        <div className="grid gap-x-8 border-b border-[var(--line)] pb-4 md:grid-cols-2">
          <PropRow icon={<UserPlus />} color="#2563eb" label="Brought by">{name(l.bringer_id)}</PropRow>
          <PropRow icon={<Building2 />} color="#9333ea" label="Client">{l.client ? <span className="flex flex-wrap items-center gap-1.5">{can("clients.view", "projects.view_all") ? <Link to={`/clients/${l.client.id}`} className={linkCls}>{l.client.name}</Link> : l.client.name}{l.existing_client && <Chip text="existing" tone="#64748b" />}</span> : "New client"}</PropRow>
          <PropRow icon={<Wallet />} color="#16a34a" label="Budget">{budget(l, cur) ?? <span className="text-[var(--muted)]">Not given</span>}</PropRow>
          <PropRow icon={<Flag />} color={l.priority === "high" ? "#dc2626" : l.priority === "low" ? "#64748b" : "#ca8a04"} label="Priority"><span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold uppercase text-white" style={{ background: l.priority === "high" ? "#dc2626" : l.priority === "low" ? "#64748b" : "#ca8a04" }}>{l.priority === "high" ? "High" : l.priority === "low" ? "Low" : "Normal"}</span></PropRow>
          <PropRow icon={<Trophy />} color="#16a34a" label="Deal winner">{name(l.converter_id) ?? <span className="text-[var(--muted)]">Not won yet</span>}</PropRow>
          {l.account_manager_name && <PropRow icon={<UserCog />} color="#0f766e" label="Account manager">{l.account_manager_name}</PropRow>}
          <PropRow icon={<CalendarClock />} color={overdue ? "#dc2626" : "#ea580c"} label="Next follow-up">{followUp ? <span className={cx(overdue && "font-semibold text-[#b4441f]")}>{fmtDateTime(l.next_follow_up_at)}{overdue && " · overdue"}</span> : <span className="text-[var(--muted)]">None set</span>}</PropRow>
          <PropRow icon={<Tag />} color="#be123c" label="Source">{l.source_name ? <span className="flex flex-wrap gap-1"><Chip text={l.source_name} big />{l.source_detail && <span className="text-[var(--muted)]">{l.source_detail}</span>}</span> : null}</PropRow>
          <PropRow icon={<PhoneCall />} color="#4f46e5" label="Calls"><b>{l.calls.length}</b> <span className="text-[var(--muted)]">· {ageDays === 0 ? "added today" : `${ageDays} day${ageDays > 1 ? "s" : ""} old`}</span></PropRow>
          <PropRow icon={<ArrowLeftRight />} color="#0d9488" label="Direction">{l.direction === "outbound" ? "Outbound" : "Inbound"}</PropRow>
          <PropRow icon={<MapPin />} color="#ea580c" label="Country">{l.country ? countryName(l.country) : null}</PropRow>
          <PropRow icon={<Factory />} color="#7c3aed" label="Industry">{l.industry_name}</PropRow>
          <PropRow icon={<Package />} color="#db2777" label="Services">{l.service_names?.length ? <span className="flex flex-wrap gap-1">{l.service_names.map((n: string) => <Chip key={n} text={n} big />)}</span> : null}</PropRow>
          <PropRow icon={<Mail />} color="#2563eb" label="Email">{l.contact_hidden ? <span className="text-[var(--muted)]">Visible to sales only</span> : l.email ? <a href={`mailto:${l.email}`} className={linkCls}>{l.email}</a> : null}</PropRow>
          <PropRow icon={<Phone />} color="#0891b2" label="Phone">{l.contact_hidden ? <span className="text-[var(--muted)]">Visible to sales only</span> : l.phone ? <a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`} className={linkCls}>{l.phone}</a> : null}</PropRow>
          <PropRow icon={<Link2 />} color="#475569" label="ID or profile">{l.external_ref ? (/^https?:\/\//.test(l.external_ref) ? link(l.external_ref, "Open link") : l.external_ref) : null}</PropRow>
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
                  <Field label="Notes" required={call.outcome === "not_interested"} error={callFe.notes}><Textarea mention value={call.notes} onChange={(e) => setCall({ ...call, notes: e.target.value })} /></Field>
                  <div className="grid content-start gap-3">
                    <Field label="Next follow-up" required={call.outcome === "follow_up"} error={callFe.nextFollowUpAt}><Input type="datetime-local" value={call.nextFollowUpAt} onChange={(e) => setCall({ ...call, nextFollowUpAt: e.target.value })} /></Field>
                    {hasNext && <Field label="Caller" hint="Who makes the next call. They're told, and can see this lead."><UserPicker value={nextCaller} onChange={(x) => setCall({ ...call, callerId: x })} /></Field>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button busy={busy} onClick={saveCall}>{call.outcome === "converted" ? "Continue" : "Save call"}</Button>
                  {call.outcome === "converted" && <span className="text-[13px] text-[var(--muted)]">Next you pick the deal winner and the account manager.</span>}
                </div>
              </div>
            </Card>
          )}
          {l.notes && <Card title="Notes"><TaggedText className="text-[13.5px]" text={l.notes} /></Card>}
        </div>
      </div>
      <RecordActivityPanel base={`/leads/${l.id}`} created={l.created_at} kinds={[["comment", "Comments"], ["call", "Calls"], ["change", "Changes"]]} />
      <LeadForm open={modal === "edit"} onClose={() => setModal(null)} lead={l} />
      <WonModal open={modal === "won"} lead={l} said={call.outcome === "converted" ? call.notes : ""} onClose={() => setModal(null)} onDone={() => { setCall(blankCall); setCallTried(false); refresh(); }} />
      <LostModal open={modal === "lost"} lead={l} onClose={() => setModal(null)} onDone={refresh} />
    </div>
  );
}

/** Short stage names so the whole pipeline fits on one line. */
const SHORT: Record<string, string> = { proposal_sent: "Proposal", negotiation: "Negotiate" };
/** What the last two stages mean; neither is set by hand. */
const STAGE_INFO: Record<string, string> = { converted: "The deal is won", onboarded: "Set by itself once the won lead's project is created" };
/** The arrow shape of a step in the stage bar: flat at the start of the first one and the end of the last one. */
const arrow = (first: boolean, last: boolean) => `polygon(0 0, ${last ? "100% 0, 100% 100%" : "calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%"}, 0 100%${first ? "" : ", 10px 50%"})`;
/** Lead stage colours, like ClickUp statuses. */
const LEAD_TONES: Record<string, string> = {
  new: "#2563eb", contacted: "#0891b2", follow_up: "#ea580c", qualified: "#7c3aed", proposal_sent: "#db2777", negotiation: "#c2410c",
  converted: "#16a34a", onboarded: "#0d9488", lost: "#dc2626", rejected: "#64748b",
};

/**
 * Marks a lead won, as a converted call so the sales stats stay right. Asks who won the deal and who does the client's
 * billing: an existing client starts with its current account manager, for a new client one has to be chosen.
 */
function WonModal({ open, lead: l, said, onClose, onDone }: { open: boolean; lead: any; said: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { me } = useSession();
  const blank = { winner: undefined as string | undefined, manager: undefined as string | undefined, note: undefined as string | undefined, value: undefined as number | null | undefined, currency: undefined as string | undefined };
  const [f, setF] = useState(blank);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const winner = f.winner ?? me!.user.id, manager = f.manager ?? l.client_manager_id ?? null, note = f.note ?? (said || "Proposal signed");
  const cur = me!.settings.locale.currency, value = f.value !== undefined ? f.value : l.estimated_value_minor ?? null, currency = f.currency ?? (l.budget_currency || cur);
  const client = l.client?.name;
  const close = () => { setF(blank); setTried(false); setErr(null); onClose(); };
  const save = async () => {
    setTried(true); setErr(null);
    if (!manager) return;
    setBusy(true);
    try {
      await post(`/leads/${l.id}/calls`, { outcome: "converted", notes: note, winnerId: winner, accountManagerId: manager, estimatedValueMinor: value, budgetCurrency: currency === cur ? "" : currency });
      toast(l.client_id ? "Lead won · now set up the project" : "Lead won · now create the client");
      qc.invalidateQueries({ queryKey: ["client"] }); onDone(); close();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={close} title="Mark won" footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button busy={busy} onClick={save}>Mark won</Button></>}>
      <div className="grid gap-4">
        <Field label="Deal winner" required hint="Who gets the credit for this deal."><UserPicker value={winner} onChange={(x) => setF({ ...f, winner: x ?? undefined })} /></Field>
        <Field label="Account manager (billing)" required error={tried && !manager ? "Choose who does the billing" : undefined}
          hint={!client ? "Who does the billing for this new client." : !l.client_manager_id ? `${client} has no account manager yet.` : manager === l.client_manager_id ? `Already manages ${client}. Pick someone else to change it.` : `Becomes ${client}'s account manager.`}>
          <AccountManagerPicker value={manager} onChange={(x) => setF({ ...f, manager: x ?? undefined })} />
        </Field>
        <Field label="Budget" hint="The amount agreed. It's saved on the lead.">
          <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
            <MoneyInput currency={currency} value={value} onChange={(m) => setF({ ...f, value: m })} />
            <CurrencyPicker aria-label="Budget currency" value={currency} onChange={(c) => setF({ ...f, currency: c })} />
          </div>
        </Field>
        <Field label="Note"><Textarea mention value={note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <p className="text-[13px] text-[var(--muted)]">{client ? <>Next: create the project under {client}.</> : "Next: create the client, then the project."}</p>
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
        <Field label="Note"><Textarea mention value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Went with a cheaper freelancer" /></Field>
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
    { done: !!l.client, label: l.client ? <>{l.existing_client ? "Existing client" : "Client"} <Link className="font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]" to={`/clients/${l.client.id}`}>{l.client.name}</Link></> : "New client created" },
    { done: l.projects.length > 0, label: l.projects.length ? <>Project{l.projects.length > 1 ? "s" : ""} {l.projects.map((p: any, i: number) => <span key={p.id}>{i > 0 && ", "}<Link className="font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]" to={`/projects/${p.id}`}>{p.name}</Link></span>)}</> : "Project set up: billing, contracts and team" },
    { done: !!ob && ob.mustLeft === 0, label: ob ? <>Onboarding checklist: {ob.done} of {ob.total} done{ob.mustLeft > 0 && <span className="text-[#8a5300] dark:text-[#f0a531]"> · {ob.mustLeft} must-do left</span>}</> : "Onboarding checklist" },
  ];
  return (
    <Card title="Onboarding" sub={l.existing_client ? "From won lead to a project under this client." : "From won lead to client and project."}>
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
                <div className="min-w-56 flex-1"><Field label="Already a client? Link them instead"><Combobox value={pick} onChange={setPick} options={(clients.data ?? []).map((c: any) => ({ value: c.id, label: c.name, sub: c.company }))} placeholder="Search clients" /></Field></div>
                <Button variant="secondary" disabled={!pick || busy} onClick={() => pick && link(pick)}>Link</Button>
              </div>
            )}
          </div>
        </div>
      )}
      {canAct && l.client && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {canProject
            ? <Button variant={l.projects.length ? "secondary" : "primary"} onClick={() => nav(projectUrl(l.client.id))}>{l.projects.length ? "Add another project" : `Create project for ${l.client.name}`}</Button>
            : <><Button variant={l.projects.length ? "secondary" : "primary"} busy={busy} onClick={requestProject}>Ask for the project to be set up</Button><span className="text-[13px] text-[var(--muted)]">Project Managers and admins get a link with the form filled in from this lead.</span></>}
        </div>
      )}
    </Card>
  );
}
