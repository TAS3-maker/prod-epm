import { RateBadge } from "../components/ui";
import { projectMoney, typeLabel } from "./Projects";
import { ActivityLog } from "../components/ActivityLog";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, Building2, CalendarClock, CalendarDays, Clock3, FileText, Globe, Mail, MapPin, Pencil, Percent, Phone, Plus, Receipt, Tag, Target, Upload, User, UserCog, Wallet } from "lucide-react";
import { Chip, PropRow, RecordActivityPanel, RecordHeader } from "./ProjectParts";
import { STATUS_TONES } from "../lib/colors";
import { TAX_ID, countryName, formatMinutes, taxIdInfo, taxIdWarning, validateClient } from "@eszy/shared";
import { get, post, put } from "../lib/api";
import { useSession } from "../lib/session";
import { useAction, useClients } from "../lib/hooks";
import { BarChart, RankList } from "../components/Charts";
import {
  focusFirstError, Button, Card, Checkbox, DataTable, DetailList, Empty, ErrorNote, Field, Input, LinkButton, Modal, PageHeader, Pill, Select, Spinner, Stat, StatGrid,
  Tabs, Textarea, fmtDate, fmtDateTime, hrs, useToast, type Column, RichText } from "../components/ui";
import { ImportModal } from "./People";
import { AccountManagerPicker, CountrySelect, DueDaysPicker } from "../components/Masters";
import { fmtAmounts, sumAmounts, amountsSort } from "../lib/money";


export function Clients() {
  const { can } = useSession();
  const nav = useNavigate();
  const q = useClients();
  const [status, setStatus] = useState("active");
  const [edit, setEdit] = useState<any | null>(null);
  const [importing, setImporting] = useState(false);
  const all = q.data ?? [];
  const rows = all.filter((c) => status === "all" || c.status === status);
  const moneyOn = can("money.view");
  const cols: Column<any>[] = [
    { key: "n", header: "Client", cell: (c) => <><span className="font-semibold">{c.name}</span><div className="text-[12.5px] text-[var(--muted)]">{[countryName(c.country), c.legal_name].filter(Boolean).join(" · ")}{c.lead_id ? "" : " · no lead"}</div></>, sort: (c) => c.name.toLowerCase(), text: (c) => `${c.name} ${c.legal_name ?? ""} ${c.company ?? ""}` },
    { key: "c", header: "Main contact", cell: (c) => <>{c.contact_name || "—"}{c.email && <div className="text-[12.5px] text-[var(--muted)]">{c.email}</div>}</>, text: (c) => `${c.contact_name} ${c.email}` },
    { key: "co", header: "Country", optional: true, cell: (c) => countryName(c.country), sort: (c) => countryName(c.country), filter: (c) => countryName(c.country) },
    { key: "p", header: "Projects", cell: (c) => <>{c.active_projects}<span className="text-[var(--muted)]"> / {c.project_count}</span></>, sort: (c) => c.project_count, align: "right" },
    { key: "h", header: "Hours", cell: (c) => hrs(c.logged_minutes), sort: (c) => c.logged_minutes, align: "right", optional: true },
    { key: "o", header: "Outstanding", cell: (c) => (c.outstanding?.length ? <span className="font-semibold text-[#9c3a19]">{fmtAmounts(c.outstanding)}</span> : "—"), sort: (c) => amountsSort(c.outstanding), align: "right", hide: !moneyOn },
    { key: "ar", header: "Average rate", cell: (c) => <RateBadge value={c.avg_rates?.length ? fmtAmounts(c.avg_rates, "—", "/h") : null} />, sort: (c) => amountsSort(c.avg_rates), align: "right", hide: !moneyOn },
  ];
  return (
    <>
      <PageHeader title="Clients" sub="Clients from won leads, or created directly. How each one pays is set on its projects."
        actions={can("clients.manage") && <>{can("import_export") && <Button variant="secondary" onClick={() => setImporting(true)}><Upload />Import</Button>}<Button onClick={() => setEdit({})}><Plus />New client</Button></>} />
      <StatGrid cols={3}>
        <Stat label="Active clients" value={all.filter((c) => c.status === "active").length} onClick={() => setStatus("active")} active={status === "active"} />
        <Stat label="With active projects" value={all.filter((c) => c.active_projects).length} />
        {moneyOn ? <Stat label="Outstanding" value={fmtAmounts(sumAmounts(all.map((c) => c.outstanding)), "Nothing owed")} tone="late" /> : <Stat label="Clients" value={all.length} />}
      </StatGrid>
      <DataTable rows={rows} columns={cols} rowKey={(c) => c.id} loading={q.isLoading} onRowClick={(c) => nav(`/clients/${c.id}`)} exportName="clients" searchPlaceholder="Search name, legal name, contact or email"
        empty={all.length ? "No clients match these filters." : "No clients yet. Add one, or convert a won lead."}
        filters={<Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-32" aria-label="Status"><option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option></Select>} />
      <ClientForm client={edit} onClose={() => setEdit(null)} />
      <ImportModal open={importing} onClose={() => setImporting(false)} entity="clients" title="Import clients" invalidate={["clients"]} />
    </>
  );
}

/** The company's home country, from its currency, as the default for new clients. */
const countryOf = (cur?: string) => (cur === "INR" ? "IN" : cur === "USD" ? "US" : cur === "GBP" ? "GB" : cur === "AED" ? "AE" : cur === "AUD" ? "AU" : cur === "CAD" ? "CA" : null);
/**
 * New client, as in the Lead to Payment guide: created directly, without the lead process. Only the name matters; the
 * rest can be added later. How the client pays and contracts are set on each project. The country sets the tax ID type.
 */
/**
 * New or edit client. `client` with no id opens it empty (or with a typed name). With `onCreated`, a new client is handed
 * back to the caller (e.g. the client picker on the project form) instead of opening its page.
 */
export function ClientForm({ client, onClose, onCreated }: { client: any; onClose: () => void; onCreated?: (c: any) => void }) {
  const open = !!client;
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const { can, me } = useSession();
  const isNew = !client?.id;
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState<null | "save" | "project">(null);
  const home = (me?.settings as any)?.tax?.country || countryOf(me?.settings?.locale?.currency) || "IN";
  const v = f ?? {
    name: client?.name ?? "", country: client?.country ?? home, contactName: client?.contact_name ?? "", email: client?.email ?? "", legalName: client?.legal_name ?? "",
    taxId: client?.tax_id ?? "", taxNotRegistered: !!client?.tax_not_registered, dueDays: client?.due_days ?? 7, address: client?.address ?? "", accountManagerId: client?.account_manager_id ?? null,
  };
  const set = (p: any) => setF({ ...v, ...p });
  const close = () => { setF(null); setErr(null); setTried(false); onClose(); };
  const tax = taxIdInfo(v.country);
  const [tried, setTried] = useState(false);
  const checks = validateClient({ ...v, dueDays: Number(v.dueDays) });
  const serverFe = (err as any)?.fields ?? {};
  const fe: Record<string, string[] | undefined> = { ...serverFe, ...(tried ? Object.fromEntries(Object.entries(checks).map(([k, m]) => [k, [m]])) : {}) };
  const save = async (thenProject: boolean) => {
    setErr(null); setTried(true);
    if (Object.keys(checks).length) { focusFirstError(); return; }
    setBusy(thenProject ? "project" : "save");
    try {
      const body = { ...v, name: v.name.trim(), taxId: v.taxNotRegistered ? "" : v.taxId.trim().toUpperCase(), dueDays: Number(v.dueDays), accountManagerId: f && "accountManagerId" in f && f.accountManagerId !== (client?.account_manager_id ?? null) ? f.accountManagerId : undefined };
      if (isNew) {
        const c = await post("/clients", body);
        toast(`${c.name} created`); qc.invalidateQueries({ queryKey: ["clients"] });
        setF(null); setTried(false);
        if (onCreated) { onCreated(c); return; }
        close();
        nav(thenProject ? `/projects/new?clientId=${c.id}` : `/clients/${c.id}`);
        return;
      }
      await put(`/clients/${client.id}`, body); toast("Client saved");
      qc.invalidateQueries({ queryKey: ["clients"] }); qc.invalidateQueries({ queryKey: ["client", client.id] }); close();
    } catch (e) { setErr(e); } finally { setBusy(null); }
  };
  return (
    <Modal open={open} onClose={close} title={isNew ? "New client" : `Edit client · ${client?.name}`} wide
      footer={<>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant={isNew && !onCreated && can("projects.manage", "projects.billing") ? "secondary" : "primary"} busy={busy === "save"} onClick={() => save(false)}>{isNew ? "Save client" : "Save"}</Button>
        {isNew && !onCreated && can("projects.manage", "projects.billing") && <Button busy={busy === "project"} onClick={() => save(true)}>Save &amp; set up project →</Button>}
      </>}>
      <div className="grid gap-5">
        {isNew && <p className="rounded-xl border border-[var(--brand-2)]/30 bg-[var(--brand-soft)]/60 px-4 py-3 text-[13.5px] text-[var(--brand)] dark:text-white">Created directly, without the lead process. Only the name matters; the rest can be added later. How the client pays and contracts are set on each project.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Client name" required error={fe.name?.[0]}><Input autoFocus value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="Company or person" /></Field>
          <Field label="Country" required error={fe.country?.[0]} hint="Sets currency, tax ID type and invoice template."><CountrySelect value={v.country} onChange={(c) => set({ country: c })} /></Field>
          <Field label="Main contact"><Input value={v.contactName} onChange={(e) => set({ contactName: e.target.value })} placeholder="Full name" /></Field>
          <Field label="Contact email" error={fe.email?.[0]}><Input type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} /></Field>
          <Field label="Legal name" error={fe.legalName?.[0]}><Input value={v.legalName} onChange={(e) => set({ legalName: e.target.value })} /></Field>
          <Field label={tax.label} error={fe.taxId?.[0]}>
            <Input value={v.taxNotRegistered ? "" : v.taxId} disabled={v.taxNotRegistered} placeholder={tax.example ? `e.g. ${tax.example}` : ""} onChange={(e) => set({ taxId: e.target.value })} />
            <p className="mt-1.5 text-[12.5px] text-[var(--muted)]">{v.country in TAX_ID ? `The client's ${tax.tax} number in ${countryName(v.country)}.` : "The client's tax registration number, if they have one."}</p>
            <div className="mt-2.5"><Checkbox label="Not registered for tax" checked={v.taxNotRegistered} onChange={(x) => set({ taxNotRegistered: x, ...(x ? { taxId: "" } : {}) })} /></div>
          </Field>
          {!isNew && <Field label="Address" className="sm:col-span-2"><Input value={v.address} onChange={(e) => set({ address: e.target.value })} /></Field>}
          <Field label="Default due days" error={fe.dueDays?.[0]} hint="Payment terms for this client's invoices. Type a number for other terms.">
            <DueDaysPicker value={Number(v.dueDays)} onChange={(d) => set({ dueDays: d })} short />
          </Field>
          {!me?.user.accountLimited && !me?.amPerProject && <Field label="Account manager" info="Who does this client's billing. An Account Manager gets the client in their accounts."><AccountManagerPicker value={v.accountManagerId} onChange={(x) => set({ accountManagerId: x })} /></Field>}
        </div>
        <ErrorNote error={err} />
      </div>
    </Modal>
  );
}

export function ClientDetail() {
  const { id } = useParams();
  const { can, money } = useSession();
  const pmoney = projectMoney(money);
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "overview";
  const [edit, setEdit] = useState(false);
  const q = useQuery({ queryKey: ["client", id], queryFn: () => get(`/clients/${id}`) });
  if (q.isLoading) return <Spinner page />;
  if (!q.data) return <Empty icon={<Building2 />} title="Client not found" />;
  const c = q.data;
  const moneyOn = can("money.view");
  const active = c.projects.filter((p: any) => p.status === "active").length;
  const tax = c.tax_not_registered ? "Not registered for tax" : c.tax_id ? <>{c.tax_id}{taxIdWarning(c.country, c.tax_id) && <span title={taxIdWarning(c.country, c.tax_id)!} className="ml-1.5 rounded bg-[#fff2d6] px-1.5 text-[12px] font-semibold text-[#8a5300]">check format</span>}</> : null;
  const linkCls = "font-medium text-[var(--brand)] hover:underline dark:text-[var(--accent)]";
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0">
        <RecordHeader back={{ to: "/clients", label: "Clients" }} name={c.name}
          meta={<>
            {c.legal_name && <span className="font-semibold text-[var(--text)]">{c.legal_name}</span>}
            <span>{countryName(c.country)}</span>
            <span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-[.03em] text-white" style={{ background: c.status === "active" ? STATUS_TONES.active : STATUS_TONES.ended }}>{c.status === "active" ? "Active" : "Inactive"}</span>
          </>}
          actions={<>
            {c.email && <a href={`mailto:${c.email}`}><Button variant="secondary" size="sm"><Mail />Email</Button></a>}
            {c.phone && <a href={`tel:${c.phone}`}><Button variant="secondary" size="sm"><Phone />Call</Button></a>}
            {c.website && <a href={c.website} target="_blank" rel="noreferrer"><Button variant="secondary" size="sm"><Globe />Website</Button></a>}
            {can("clients.manage") && <Button size="sm" variant="secondary" onClick={() => setEdit(true)}><Pencil />Edit</Button>}
            {can("projects.manage") && <LinkButton size="sm" to={`/projects/new?clientId=${c.id}`}><Plus />New project</LinkButton>}
          </>} />

        <div className="grid gap-x-8 border-b border-[var(--line)] pb-4 md:grid-cols-2">
          <PropRow icon={<User />} color="#2563eb" label="Main contact">{c.contact_name}</PropRow>
          <PropRow icon={<Briefcase />} color="#7c3aed" label="Projects"><b>{active}</b> active <span className="text-[var(--muted)]">of {c.projects.length}</span></PropRow>
          <PropRow icon={<Mail />} color="#db2777" label="Email">{c.email ? <a href={`mailto:${c.email}`} className={linkCls}>{c.email}</a> : null}</PropRow>
          <PropRow icon={<Clock3 />} color="#0d9488" label="Hours worked"><b>{hrs(c.totals.logged_minutes)}</b> <span className="text-[var(--muted)]">by {c.people.length} {c.people.length === 1 ? "person" : "people"}</span></PropRow>
          <PropRow icon={<Phone />} color="#0891b2" label="Phone">{c.phone ? <a href={`tel:${c.phone}`} className={linkCls}>{c.phone}</a> : null}</PropRow>
          {moneyOn ? <PropRow icon={<Receipt />} color="#4f46e5" label="Invoiced"><b>{fmtAmounts(c.totals.invoiced, money(0))}</b> <span className="text-[var(--muted)]">· {fmtAmounts(c.totals.paid, money(0))} received</span></PropRow>
            : <PropRow icon={<CalendarDays />} color="#ea580c" label="Added">{fmtDate(c.created_at)}</PropRow>}
          <PropRow icon={<MapPin />} color="#ea580c" label="Country">{countryName(c.country)}{c.state ? `, ${c.state}` : ""}</PropRow>
          {moneyOn && <PropRow icon={<Wallet />} color={c.totals.outstanding?.length ? "#dc2626" : "#16a34a"} label="Outstanding">{c.totals.outstanding?.length ? <b className="text-[#b4441f]">{fmtAmounts(c.totals.outstanding, "")}</b> : <span className="font-semibold text-[#17623f] dark:text-[#8fd8b2]">Nothing owed</span>}</PropRow>}
          <PropRow icon={<FileText />} color="#64748b" label={taxIdInfo(c.country).label}>{tax}</PropRow>
          {moneyOn && <PropRow icon={<Percent />} color="#ca8a04" label="Average rate"><RateBadge value={c.totals.avg_rates?.length ? fmtAmounts(c.totals.avg_rates, "—", "/h") : null} /> {c.totals.approved_minutes ? <span className="text-[var(--muted)]">· {hrs(c.totals.approved_minutes)} approved</span> : null}</PropRow>}
          <PropRow icon={<Target />} color="#9333ea" label="From lead">{c.lead_id ? <Link to={`/leads/${c.lead_id}`} className={linkCls}>{c.lead_title ?? "Open lead"}</Link> : "Created directly"}</PropRow>
          <PropRow icon={<CalendarClock />} color="#0369a1" label="Due days">{c.due_days != null ? `${c.due_days} days` : null}</PropRow>
          <PropRow icon={<UserCog />} color="#0f766e" label="Account manager">{c.account_manager_name}</PropRow>
          {(c.source_name || c.account_name) && <PropRow icon={<Tag />} color="#be123c" label="Source"><span className="flex flex-wrap gap-1">{[c.source_name, c.account_name].filter(Boolean).map((t: string) => <Chip key={t} text={t} big />)}</span></PropRow>}
          {c.address && <PropRow icon={<Building2 />} color="#475569" label="Address">{c.address}</PropRow>}
        </div>

        <div className="mt-2">
          <Tabs value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
            { id: "overview", label: "Overview" }, { id: "projects", label: "Projects", count: c.projects.length },
            { id: "invoices", label: "Invoices", count: c.invoices.length, hide: !can("invoices.view") },
          ]} />
        </div>
        {tab === "overview" && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Hours by month" className="lg:col-span-2">
              <BarChart title="" data={c.months} x={(m) => new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "2-digit" })} series={[{ key: "minutes", label: "Hours", color: "var(--series-1)" }]} format={(v) => formatMinutes(v)} height={190} />
            </Card>
            <Card title="Who works for them" sub="All-time hours, top 8">
              <RankList format={hrs} rows={c.people.slice(0, 8).map((p: any) => ({ key: p.id, label: <Link to={`/people/${p.id}`} className="hover:underline">{p.name}</Link>, value: p.minutes, sub: `last ${fmtDate(p.last_on, { day: "numeric", month: "short" })}` }))} empty="Nobody has logged hours yet." />
            </Card>
            <Card title="About this client" sub={`Added ${fmtDate(c.created_at)}${c.created_by_name ? ` by ${c.created_by_name}` : ""}`}>
              {c.notes ? <RichText className="text-[13.5px]" text={c.notes} /> : <p className="text-[13px] text-[var(--muted)]">No notes. Add them in Edit, or comment on the right to talk with the team.</p>}
            </Card>
          </div>
        )}
        {tab === "projects" && (
          <DataTable rows={c.projects} rowKey={(p: any) => p.id} rowHref={(p: any) => `/projects/${p.id}`} search={false}
            columns={[
              { key: "n", header: "Project", cell: (p: any) => p.name, sort: (p: any) => p.name },
              { key: "t", header: "Type", cell: (p: any) => typeLabel(p) },
              { key: "pm", header: "PM", cell: (p: any) => p.pm_name ?? "—" },
              { key: "s", header: "Status", cell: (p: any) => <Pill status={p.status} /> },
              { key: "h", header: "Hours", cell: (p: any) => <>{hrs(p.logged_minutes)}{p.cap_minutes ? <span className="text-[var(--muted)]"> of {hrs(p.cap_minutes)}</span> : null}</>, align: "right", sort: (p: any) => p.logged_minutes },
              { key: "r", header: "Rate / price", cell: (p: any) => (p.type === "retainer" ? `${pmoney(p, p.price_minor)}/${p.invoice_frequency ?? "period"}` : p.type === "fixed" ? pmoney(p, p.price_minor) : `${pmoney(p, p.hourly_rate_minor)}/h`), align: "right", hide: !moneyOn },
              { key: "ar", header: "Average rate", cell: (p: any) => <RateBadge value={p.avg_rate_minor != null ? `${pmoney(p, p.avg_rate_minor)}/h` : null} />, sort: (p: any) => Number(p.avg_rate_minor ?? -1), align: "right", hide: !moneyOn },
            ]} />
        )}
        {tab === "invoices" && (
          <DataTable rows={c.invoices} rowKey={(i: any) => i.id} rowHref={(i: any) => `/invoices/${i.id}`} search={false} empty="No invoices yet."
            columns={[
              { key: "n", header: "Number", cell: (i: any) => i.number, sort: (i: any) => i.number },
              { key: "p", header: "Project", cell: (i: any) => i.project_name },
              { key: "d", header: "Date", cell: (i: any) => fmtDate(i.issue_date), sort: (i: any) => i.issue_date },
              { key: "due", header: "Due", cell: (i: any) => fmtDate(i.due_date), sort: (i: any) => i.due_date },
              { key: "t", header: "Total", cell: (i: any) => pmoney(i, i.total_minor), align: "right", hide: !moneyOn },
              { key: "pd", header: "Paid", cell: (i: any) => pmoney(i, i.paid_minor), align: "right", hide: !moneyOn },
              { key: "s", header: "Status", cell: (i: any) => <Pill status={i.status} /> },
            ]} />
        )}
      </div>
      <RecordActivityPanel base={`/clients/${c.id}`} created={c.created_at} kinds={[["comment", "Comments"], ["event", "Work & billing"], ["change", "Changes"]]} />
      <ClientForm client={edit ? c : null} onClose={() => setEdit(false)} />
    </div>
  );
}
