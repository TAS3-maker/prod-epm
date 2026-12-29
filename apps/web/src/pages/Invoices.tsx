import { ActivityLog } from "../components/ActivityLog";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Hourglass, Plus, Receipt, Trash2, Wallet } from "lucide-react";
import { formatMinutes, formatMoney } from "@eszy/shared";
import { fmtAmounts, sumAmounts } from "../lib/money";
import { del, get, openFile, post, put, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { RichText } from "../components/RichEditor";
import { Button, Card, Checkbox, Combobox, DataTable, ErrorNote, Field, HoursInput, Input, Modal, MoneyInput, PageHeader, Pill, Segmented, Select, Spinner, Stat, StatGrid, Table, Tabs, Textarea, fmtDate, useToast } from "../components/ui";

const TABS = [
  { id: "all", label: "All" },
  { id: "unpaid", label: "Unpaid", group: "Open" }, { id: "partially_paid", label: "Partially paid", group: "Open" }, { id: "due_soon", label: "Due soon", group: "Open" }, { id: "overdue", label: "Overdue", group: "Open" },
  { id: "paid", label: "Paid", group: "Closed" }, { id: "refunded", label: "Refunded", group: "Closed" }, { id: "cancelled", label: "Cancelled", group: "Closed" },
];

/** Payments recorded before methods became a company list used short codes. */
const OLD_METHODS: Record<string, string> = { bank_transfer: "Bank transfer", upi: "UPI", card: "Card", paypal: "PayPal", upwork: "Upwork", cash: "Cash", other: "Other", received_before_invoice: "Received before the invoice" };
const methodLabel = (m: string) => OLD_METHODS[m] ?? m;

const KIND_LABEL: Record<string, string> = { postpaid: "Postpaid", prepaid: "Prepaid", fixed: "Fixed price", manual: "Manual", extra: "Extra hours", retainer: "Retainer", milestone: "Milestone" };
/** An invoice amount in the invoice's own currency. */
const im = (i: any, m: number | null | undefined) => (m == null ? "—" : formatMoney(Number(m), i.currency));
const STATUS_NAME = (s: string) => TABS.find((t) => t.id === s)?.label ?? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export function Invoices() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "all";
  const q = useQuery({ queryKey: ["invoices", tab, params.get("clientId")], queryFn: () => get(`/invoices${qs({ tab, clientId: params.get("clientId") })}`) });
  const moneyOn = can("money.view");
  return (
    <>
      <PageHeader title="Invoices" actions={can("invoices.manage") ? <Link to="/invoices/new"><Button>New invoice</Button></Link> : undefined} />
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} tabs={TABS.map((t) => ({ ...t, count: q.data?.counts?.[t.id] ?? 0 }))} />
      <DataTable rows={q.data?.invoices} loading={q.isLoading} rowKey={(i: any) => i.id} rowHref={(i: any) => `/invoices/${i.id}`} searchPlaceholder="Search number, project or client" exportName={`invoices-${tab}`} tableId="invoices"
        empty="No invoices in this tab." initialSort={{ key: "d", dir: "desc" }} dateFilter="d"
        columns={[
          { key: "n", header: "Number", cell: (i: any) => <>{i.number}<div className="text-[12px] font-normal text-[var(--muted)]">{KIND_LABEL[i.kind] ?? i.kind}</div></>, sort: (i: any) => i.number, text: (i: any) => i.number, filter: false },
          { key: "c", header: "Client", cell: (i: any) => i.client_name, sort: (i: any) => i.client_name ?? "", text: (i: any) => i.client_name ?? "" },
          { key: "p", header: "Project", cell: (i: any) => i.project_name ?? "—", sort: (i: any) => i.project_name ?? "", text: (i: any) => i.project_name ?? "" },
          { key: "k", header: "Type", cell: (i: any) => KIND_LABEL[i.kind] ?? i.kind, filter: (i: any) => KIND_LABEL[i.kind] ?? i.kind, optional: true },
          { key: "d", header: "Date", cell: (i: any) => fmtDate(i.issue_date), sort: (i: any) => i.issue_date },
          { key: "due", header: "Due", cell: (i: any) => fmtDate(i.due_date), sort: (i: any) => i.due_date ?? "" },
          ...(moneyOn ? [
            { key: "t", header: "Total", cell: (i: any) => im(i, i.total_minor), text: (i: any) => im(i, i.total_minor), sort: (i: any) => i.total_minor, align: "right" as const },
            { key: "pd", header: "Paid", cell: (i: any) => im(i, i.paid_minor), text: (i: any) => im(i, i.paid_minor), sort: (i: any) => i.paid_minor, align: "right" as const },
          ] : []),
          { key: "s", header: "Status", cell: (i: any) => <Pill status={i.display_status} />, sort: (i: any) => i.display_status, filter: (i: any) => STATUS_NAME(i.display_status) },
        ]} />
    </>
  );
}

export function PendingPayments() {
  const { money } = useSession();
  const q = useQuery({ queryKey: ["invoices", "pending"], queryFn: () => get<any[]>("/invoices/pending") });
  const [pay, setPay] = useState<any>(null);
  const [status, setStatus] = useState("");
  const [client, setClient] = useState("");
  const [project, setProject] = useState("");
  const [due, setDue] = useState("");
  const all = q.data ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const rows = all.filter((i) => (!status || i.display_status === status) && (!client || i.client_name === client) && (!project || i.project_name === project)
    && (!due || (due === "past" ? i.due_date < today : due === "week" ? i.due_date >= today && i.due_date <= in7 : due === "month" ? i.due_date >= today && i.due_date <= in30 : i.due_date > in30)));
  const per = (list: any[]) => sumAmounts(list.map((i) => [{ c: i.currency, m: Number(i.outstanding_minor) }]));
  const total = per(rows), overdue = per(rows.filter((i) => i.display_status === "overdue")), soon = per(rows.filter((i) => i.display_status === "due_soon"));
  const uniq = (k: string) => [...new Set(all.map((i) => i[k]).filter(Boolean))].sort() as string[];
  const statuses = [...new Set(all.map((i) => i.display_status))] as string[];
  const late = (d: string) => Math.round((Date.parse(today) - Date.parse(d)) / 864e5);
  return (
    <>
      <PageHeader title="Pending payments" sub="Every invoice with money still to come in, oldest due date first." />
      <StatGrid cols={4}>
        <Stat label="Outstanding" value={fmtAmounts(total, money(0))} tone="amber" icon={<Wallet />} />
        <Stat label="Overdue" value={fmtAmounts(overdue, money(0))} tone={overdue.length ? "late" : undefined} icon={<AlertTriangle />} />
        <Stat label="Due soon" value={fmtAmounts(soon, money(0))} icon={<Hourglass />} />
        <Stat label="Invoices" value={rows.length} sub={rows.length !== all.length ? `of ${all.length}` : undefined} icon={<Receipt />} />
      </StatGrid>
      <DataTable rows={rows} loading={q.isLoading} rowKey={(i: any) => i.id} exportName="pending-payments" searchPlaceholder="Search invoice, client or project" empty="Nothing outstanding. Everything is paid."
        initialSort={{ key: "due", dir: "asc" }}
        filters={<>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Status"><option value="">Any status</option>{statuses.map((x) => <option key={x} value={x}>{x.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())}</option>)}</Select>
          <Select value={due} onChange={(e) => setDue(e.target.value)} className="w-44" aria-label="Due"><option value="">Any due date</option><option value="past">Past due</option><option value="week">Due in 7 days</option><option value="month">Due in 30 days</option><option value="later">Due later</option></Select>
          <div className="w-52"><Combobox value={client || null} onChange={(v) => { setClient(v ?? ""); setProject(""); }} options={uniq("client_name").map((x) => ({ value: x, label: x }))} placeholder="All clients" searchPlaceholder="Search clients" aria-label="Client" /></div>
          <div className="w-56"><Combobox value={project || null} onChange={(v) => setProject(v ?? "")} options={[...new Set(all.filter((i: any) => !client || i.client_name === client).map((i: any) => i.project_name).filter(Boolean))].sort().map((x: any) => ({ value: x, label: x }))} placeholder="All projects" searchPlaceholder="Search projects" aria-label="Project" /></div>
        </>}
        columns={[
          { key: "n", header: "Invoice", cell: (i: any) => <div><Link to={`/invoices/${i.id}`} className="font-semibold hover:underline">{i.number}</Link><div className="text-[12px] text-[var(--muted)]">{i.project_name}</div></div>, sort: (i: any) => i.number, text: (i: any) => `${i.number} ${i.project_name}` },
          { key: "c", header: "Client", cell: (i: any) => i.client_name, sort: (i: any) => i.client_name, text: (i: any) => i.client_name },
          { key: "due", header: "Due", cell: (i: any) => <div><div>{fmtDate(i.due_date)}</div>{i.due_date < today && <div className="text-[12px] font-semibold text-[#b4441f]">{late(i.due_date)} {late(i.due_date) === 1 ? "day" : "days"} late</div>}</div>, sort: (i: any) => i.due_date, text: (i: any) => i.due_date },
          { key: "o", header: "Outstanding", cell: (i: any) => <b>{im(i, i.outstanding_minor)}</b>, align: "right", sort: (i: any) => i.outstanding_minor, text: (i: any) => String(i.outstanding_minor / 100) },
          { key: "s", header: "Status", cell: (i: any) => <Pill status={i.display_status} />, sort: (i: any) => i.display_status, text: (i: any) => i.display_status },
          { key: "x", header: "", cell: (i: any) => <Button size="sm" onClick={() => setPay(i)}>Record payment</Button> },
        ]} />
      {pay && <PaymentModal invoice={pay} onClose={() => setPay(null)} />}
    </>
  );
}

function PaymentModal({ invoice, onClose }: { invoice: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useSession();
  const outstanding = invoice.total_minor - invoice.paid_minor;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());
  const [f, setF] = useState({ amountMinor: outstanding as number | null, receivedOn: today, method: "Bank transfer", reference: "" });
  const methods = useQuery({ queryKey: ["list", "payment-methods"], queryFn: () => get<any[]>("/lists/payment-methods") });
  const methodOpts = (methods.data ?? []).filter((m) => m.active || m.name === f.method).map((m) => ({ value: m.name, label: m.name }));
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Record payment on ${invoice.number}`}>
      <p className="mb-4 text-sm text-[var(--muted)]">{im(invoice, outstanding)} is outstanding. Enter what the client paid. Less than the full amount makes the invoice Partially paid.</p>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount received"><MoneyInput currency={invoice.currency} value={f.amountMinor} onChange={(m) => setF({ ...f, amountMinor: m })} /></Field>
          <Field label="Received on"><Input type="date" value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></Field>
          <Field label="Method"><Combobox value={f.method || null} onChange={(v) => setF({ ...f, method: v ?? "" })} options={methodOpts} placeholder="Pick a method" searchPlaceholder="Search or add a method" aria-label="Payment method"
            onCreate={async (name) => { const r = await post<any>("/lists/payment-methods", { name }); qc.invalidateQueries({ queryKey: ["list", "payment-methods"] }); return r.name; }} createLabel={(q) => <>Add “{q}” as a payment method</>} /></Field>
          <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        </div>
        <ErrorNote error={err} />
        <Button busy={busy} disabled={!f.amountMinor} onClick={async () => {
          setBusy(true); setErr(null);
          try { const r = await post(`/invoices/${invoice.id}/payments`, f); toast(`Payment recorded. ${invoice.number} is now ${r.status.replace("_", " ")}.`); qc.invalidateQueries(); onClose(); }
          catch (e) { setErr(e); } finally { setBusy(false); }
        }}>Save payment</Button>
      </div>
    </Modal>
  );
}

export function InvoiceDetail() {
  const { id } = useParams();
  const { can, me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["invoice", id], queryFn: () => get(`/invoices/${id}`) });
  const [modal, setModal] = useState<null | "pay" | "refund" | "cancel" | "due">(null);
  const [err, setErr] = useState<unknown>(null);
  const [reason, setReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const nav = useNavigate();
  const [due, setDue] = useState("");
  if (q.isLoading || !q.data) return <Spinner page />;
  const i = q.data;
  const money = (m: number | null | undefined) => im(i, m);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());
  const open = ["unpaid", "partially_paid"].includes(i.status);
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); qc.invalidateQueries(); setModal(null); } catch (e) { setErr(e); } };

  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3">{i.number} <Pill status={i.display_status} /></span>} sub={<><Link to={`/projects/${i.project.id}`} className="underline">{i.project.name}</Link> · {i.client.name} · {i.kind}</>}
        actions={<>
          <Button variant="outline" onClick={() => openFile(`/invoices/${i.id}/pdf`)}>PDF</Button>
          {can("invoices.manage") && i.status !== "cancelled" && <Button variant="outline" onClick={() => run(() => post(`/invoices/${i.id}/send`), `Sent to ${i.client.email}`)} disabled={!i.client.email}>Email to client</Button>}
          {can("payments.record") && open && <Button onClick={() => setModal("pay")}>Record payment</Button>}
        </>} />
      <ErrorNote error={err} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-5">
          <Card title="Lines">
            <Table head={["Description", "Hours", "Amount"]}>
              {i.lines.map((l: any) => <tr key={l.id}><td>{l.description}</td><td className="tabnum">{l.minutes ? formatMinutes(l.minutes) : ""}</td><td className="tabnum text-right">{money(l.amount_minor)}</td></tr>)}
            </Table>
            <dl className="ml-auto mt-4 grid max-w-xs gap-1.5 tabnum">
              {Number(i.discount_minor) > 0 && <>
                <div className="flex justify-between"><dt>Lines</dt><dd>{money(i.lines.reduce((a: number, l: any) => a + Number(l.amount_minor), 0))}</dd></div>
                <div className="flex justify-between text-[var(--muted)]"><dt>Discount{i.discount_label ? ` (${i.discount_label})` : ""}</dt><dd>−{money(i.discount_minor)}</dd></div>
              </>}
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(i.subtotal_minor)}</dd></div>
              {i.tax_mode === "none" && <div className="flex justify-between text-[var(--muted)]"><dt>No tax on this invoice</dt><dd>—</dd></div>}
              {i.taxes.map((t: any) => <div key={t.id} className="flex justify-between"><dt>{t.name} {t.rate_bp / 100}%</dt><dd>{money(t.amount_minor)}</dd></div>)}
              <div className="flex justify-between border-t border-[var(--line)] pt-1.5 text-lg font-bold"><dt>Total</dt><dd>{money(i.total_minor)}</dd></div>
              <div className="flex justify-between text-[#23845f]"><dt>Paid</dt><dd>{money(i.paid_minor)}</dd></div>
              {open && <div className="flex justify-between font-semibold"><dt>Balance</dt><dd>{money(i.total_minor - i.paid_minor)}</dd></div>}
            </dl>
          </Card>
          <Card title="Payments">
            <Table head={["Date", "Amount", "Method", "Reference", "Recorded by", ""]} empty="No payments yet.">
              {i.payments.map((p: any) => (
                <tr key={p.id}><td>{p.received_on}</td><td className="tabnum">{money(p.amount_minor)}</td><td>{methodLabel(p.method)}</td><td>{p.reference || "—"}</td><td>{p.recorded_by_name ?? "—"}</td>
                  <td className="text-right">{can("payments.record") && open && <Button size="sm" variant="ghost" onClick={() => run(() => del(`/payments/${p.id}`), "Payment removed")}><Trash2 className="size-4" /></Button>}</td></tr>
              ))}
            </Table>
            {i.refund && <p className="mt-3 rounded-lg bg-[#f0e6f7] p-3 text-sm text-[#4a1f5e]">Refunded {money(i.refund.amount_minor)} on {i.refund.refunded_on}. {i.refund.reason}</p>}
          </Card>
          {i.hours.length > 0 && (
            <Card title="Hours on this invoice">
              <Table head={["Person", "Hours"]}>{i.hours.map((h: any, n: number) => <tr key={n}><td>{h.user_name}</td><td className="tabnum">{formatMinutes(h.minutes)}</td></tr>)}</Table>
            </Card>
          )}
        </div>
        <div className="grid content-start gap-5">
          <Card title="Dates">
            <dl className="grid gap-2 text-[13.5px]">
              <div className="flex justify-between"><dt className="text-[var(--muted)]">Invoice date</dt><dd>{i.issue_date}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--muted)]">Due date</dt><dd className={i.due_date < today && open ? "font-bold text-[#b4441f]" : ""}>{i.due_date}</dd></div>
              {i.period_start && <div className="flex justify-between"><dt className="text-[var(--muted)]">Period</dt><dd>{i.period_start} to {i.period_end}</dd></div>}
            </dl>
            {can("invoices.manage") && open && <Button size="sm" variant="ghost" className="mt-2" onClick={() => { setDue(i.due_date); setModal("due"); }}>Change due date</Button>}
          </Card>
          <Card title="Bill to">
            <p className="font-semibold">{i.client.company || i.client.name}</p>
            <p className="whitespace-pre-wrap text-sm text-[var(--muted)]">{[i.client.company ? i.client.name : "", i.client.email, i.client.address, i.client.tax_id && `Tax ID ${i.client.tax_id}`].filter(Boolean).join("\n")}</p>
          </Card>
          {(i.status === "cancelled" || i.corrects_invoice_id || i.correctedBy) && (
            <Card title="Corrections">
              {i.status === "cancelled" && <p className="mb-2 text-sm"><b>Cancelled:</b> {i.cancel_reason || "no reason given"}</p>}
              {i.corrects_invoice_id && <p className="mb-2 text-sm">Corrects <Link className="font-semibold underline" to={`/invoices/${i.corrects_invoice_id}`}>{i.corrects_number ?? "the cancelled invoice"}</Link></p>}
              {i.correctedBy && <p className="mb-2 text-sm">Corrected by <Link className="font-semibold underline" to={`/invoices/${i.correctedBy.id}`}>{i.correctedBy.number}</Link></p>}
              {i.status === "cancelled" && !i.correctedBy && can("invoices.manage") && <CorrectButton invoice={i} onDone={(id) => nav(`/invoices/${id}`)} />}
            </Card>
          )}
          {(can("refunds.manage") || can("invoices.manage")) && !["refunded", "cancelled"].includes(i.status) && (
            <Card title="Refund or cancel">
              <p className="mb-3 text-sm text-[var(--muted)]">A refund always covers this whole invoice and marks its hours Refunded. Cancelling keeps the number and frees its hours to be invoiced again; only possible before any payment.</p>
              <div className="flex flex-wrap gap-2">
                {can("refunds.manage") && i.paid_minor > 0 && <Button variant="danger" size="sm" onClick={() => setModal("refund")}>Refund invoice</Button>}
                {can("invoices.manage") && i.paid_minor === 0 && <Button variant="outline" size="sm" onClick={() => setModal("cancel")}>Cancel invoice</Button>}
              </div>
            </Card>
          )}
        </div>
      </div>
      {modal === "pay" && <PaymentModal invoice={i} onClose={() => setModal(null)} />}
      <Modal open={modal === "refund"} onClose={() => setModal(null)} title={`Refund ${i.number}`}>
        <p className="mb-3">This refunds the {money(i.paid_minor)} received, and the invoice's hours show as Refunded in reports.</p>
        <Field label="Reason"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Button variant="danger" className="mt-4" onClick={() => run(() => post(`/invoices/${i.id}/refund`, { refundedOn: today, reason }), "Invoice refunded")}>Refund {money(i.paid_minor)}</Button>
      </Modal>
      <Modal open={modal === "cancel"} onClose={() => setModal(null)} title={`Cancel ${i.number}`}>
        <p className="mb-4">The invoice keeps its number and shows as Cancelled. Its billing lines and hours go back to be invoiced again, and you can issue a corrected invoice next.</p>
        <Field label="Why is it cancelled?"><Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Wrong hourly rate" /></Field>
        <Button variant="danger" className="mt-4" disabled={cancelReason.trim().length < 3} onClick={() => run(() => post(`/invoices/${i.id}/cancel`, { reason: cancelReason }), "Invoice cancelled")}>Cancel invoice</Button>
      </Modal>
      <Modal open={modal === "due"} onClose={() => setModal(null)} title="Change due date">
        <Field label="Due date"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Button className="mt-4" onClick={() => run(() => put(`/invoices/${i.id}`, { dueDate: due }), "Due date changed")}>Save</Button>
      </Modal>
      <Card className="mt-5" title="Activity" sub="Everything done to this invoice: created, sent, paid, changed or cancelled."><ActivityLog entity="invoice" id={i.id} compact /></Card>
    </>
  );
}

export function NewInvoice() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { me, money } = useSession();
  const projects = useQuery({ queryKey: ["projects", "all"], queryFn: () => get<any[]>("/projects") });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());
  const [f, setF] = useState({ projectId: params.get("projectId") ?? "", issueDate: today, dueDays: "" as string, notes: "", initialPaymentMinor: null as number | null });
  const [lines, setLines] = useState([{ description: "", minutes: null as number | null, amountMinor: null as number | null }]);
  const [err, setErr] = useState<unknown>(null);
  const [pickedClient, setClientId] = useState("");
  const all = projects.data ?? [];
  // A project passed in the link picks its client too.
  const clientId = pickedClient || (all.find((p) => p.id === f.projectId)?.client_id ?? "");
  const clientOpts = useMemo(() => {
    const m = new Map<string, { value: string; label: string; n: number }>();
    for (const p of all) if (p.client_id) { const c = m.get(p.client_id) ?? { value: p.client_id, label: p.client_name ?? "Client", n: 0 }; c.n += 1; m.set(p.client_id, c); }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label)).map((c) => ({ value: c.value, label: c.label, sub: `${c.n} ${c.n === 1 ? "project" : "projects"}` }));
  }, [projects.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const projectOpts = useMemo(() => all.filter((p) => p.client_id === clientId).sort((a, b) => (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || a.name.localeCompare(b.name))
    .map((p) => ({ value: p.id, label: p.name, sub: p.status && p.status !== "active" ? p.status.replace(/_/g, " ") : undefined })), [projects.data, clientId]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = lines.reduce((a, l) => a + (l.amountMinor ?? 0), 0);
  // Discount, tax and signature for this invoice only.
  const inv = me!.settings.invoices;
  const [disc, setDisc] = useState({ kind: "percent" as "percent" | "amount", percent: "", amountMinor: null as number | null, label: "" });
  const [taxMode, setTaxMode] = useState<"company" | "none" | "custom">("company");
  const firstRate = me!.settings.tax?.rates?.find((r) => r.rateBp > 0);
  const [taxes, setTaxes] = useState([{ name: firstRate?.name || "Tax", rate: firstRate ? String(firstRate.rateBp / 100) : "" }]);
  const [signature, setSignature] = useState<boolean>(!!inv.showSignature);
  // Discount and tax-change are optional: hidden until asked for.
  const [showDisc, setShowDisc] = useState(false);
  const [showTax, setShowTax] = useState(false);
  const discountMinor = !showDisc ? 0 : Math.min(total, disc.kind === "percent" ? Math.round((total * Math.min(Number(disc.percent) || 0, 100)) / 100) : disc.amountMinor ?? 0);
  const taxable = total - discountMinor;
  const customTax = taxes.map((t) => ({ name: t.name.trim(), rateBp: Math.round((Number(t.rate) || 0) * 100) })).filter((t) => t.name && t.rateBp > 0);
  const taxAmount = taxMode === "custom" ? customTax.reduce((a, t) => a + Math.round((taxable * t.rateBp) / 10000), 0) : 0;
  const grandTotal = taxable + taxAmount;
  return (
    <>
      <PageHeader title="New invoice" sub="For one-off charges. Project invoices are created on their own from the billing set-up." />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
      <Card className="min-w-0">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Client"><Combobox value={clientId || null} onChange={(v) => { setClientId(v ?? ""); if (!v || (projects.data ?? []).find((p) => p.id === f.projectId)?.client_id !== v) setF({ ...f, projectId: "" }); }} options={clientOpts} placeholder="Pick a client…" searchPlaceholder="Search clients" aria-label="Client" /></Field>
          <Field label="Project" className="sm:col-span-2" hint={!clientId ? "Pick the client first" : !projectOpts.length ? "This client has no projects" : undefined}><Combobox value={f.projectId || null} onChange={(v) => setF({ ...f, projectId: v ?? "" })} options={projectOpts} disabled={!clientId} placeholder={clientId ? "Pick a project…" : "Pick a client first"} searchPlaceholder="Search projects" aria-label="Project" /></Field>
          <Field label="Invoice date"><Input type="date" value={f.issueDate} onChange={(e) => setF({ ...f, issueDate: e.target.value })} /></Field>
          <Field label="Due days" hint="Blank = project or company default"><Input type="number" min={0} max={365} value={f.dueDays} onChange={(e) => setF({ ...f, dueDays: e.target.value === "" ? "" : String(Math.max(0, Math.min(365, Math.floor(Number(e.target.value) || 0)))) })} /></Field>
          <Field label="Already received" hint={grandTotal > 0 ? `Up to ${im({ currency: me!.settings.locale.currency }, grandTotal)}` : undefined}><MoneyInput currency={me!.settings.locale.currency} value={f.initialPaymentMinor} onChange={(m) => setF({ ...f, initialPaymentMinor: m == null ? null : Math.max(0, Math.min(m, grandTotal)) })} /></Field>
        </div>
        <div className="mt-5 grid gap-2">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_110px_170px_auto]">
              <Input placeholder="Description" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <HoursInput placeholder="Hours" value={l.minutes} onChange={(m) => setLines(lines.map((x, j) => (j === i ? { ...x, minutes: m } : x)))} />
              <MoneyInput currency={me!.settings.locale.currency} placeholder="Amount" value={l.amountMinor} onChange={(m) => setLines(lines.map((x, j) => (j === i ? { ...x, amountMinor: m } : x)))} />
              <Button variant="ghost" size="sm" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setLines([...lines, { description: "", minutes: null, amountMinor: null }])}><Plus className="size-4" /> Add line</Button>
        </div>
        {/* Optional extras: only shown when asked for. */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
          <Button size="sm" variant={showDisc ? "primary" : "secondary"} onClick={() => setShowDisc((x) => !x)}>{showDisc ? <Trash2 className="size-3.5" /> : <Plus className="size-3.5" />}{showDisc ? "Remove discount" : "Add discount"}</Button>
          <Button size="sm" variant={showTax ? "primary" : "secondary"} onClick={() => { if (showTax) setTaxMode("company"); setShowTax((x) => !x); }}>{showTax ? <Trash2 className="size-3.5" /> : <Plus className="size-3.5" />}{showTax ? "Use tax settings" : "Change tax"}</Button>
          {!showTax && <span className="self-center text-[12.5px] text-[var(--muted)]">Tax comes from tax settings (by the client's country and state).</span>}
        </div>
        {(showDisc || showTax) && <div className="mt-4 grid gap-5 sm:grid-cols-2">
          {showDisc && <div>
            <div className="mb-2 flex items-center justify-between gap-3"><span className="text-[13px] font-semibold">Discount</span>
              <Segmented<"percent" | "amount"> value={disc.kind} onChange={(k) => setDisc({ ...disc, kind: k })} options={[{ id: "percent", label: "%" }, { id: "amount", label: "Amount" }]} /></div>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2">
              {disc.kind === "percent"
                ? <Input type="number" min={0} max={100} step="0.01" placeholder="0" value={disc.percent} onChange={(e) => setDisc({ ...disc, percent: e.target.value === "" ? "" : String(Math.max(0, Math.min(100, Number(e.target.value) || 0))) })} aria-label="Discount percent" />
                : <MoneyInput currency={me!.settings.locale.currency} placeholder="0" value={disc.amountMinor} onChange={(m) => setDisc({ ...disc, amountMinor: m })} />}
              <Input placeholder="Label, e.g. Loyalty" value={disc.label} onChange={(e) => setDisc({ ...disc, label: e.target.value })} aria-label="Discount label" />
            </div>
            <p className="mt-1.5 text-[12.5px] text-[var(--muted)]">Taken off the lines before tax.</p>
          </div>}
          {showTax && <div>
            <Field label="Tax on this invoice">
              <Select value={taxMode} onChange={(e) => setTaxMode(e.target.value as any)}>
                <option value="company">From tax settings (by client's country and state)</option>
                <option value="none">No tax</option>
                <option value="custom">Custom rates</option>
              </Select>
            </Field>
            {taxMode === "custom" && (
              <div className="mt-2 grid gap-2">
                {taxes.map((t, i) => (
                  <div key={i} className="grid grid-cols-[minmax(0,1fr)_96px_auto] gap-2">
                    <Input placeholder="Name, e.g. VAT" value={t.name} onChange={(e) => setTaxes(taxes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Tax name" />
                    <div className="relative"><Input type="number" min={0} max={100} step="0.01" value={t.rate} onChange={(e) => setTaxes(taxes.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} aria-label="Tax rate" className="pr-7" /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-[var(--muted)]">%</span></div>
                    <Button variant="ghost" size="sm" aria-label="Remove tax" disabled={taxes.length === 1} onClick={() => setTaxes(taxes.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                  </div>
                ))}
                {taxes.length < 4 && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setTaxes([...taxes, { name: "", rate: "" }])}><Plus className="size-4" /> Add tax</Button>}
              </div>
            )}
          </div>}
        </div>}
        <div className="mt-4"><Checkbox label={inv.hasSignatureImage ? "Add the signature (from Invoice design)" : "Add a signature line"} checked={signature} onChange={setSignature} /></div>
        <Field label="Notes" hint="Printed on the invoice with its formatting: bold, lists, links." className="mt-4"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <dl className="ml-auto mt-5 grid max-w-sm gap-1.5 rounded-xl border border-[var(--line)] p-4 text-[13px] tabnum">
          <div className="flex justify-between"><dt className="text-[var(--muted)]">Lines</dt><dd>{money(total)}</dd></div>
          {discountMinor > 0 && <div className="flex justify-between"><dt className="text-[var(--muted)]">Discount{disc.label ? ` (${disc.label})` : ""}</dt><dd>−{money(discountMinor)}</dd></div>}
          <div className="flex justify-between"><dt className="text-[var(--muted)]">Subtotal</dt><dd>{money(taxable)}</dd></div>
          {taxMode === "custom" && customTax.map((t) => <div key={t.name} className="flex justify-between"><dt className="text-[var(--muted)]">{t.name} {t.rateBp / 100}%</dt><dd>{money(Math.round((taxable * t.rateBp) / 10000))}</dd></div>)}
          {taxMode === "company" && <div className="flex justify-between"><dt className="text-[var(--muted)]">Tax</dt><dd className="text-[var(--muted)]">from tax settings</dd></div>}
          {taxMode === "none" && <div className="flex justify-between"><dt className="text-[var(--muted)]">Tax</dt><dd>none</dd></div>}
          <div className="flex justify-between border-t border-[var(--line)] pt-1.5 text-[13.5px] font-bold"><dt>Total</dt><dd>{taxMode === "company" ? `${money(taxable)} + tax` : money(taxable + taxAmount)}</dd></div>
        </dl>
        <ErrorNote error={err} />
        <Button className="mt-4" disabled={!f.projectId || !total || taxable <= 0 || (taxMode === "custom" && !customTax.length)} onClick={async () => {
          try {
            const r = await post("/invoices", { projectId: f.projectId, issueDate: f.issueDate, dueDays: f.dueDays === "" ? undefined : Math.max(0, Number(f.dueDays)), notes: f.notes, initialPaymentMinor: f.initialPaymentMinor ?? 0,
              discount: discountMinor > 0 ? { kind: "amount", value: discountMinor, label: disc.label.trim() } : null, taxMode, taxes: taxMode === "custom" ? customTax : [], showSignature: signature, lines: lines.filter((l) => l.description && l.amountMinor).map((l) => ({ description: l.description, minutes: l.minutes ?? 0, amountMinor: l.amountMinor! })) });
            nav(`/invoices/${r.id}`);
          } catch (e) { setErr(e); }
        }}>Create invoice</Button>
      </Card>
      <InvoicePreview client={clientOpts.find((c) => c.value === clientId)?.label} project={all.find((p) => p.id === f.projectId)} issueDate={f.issueDate}
        dueDays={f.dueDays !== "" ? Number(f.dueDays) : all.find((p) => p.id === f.projectId)?.due_days ?? inv.defaultDueDays} lines={lines} discountMinor={discountMinor} discountLabel={disc.label}
        taxMode={taxMode} customTax={customTax} taxable={taxable} taxAmount={taxAmount} notes={f.notes} signature={signature} received={Math.min(f.initialPaymentMinor ?? 0, grandTotal)} />
      </div>
    </>
  );
}

/**
 * What the client will get, updated as you type: the company, who it's billed to, the dates, the lines and the totals.
 * Tax from the tax settings is worked out when the invoice is created, so it shows as "added on create".
 */
function InvoicePreview({ client, project, issueDate, dueDays, lines, discountMinor, discountLabel, taxMode, customTax, taxable, taxAmount, notes, signature, received }: {
  client?: string; project?: any; issueDate: string; dueDays: number; lines: { description: string; minutes: number | null; amountMinor: number | null }[]; discountMinor: number; discountLabel: string;
  taxMode: string; customTax: { name: string; rateBp: number }[]; taxable: number; taxAmount: number; notes: string; signature: boolean; received: number;
}) {
  const { me } = useSession();
  const b = me!.settings.branding;
  const inv = me!.settings.invoices as any; // the look (colour, logo, prefix, footer) when the session carries it
  const cur = project?.currency ?? me!.settings.locale.currency;
  const m = (v: number) => formatMoney(v, cur);
  const color = inv.color || "#7c3aed";
  const due = (() => { const d = new Date(`${issueDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + Math.max(0, Number(dueDays) || 0)); return d.toISOString().slice(0, 10); })();
  const shown = lines.filter((l) => l.description || l.amountMinor);
  const sum = lines.reduce((a, l) => a + (l.amountMinor ?? 0), 0);
  return (
    <aside className="xl:sticky xl:top-20">
      <div className="mb-2 flex items-center justify-between px-1"><span className="text-[12px] font-bold uppercase tracking-[.07em] text-[var(--muted)]">Preview</span><span className="text-[12px] text-[var(--muted)]">Updates as you type</span></div>
      {/* Always paper-white, like the PDF, in light and dark mode. */}
      <div className="overflow-hidden rounded-xl bg-white text-[#1f2430] shadow-[0_20px_50px_-20px_rgba(0,0,0,.45)] ring-1 ring-black/10">
        <div className="h-1.5" style={{ background: color }} />
        <div className="p-6 text-[12px]">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              {b.logoUrl && inv.showLogo !== false ? <img src={b.logoUrl} alt="" className="mb-1.5 h-8 object-contain" /> : null}
              <div className="truncate text-[14px] font-bold">{b.displayName || me!.tenant.name}</div>
            </div>
            <div className="text-right">
              <div className="text-[18px] font-extrabold tracking-[.04em]" style={{ color }}>INVOICE</div>
              <div className="text-[#6b7280]">{inv.numberPrefix ?? "INV-"}Draft</div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-4">
            <div><div className="text-[10px] font-bold uppercase tracking-[.08em] text-[#6b7280]">Billed to</div><div className="mt-0.5 font-semibold">{client ?? <span className="text-[#9ca3af]">Pick a client</span>}</div>{project && <div className="text-[#6b7280]">{project.name}</div>}</div>
            <div className="text-right"><div className="text-[#6b7280]">Issued <b className="text-[#1f2430]">{fmtDate(issueDate)}</b></div><div className="text-[#6b7280]">Due <b className="text-[#1f2430]">{fmtDate(due)}</b></div></div>
          </div>
          <table className="mt-5 w-full border-collapse">
            <thead><tr className="text-left text-[10.5px] uppercase tracking-[.06em] text-white" style={{ background: color }}><th className="px-2 py-1.5 font-bold">Description</th><th className="px-2 py-1.5 text-right font-bold">Hours</th><th className="px-2 py-1.5 text-right font-bold">Amount</th></tr></thead>
            <tbody>
              {shown.length ? shown.map((l, i) => (
                <tr key={i} className="border-b border-[#eef0f3]"><td className="px-2 py-1.5">{l.description || <span className="text-[#9ca3af]">No description</span>}</td><td className="px-2 py-1.5 text-right tabnum">{l.minutes ? formatMinutes(l.minutes) : "—"}</td><td className="px-2 py-1.5 text-right tabnum">{m(l.amountMinor ?? 0)}</td></tr>
              )) : <tr><td colSpan={3} className="px-2 py-4 text-center text-[#9ca3af]">Add a line to see it here</td></tr>}
            </tbody>
          </table>
          <dl className="ml-auto mt-3 grid w-60 gap-1 tabnum">
            <div className="flex justify-between"><dt className="text-[#6b7280]">Subtotal</dt><dd>{m(sum)}</dd></div>
            {discountMinor > 0 && <div className="flex justify-between"><dt className="text-[#6b7280]">Discount{discountLabel ? ` (${discountLabel})` : ""}</dt><dd>−{m(discountMinor)}</dd></div>}
            {taxMode === "custom" && customTax.map((t) => <div key={t.name} className="flex justify-between"><dt className="text-[#6b7280]">{t.name} {t.rateBp / 100}%</dt><dd>{m(Math.round((taxable * t.rateBp) / 10000))}</dd></div>)}
            {taxMode === "company" && <div className="flex justify-between"><dt className="text-[#6b7280]">Tax</dt><dd className="text-[#6b7280]">added on create</dd></div>}
            <div className="mt-1 flex justify-between border-t-2 pt-1.5 text-[13.5px] font-extrabold" style={{ borderColor: color }}><dt>Total</dt><dd>{m(taxable + taxAmount)}{taxMode === "company" ? " + tax" : ""}</dd></div>
            {received > 0 && <div className="flex justify-between text-[#15803d]"><dt>Received</dt><dd>−{m(received)}</dd></div>}
          </dl>
          {notes && <div className="mt-5 border-t border-[#eef0f3] pt-3"><div className="mb-1 text-[10px] font-bold uppercase tracking-[.08em] text-[#6b7280]">Notes</div><RichText className="text-[12px] [&_*]:!text-[#1f2430]" text={notes} /></div>}
          {signature && <div className="mt-8 flex justify-end"><div className="w-40 border-t border-[#9ca3af] pt-1 text-center text-[10.5px] text-[#6b7280]">Authorised signature</div></div>}
          {inv.footer && <p className="mt-5 border-t border-[#eef0f3] pt-2 text-center text-[10.5px] text-[#6b7280]">{inv.footer}</p>}
        </div>
      </div>
    </aside>
  );
}

/** Issues a new invoice for the same work, linked to the cancelled one. Lines start as a copy and can be changed. */
function CorrectButton({ invoice, onDone }: { invoice: any; onDone: (id: string) => void }) {
  const { me } = useSession();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState(invoice.lines.map((l: any) => ({ description: l.description, minutes: l.minutes, amountMinor: l.amount_minor as number | null })));
  const [err, setErr] = useState<unknown>(null);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>Issue corrected invoice</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Correct ${invoice.number}`} wide>
        <p className="mb-3 text-sm text-[var(--muted)]">The new invoice gets a new number and is linked to {invoice.number}. Tax is worked out again.</p>
        <div className="grid gap-2">
          {lines.map((l: any, n: number) => (
            <div key={n} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_110px_170px]">
              <Input value={l.description} onChange={(e) => setLines(lines.map((x: any, j: number) => (j === n ? { ...x, description: e.target.value } : x)))} />
              <HoursInput value={l.minutes} onChange={(m) => setLines(lines.map((x: any, j: number) => (j === n ? { ...x, minutes: m ?? 0 } : x)))} />
              <MoneyInput currency={invoice.currency} value={l.amountMinor} onChange={(m) => setLines(lines.map((x: any, j: number) => (j === n ? { ...x, amountMinor: m } : x)))} />
            </div>
          ))}
        </div>
        <ErrorNote error={err} />
        <Button className="mt-4" onClick={async () => { setErr(null); try { const r = await post(`/invoices/${invoice.id}/correct`, { issueDate: today, lines: lines.map((l: any) => ({ ...l, amountMinor: l.amountMinor ?? 0 })) }); onDone(r.id); setOpen(false); } catch (e) { setErr(e); } }}>Create corrected invoice</Button>
      </Modal>
    </>
  );
}
