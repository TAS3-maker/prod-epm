import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock, FileText, Package, Receipt } from "lucide-react";
import { formatMoney } from "@eszy/shared";
import { fmtAmounts, sumAmounts } from "../lib/money";
import { get, post, qs } from "../lib/api";
import { useAction } from "../lib/hooks";
import { useSession } from "../lib/session";
import { Button, Card, DataTable, DateRange, Empty, ErrorNote, LinkButton, PageHeader, Pill, Segmented, Stat, StatGrid, fmtDate, hrs, useConfirm, useRange, useView } from "../components/ui";

/**
 * Billing › Ready to invoice: everything billable that has no invoice yet, in one list.
 *  - approved billable hours on hourly projects, with the rate and what they come to (to the client's hour cap);
 *  - fixed-price milestones, extras and other amounts that are due.
 * Manual projects get an invoice from here; automatic ones show when they'll invoice by themselves.
 */
export function ReadyToInvoice() {
  const { can } = useSession();
  const confirm = useConfirm();
  const act = useAction();
  const [range, setRange] = useRange("month");
  const q = useQuery({ queryKey: ["billing-ready", range.from, range.to], queryFn: () => get<any>(`/billing/ready${qs({ from: range.from, to: range.to })}`), placeholderData: (p: any) => p });
  const d = q.data;
  const hours: any[] = d?.hours ?? [];
  const items: any[] = d?.items ?? [];
  const [view, setView] = useView<"hours" | "items">("hours", ["hours", "items"]);
  const priced = hours.filter((h) => Number(h.rate_minor) > 0);
  const noRate = hours.filter((h) => !Number(h.rate_minor));
  const due = items.filter((i) => i.due);
  const total = sumAmounts([priced.map((h) => ({ c: h.currency, m: h.estimate_minor })), due.map((i) => ({ c: i.currency, m: Number(i.amount_minor) }))]);
  const manage = can("invoices.manage");

  const invoiceProject = async (h: any) => {
    const ok = await confirm({
      title: `Invoice ${h.name}?`,
      body: `This invoices every approved, billable hour on the project that isn't invoiced yet (not only these dates)${h.client_cap_minutes != null ? ", up to the client's hour cap" : ""}. About ${hrs(h.billable_minutes)} for ${formatMoney(h.estimate_minor, h.currency)}.`,
      confirm: "Create invoice",
    });
    if (ok === false) return;
    await act.run(async () => {
      const r = await post<any>(`/projects/${h.id}/run-billing`);
      return r;
    }, "Invoice created", ["billing-ready", "invoices"], h.id);
  };
  const invoiceItem = (i: any) => act.run(() => post(`/billing-lines/${i.id}/invoice`), "Invoice created", ["billing-ready", "invoices"], i.id);

  return (
    <>
      <PageHeader title="Ready to invoice" sub="Approved billable hours and due amounts that don't have an invoice yet."
        actions={<DateRange value={range} onChange={setRange} allowAll presets={["week", "last_week", "month", "last_month", "quarter", "year"]} />} />
      <ErrorNote error={act.err} />
      <StatGrid>
        <Stat label="Ready to invoice" value={fmtAmounts(total, "Nothing yet")} icon={<Receipt />} tone="brand" info="Priced hours (to each client's hour cap) plus due milestones and extras." />
        <Stat label="Approved hours, not invoiced" value={hrs(hours.reduce((a, h) => a + h.minutes, 0))} icon={<Clock />} sub={`${hours.length} ${hours.length === 1 ? "project" : "projects"}`} />
        <Stat label="Milestones and extras due" value={String(due.length)} icon={<Package />} sub={items.length > due.length ? `${items.length - due.length} later` : undefined} />
        <Stat label="Projects without a rate" value={String(noRate.length)} icon={<AlertTriangle />} tone={noRate.length ? "late" : undefined} info="Their hours can't be invoiced until the project has an hourly rate." />
      </StatGrid>

      <div className="mb-3 mt-6"><Segmented<"hours" | "items"> value={view} onChange={setView} options={[{ id: "hours", label: "Approved hours", count: hours.length }, { id: "items", label: "Milestones and extras", count: items.length }]} /></div>
      {view === "hours" ? (
      <Card title="Approved hours" sub="Per project, billable hours approved in these dates that aren't on an invoice yet.">
        <DataTable loading={q.isLoading} rows={hours} rowKey={(h) => h.id} exportName="ready-to-invoice-hours" dateFilter={false} autoFilters={false}
          empty={<Empty icon={<Clock />} title="Nothing waiting">All approved billable hours in these dates are invoiced.</Empty>}
          initialSort={{ key: "estimate", dir: "desc" }}
          columns={[
            { key: "project", header: "Project", cell: (h) => <div className="min-w-0 max-w-[300px]"><Link to={`/projects/${h.id}`} className="block truncate font-semibold hover:underline" title={h.name}>{h.name}</Link><div className="truncate text-[12.5px] text-[var(--muted)]">{h.client_name}</div></div>, text: (h) => `${h.name} ${h.client_name}`, sort: (h) => h.name },
            { key: "hours", header: "Hours", cell: (h) => <div className="text-right"><b className="tabnum">{hrs(h.minutes)}</b>{h.over_cap_minutes > 0 && <div className="text-[12px] text-[#b4441f]">{hrs(h.over_cap_minutes)} over the client cap</div>}</div>, sort: (h) => h.minutes, align: "right" },
            { key: "dates", header: "Worked", cell: (h) => <div className="whitespace-nowrap text-[12.5px] leading-tight text-[var(--muted)]">{fmtDate(h.since)}{h.until !== h.since && <div>to {fmtDate(h.until)}</div>}</div>, sort: (h) => h.since },
            { key: "rate", header: "Rate", cell: (h) => Number(h.rate_minor) ? <span className="tabnum">{formatMoney(h.rate_minor, h.currency)}/h</span> : <Pill status="overdue">No rate</Pill>, sort: (h) => Number(h.rate_minor), align: "right" },
            { key: "estimate", header: "Comes to", cell: (h) => Number(h.rate_minor) ? <b className="tabnum">{formatMoney(h.estimate_minor, h.currency)}</b> : <span className="text-[var(--muted)]">—</span>, sort: (h) => h.estimate_minor, align: "right" },
            { key: "how", header: "Invoicing", cell: (h) => h.invoice_mode === "manual" ? <Pill status="draft">Manual</Pill> : <span className="text-[13px] text-[var(--muted)]">Automatic{h.next_billing_date ? ` on ${fmtDate(h.next_billing_date)}` : ""}</span>, sort: (h) => h.invoice_mode },
            { key: "act", header: "", cell: (h) => !Number(h.rate_minor)
                ? (can("projects.manage", "projects.billing") ? <LinkButton size="sm" variant="secondary" to={`/projects/${h.id}/edit`}>Set rate</LinkButton> : null)
                : manage && h.invoice_mode === "manual" && h.billable_minutes > 0
                  ? <Button size="sm" busy={act.busy === h.id} onClick={() => invoiceProject(h)}><FileText />Invoice</Button>
                  : null },
          ]} />
      </Card>
      ) : (
      <Card title="Milestones and extras" sub="Fixed-price milestones, paid extra hours and other amounts not invoiced yet.">
        <DataTable loading={q.isLoading} rows={items} rowKey={(i) => i.id} exportName="ready-to-invoice-items" dateFilter={false} autoFilters={false}
          empty={<Empty icon={<Package />} title="Nothing waiting">No milestones or extras are waiting for an invoice.</Empty>}
          columns={[
            { key: "item", header: "Item", cell: (i) => <div className="min-w-0"><div className="font-semibold">{i.label}</div><Link to={`/projects/${i.project_id}`} className="truncate text-[12.5px] text-[var(--muted)] hover:underline">{i.project_name} · {i.client_name}</Link></div>, text: (i) => `${i.label} ${i.project_name} ${i.client_name}`, sort: (i) => i.label },
            { key: "kind", header: "Kind", cell: (i) => <span className="text-[13px]">{i.kind === "extra" ? "Extra hours" : i.type === "fixed" ? "Milestone" : "Prepaid block"}</span>, sort: (i) => i.kind },
            { key: "due", header: "Due", cell: (i) => i.due ? <Pill status="due_soon">{i.due_date ? `Due ${fmtDate(i.due_date)}` : "Due now"}</Pill> : <span className="text-[13px] text-[var(--muted)]">{fmtDate(i.due_date)}</span>, sort: (i) => i.due_date ?? "" },
            { key: "amount", header: "Amount", cell: (i) => <b className="tabnum">{formatMoney(i.amount_minor, i.currency)}</b>, sort: (i) => Number(i.amount_minor), align: "right" },
            { key: "act", header: "", cell: (i) => manage && i.due ? <Button size="sm" busy={act.busy === i.id} onClick={() => invoiceItem(i)}><FileText />Invoice</Button> : null },
          ]} />
      </Card>
      )}
    </>
  );
}
