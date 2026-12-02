import { projectMoney, typeLabel } from "./Projects";
import { ActivityLog } from "../components/ActivityLog";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Globe, Mail, Pencil, Phone, Plus, Upload } from "lucide-react";
import { TAX_ID, countryName, formatMinutes, taxIdInfo, taxIdWarning, validateClient } from "@eszy/shared";
import { get, post, put } from "../lib/api";
import { useSession } from "../lib/session";
import { useAction, useClients } from "../lib/hooks";
import { BarChart, RankList } from "../components/Charts";
import {
  focusFirstError, Button, Card, Checkbox, DataTable, DetailList, Empty, ErrorNote, Field, Input, LinkButton, Modal, PageHeader, Pill, Select, Spinner, Stat, StatGrid,
  Tabs, Textarea, fmtDate, fmtDateTime, hrs, useToast, type Column, RichText } from "../components/ui";
import { ImportModal } from "./People";
import { CountrySelect, DueDaysPicker } from "../components/Masters";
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
    { key: "ar", header: "Average rate", cell: (c) => fmtAmounts(c.avg_rates, "—", "/h"), sort: (c) => amountsSort(c.avg_rates), align: "right", hide: !moneyOn },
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
    taxId: client?.tax_id ?? "", taxNotRegistered: !!client?.tax_not_registered, dueDays: client?.due_days ?? 7, address: client?.address ?? "",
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
      const body = { ...v, name: v.name.trim(), taxId: v.taxNotRegistered ? "" : v.taxId.trim().toUpperCase(), dueDays: Number(v.dueDays) };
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
  const [comment, setComment] = useState("");
  const act = useAction();
  const q = useQuery({ queryKey: ["client", id], queryFn: () => get(`/clients/${id}`) });
  if (q.isLoading) return <Spinner page />;
  if (!q.data) return <Empty icon={<Building2 />} title="Client not found" />;
  const c = q.data;
  const moneyOn = can("money.view");
  return (
    <>
      <PageHeader back={{ to: "/clients", label: "Clients" }} title={c.name}
        meta={<><span>{countryName(c.country)}</span>{c.legal_name && <span className="font-semibold text-[var(--text)]">{c.legal_name}</span>}{c.status !== "active" && <Pill status="inactive" />}{c.lead_id ? <span>From lead {c.lead_title}</span> : <span>Created directly, no lead</span>}</>}
        actions={<>
          {c.email && <a href={`mailto:${c.email}`}><Button variant="secondary" size="sm"><Mail />Email</Button></a>}
          {c.phone && <a href={`tel:${c.phone}`}><Button variant="secondary" size="sm"><Phone />Call</Button></a>}
          {c.website && <a href={c.website} target="_blank" rel="noreferrer"><Button variant="secondary" size="sm"><Globe />Website</Button></a>}
          {can("projects.manage") && <LinkButton size="sm" to={`/projects/new?clientId=${c.id}`}><Plus />New project</LinkButton>}
          {can("clients.manage") && <Button size="sm" variant="secondary" onClick={() => setEdit(true)}><Pencil />Edit client</Button>}
        </>} />
      <StatGrid cols={moneyOn ? 6 : 3}>
        <Stat label="Active projects" value={c.projects.filter((p: any) => p.status === "active").length} sub={`${c.projects.length} in total`} />
        <Stat label="Hours worked" value={hrs(c.totals.logged_minutes)} />
        <Stat label="People on their work" value={c.people.length} />
        {moneyOn && <Stat label="Invoiced" value={fmtAmounts(c.totals.invoiced, money(0))} />}
        {moneyOn && <Stat label="Outstanding" value={fmtAmounts(c.totals.outstanding, "Nothing owed")} tone={c.totals.outstanding?.length ? "late" : "paid"} sub={`${fmtAmounts(c.totals.paid, money(0))} received`} />}
        {moneyOn && <Stat label="Average rate" info="Invoiced before tax (minus refunds and cancellations) across their projects ÷ approved hours."
          value={fmtAmounts(c.totals.avg_rates, "—", "/h")} sub={c.totals.approved_minutes ? `${hrs(c.totals.approved_minutes)} approved` : "No approved hours yet"} />}
      </StatGrid>
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
        { id: "overview", label: "Overview" }, { id: "projects", label: "Projects", count: c.projects.length },
        { id: "invoices", label: "Invoices", count: c.invoices.length, hide: !can("invoices.view") }, { id: "notes", label: "Notes", count: c.comments.length },
        { id: "activity", label: "Activity" },
      ]} />
      {tab === "activity" && <ActivityLog entity="client" id={c.id} />}
      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card title="Client details" className="lg:col-span-2">
            <DetailList items={[
              ["Main contact", c.contact_name], ["Contact email", c.email], ["Phone", c.phone], ["Legal name", c.legal_name],
              ["Country", `${countryName(c.country)}${c.state ? `, ${c.state}` : ""}`], [taxIdInfo(c.country).label, c.tax_not_registered ? "Not registered for tax" : c.tax_id ? <>{c.tax_id}{taxIdWarning(c.country, c.tax_id) && <span title={taxIdWarning(c.country, c.tax_id)!} className="ml-1.5 rounded bg-[#fff2d6] px-1.5 text-[12px] font-semibold text-[#8a5300]">check format</span>}</> : null],
              ["Address", c.address], ["Default due days", c.due_days != null ? String(c.due_days) : null],
              ["From lead", c.lead_id ? <Link to={`/leads/${c.lead_id}`} className="font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]">{c.lead_title ?? "Open lead"}</Link> : "Created directly"],
              ["Added", `${fmtDate(c.created_at)}${c.created_by_name ? ` by ${c.created_by_name}` : ""}`],
            ]} />
            {c.notes && <RichText className="mt-5 rounded-lg bg-[var(--bg)] p-3 text-[13.5px]" text={c.notes} />}
          </Card>
          <Card title="Who works for them" sub="All-time hours">
            <RankList format={hrs} rows={c.people.map((p: any) => ({ key: p.id, label: <Link to={`/people/${p.id}`} className="hover:underline">{p.name}</Link>, value: p.minutes, sub: `last ${fmtDate(p.last_on, { day: "numeric", month: "short" })}` }))} empty="Nobody has logged hours yet." />
          </Card>
          <Card title="Hours by month" className="lg:col-span-3">
            <BarChart title="" data={c.months} x={(m) => new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "2-digit" })} series={[{ key: "minutes", label: "Hours", color: "var(--series-1)" }]} format={(v) => formatMinutes(v)} height={190} />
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
            { key: "ar", header: "Average rate", cell: (p: any) => (p.avg_rate_minor != null ? `${pmoney(p, p.avg_rate_minor)}/h` : "—"), sort: (p: any) => Number(p.avg_rate_minor ?? -1), align: "right", hide: !moneyOn },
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
      {tab === "notes" && (
        <Card title="Notes about this client">
          <div className="mb-4 flex gap-2"><Textarea className="min-h-16" placeholder="Write a note for the team" value={comment} onChange={(e) => setComment(e.target.value)} /><Button disabled={!comment.trim()} busy={!!act.busy} onClick={async () => { if (await act.run(() => post(`/clients/${c.id}/comments`, { body: comment }), "Note added")) { setComment(""); q.refetch(); } }}>Add</Button></div>
          <ErrorNote error={act.err} />
          <ul className="grid gap-3">
            {c.comments.map((m: any) => <li key={m.id} className="rounded-lg border border-[var(--line)] p-3"><div className="text-[12.5px] text-[var(--muted)]"><b className="text-[var(--text)]">{m.author}</b> · {fmtDateTime(m.created_at)}</div><RichText className="mt-1 text-[13.5px]" text={m.body} /></li>)}
            {!c.comments.length && <li className="py-6 text-center text-[13px] text-[var(--muted)]">No notes yet.</li>}
          </ul>
        </Card>
      )}
      <ClientForm client={edit ? c : null} onClose={() => setEdit(false)} />
    </>
  );
}
