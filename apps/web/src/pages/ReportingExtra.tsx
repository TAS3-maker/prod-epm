import { expectedHours } from "../components/Timesheets";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Info, RotateCcw, X } from "lucide-react";
import { SheetDays, type SheetDay } from "../components/SheetDays";
import { formatMinutes } from "@eszy/shared";
import { download, get, post, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { opts, pct, useAction, useClients, useDepartments, useList, useProjects, useTeams, useUsers, userOpts } from "../lib/hooks";
import { BarChart, CATS, RankList, SplitBar } from "../components/Charts";
import { Person } from "../components/Avatar";
import { DeactivatedTag } from "../components/Deactivated";
import {
  AddFilter, Button, Card, ListSkeleton, Skeleton, Combobox, DataTable, DateRange, Pager, ErrorNote, cx, Pill, SearchInput, Segmented, Select, Spinner, Stat, StatGrid, fmtDate, hrs, useRange,
} from "../components/ui";

// ------------------------------------------------------------------------------------------------ timesheets manager
type FilterKey = "departmentId" | "teamId" | "clientId" | "projectId" | "activityTypeId" | "status" | "category" | "managerId" | "offline" | "invoiceState";
const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "departmentId", label: "Department" }, { key: "teamId", label: "Team" }, { key: "clientId", label: "Client" }, { key: "projectId", label: "Project" },
  { key: "activityTypeId", label: "Work type" }, { key: "status", label: "Sheet status" }, { key: "category", label: "Kind of work" },
  { key: "managerId", label: "Reporting manager" }, { key: "offline", label: "Tracking" }, { key: "invoiceState", label: "Invoice" },
];
const INVOICE_STATE_OPTS = [{ value: "invoiced", label: "Invoiced" }, { value: "not_invoiced", label: "Not invoiced yet" }, { value: "refunded", label: "Refunded" }, { value: "cancelled", label: "Invoice cancelled" }];
const STATUS_OPTS = [{ value: "approved", label: "Approved" }, { value: "submitted", label: "Waiting for approval" }, { value: "rejected", label: "Sent back" }, { value: "draft", label: "Draft (not submitted)" }];

/** Every sheet entry in one place, like EPM's Manage Timesheets: search, add any filter, see the totals, approve or send back, export to Excel. */
export function TimesheetManager() {
  const { can } = useSession();
  const [range, setRange] = useRange("month");
  const [search, setSearch] = useState("");
  const q2 = useDeferredValue(search.trim());
  const [userId, setUserId] = useState<string | null>(null);
  const [f, setF] = useState<Partial<Record<FilterKey, string | null>>>({});
  const [shown, setShown] = useState<FilterKey[]>([]);
  const [view, setView] = useState<"sheets" | "analytics">("sheets");
  // Employees only by default, matching Expected hours and Unfilled sheets; Everyone adds TLs, PMs and the rest.
  const [who, setWho] = useState<"employees" | "everyone">("employees");
  const [group, setGroup] = useState<"person" | "project" | "client" | "team" | "activity">("project");
  const users = useUsers();
  const projects = useProjects("");
  const clients = useClients(can("clients.view") || can("projects.view_all") || can("invoices.view"));
  const teams = useTeams();
  const depts = useDepartments();
  const acts = useList("activity-types");
  const qc = useQueryClient();
  const act = useAction();
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(25);
  const params = { from: range.from, to: range.to, userId, search: q2 || undefined, who: who === "everyone" ? "everyone" : undefined, ...f };
  useEffect(() => setPage(0), [JSON.stringify(params)]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ queryKey: ["rep-master", params, page, size, view], queryFn: () => get(`/reporting/entries${qs({ ...params, page, size, group: view === "sheets" ? "day" : undefined })}`), placeholderData: (prev: any) => prev });
  // While new filters or dates load, the old numbers would still be on screen: show skeletons instead. Turning a page
  // only fades the list.
  const loadedFor = useRef("");
  const paramsKey = JSON.stringify([params, view]);
  if (q.data && !q.isPlaceholderData) loadedFor.current = paramsKey;
  const refiltering = q.isFetching && q.isPlaceholderData && loadedFor.current !== paramsKey;
  const d = q.data;
  const sum = (pred: (s: any) => boolean, field: "minutes" | "refunded" | "cancelled" | "offline" = "minutes") => (d?.sums ?? []).filter(pred).reduce((a: number, s: any) => a + (s[field] ?? 0), 0);
  const managers = userOpts(users.data).filter((o) => (users.data ?? []).some((u) => u.reporting_manager_id === o.value || u.team_lead_id === o.value));
  const canApprove = can("time.approve_all") || can("time.approve_team");
  const optionsFor = (k: FilterKey) => ({
    departmentId: opts(depts.data), teamId: opts(teams.data), clientId: opts(clients.data, "name", "company"), projectId: opts(projects.data, "name", "client_name"),
    activityTypeId: opts(acts.data), status: STATUS_OPTS, category: CATS.map((c) => ({ value: c.key, label: c.label })), managerId: managers,
    offline: [{ value: "1", label: "Offline (not tracked)" }, { value: "0", label: "Tracked" }], invoiceState: INVOICE_STATE_OPTS,
  }[k]);
  const setFilter = (k: FilterKey, v: string | null) => setF((x) => ({ ...x, [k]: v }));
  const removeFilter = (k: FilterKey) => { setShown((s) => s.filter((x) => x !== k)); setF((x) => { const n = { ...x }; delete n[k]; return n; }); };
  const reset = () => { setF({}); setShown([]); setUserId(null); setSearch(""); };
  const anyFilter = !!(userId || search || Object.values(f).some(Boolean));
  const decideMany = async (ids: string[], action: "approve" | "reject", note = "") => {
    if (await act.run(() => post("/approvals/sheets/bulk", { ids, action, note }), action === "approve" ? `${ids.length} sheet(s) approved` : `${ids.length} sheet(s) sent back`)) {
      ["rep-master", "approvals", "approvals-count", "dashboard"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    }
  };
  const approvedOf = (cat: string) => sum((s) => s.status === "approved" && s.category === cat);
  const st = d?.stats;
  // One card per tag the approved hours were logged under (Billable, In-House, Product-Lab, No Work…), so a new tag shows up by itself.
  const KIND_ORDER: Record<string, number> = { billable: 0, inhouse: 1, no_work: 2 };
  const KIND_INFO: Record<string, string> = { billable: "Counts as billable client work.", inhouse: "Counts as in-house work and in utilization.", no_work: "Counts as no work, such as waiting for the client." };
  type Tag = { tag: string; minutes: number; kind: string; kinds: Set<string> };
  const tags = Object.values(((d?.sums ?? []) as any[]).filter((s) => s.status === "approved").reduce((m: Record<string, Tag>, s: any) => {
    const t = s.tag ?? s.category; m[t] ??= { tag: t, minutes: 0, kind: s.category, kinds: new Set() };
    m[t].minutes += s.minutes; m[t].kinds.add(s.category); return m;
  }, {} as Record<string, Tag>)).sort((a: Tag, b: Tag) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || b.minutes - a.minutes);
  const actual = sum(() => true);
  const utilization = actual ? Math.round(((approvedOf("billable") + approvedOf("inhouse")) / actual) * 1000) / 10 : null;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, project, client or notes" className="w-full sm:w-72" />
        <AddFilter options={FILTERS.filter((x) => !shown.includes(x.key))} onPick={(k) => setShown((s) => [...s, k as FilterKey])} />
        <div className="w-56"><Combobox value={userId} onChange={setUserId} options={userOpts(users.data, false)} placeholder="Employee" /></div>
        <DateRange value={range} onChange={setRange} />
        <Segmented<"employees" | "everyone"> value={who} onChange={setWho} options={[{ id: "employees", label: "Employees" }, { id: "everyone", label: "Everyone" }]} />
        {anyFilter && <Button variant="ghost" onClick={reset}><RotateCcw />Reset</Button>}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="secondary" onClick={() => download(`/reporting/entries${qs({ ...params, format: "xlsx" })}`, `timesheets-${range.from}-to-${range.to}.xlsx`)}><Download />Export to Excel</Button>
          <Segmented<"sheets" | "analytics"> value={view} onChange={setView} options={[{ id: "sheets", label: "Sheets" }, { id: "analytics", label: "Analytics" }]} />
        </div>
      </div>
      {shown.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {shown.map((k) => (
            <div key={k} className={cx("flex items-center gap-1 rounded-xl border p-1 pl-3", f[k] ? "border-[var(--brand-2)]/50 bg-[var(--brand-soft)]" : "border-[var(--line)] bg-[var(--card)]")}>
              <span className="text-[12.5px] font-semibold text-[var(--muted)]">{FILTERS.find((x) => x.key === k)!.label}</span>
              <div className="w-52"><Combobox value={f[k] ?? null} onChange={(v) => setFilter(k, v)} options={optionsFor(k)} placeholder="Any" clearable={false} /></div>
              <button aria-label={`Remove ${k} filter`} onClick={() => removeFilter(k)} className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-black/5"><X className="size-4" /></button>
            </div>
          ))}
        </div>
      )}

      {q.isLoading || !d || refiltering ? <ReportSkeleton /> : (
        <>
          {!!d.left?.length && (() => {
            const total = d.left.reduce((a: number, x: any) => a + x.minutes, 0);
            const shown = d.left.slice(0, 5);
            return (
              <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#f2d3c6] bg-[#fdf3ef] px-4 py-3 text-[13px] dark:border-[#a03c17]/40 dark:bg-[#a03c17]/15">
                <Info className="mt-0.5 size-4 shrink-0 text-[#a03c17]" />
                <p>
                  These totals include <b className="tabnum">{hrs(total)}</b> logged by {d.left.length === 1 ? "someone who has" : `${d.left.length} people who have`} since been deactivated:{" "}
                  {shown.map((x: any, i: number) => <span key={x.user_id}>{i ? ", " : ""}<Link to={`/people/${x.user_id}?tab=timesheet`} className="font-semibold hover:underline">{x.name}</Link> <span className="tabnum">{hrs(x.minutes)}</span>{x.since ? <span className="text-[var(--muted)]"> (left {fmtDate(x.since)})</span> : null}</span>)}
                  {d.left.length > shown.length ? ` and ${d.left.length - shown.length} more` : ""}.{" "}
                  <span className="text-[var(--muted)]">They count because the work was done before they left. The old EPM leaves them out, so its totals are lower by this much.</span>
                </p>
              </div>
            );
          })()}
          <div className="mb-5 grid gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            <Stat icon={false} label="Expected hours" value={hrs(expectedHours(st ?? {}))} info="Working hours for the people in this filter after holidays, including days on leave (the old EPM's figure). Leave hours shows how much of it was approved leave." sub={`${st?.people ?? 0} people${st?.leave ? `, ${hrs(st.leave)} on leave` : ""}`} />
            <Stat icon={false} label="Actual hours" value={hrs(sum(() => true))} sub={`${(d.total ?? d.rows.length).toLocaleString()} entries`} info={who === "employees" ? "Everything employees logged, whatever its status. Switch to Everyone to add TLs, PMs and others." : "Everything logged, whatever its status."} />
            {tags.map((t) => <Stat key={t.tag} icon={false} label={`Approved ${t.tag}`} value={hrs(t.minutes)} tone={t.kind === "billable" ? "paid" : undefined} info={`Approved hours logged as ${t.tag}. ${[...t.kinds].map((k) => KIND_INFO[k] ?? "").join(" ")}`} />)}
            <Stat icon={false} label="Pending hours" value={hrs(sum((s) => s.status === "submitted"))} tone="amber" info="Submitted and waiting for the Team Lead." />
            <Stat icon={false} label="Sent back hours" value={hrs(sum((s) => s.status === "rejected"))} tone={sum((s) => s.status === "rejected") ? "late" : undefined} info="Sheets the approver sent back to be fixed." />
            <Stat icon={false} label="Unfilled sheets" value={st?.unfilled_sheets ?? 0} tone={st?.unfilled_sheets ? "late" : "paid"} info="Working days with no sheet submitted." sub={st?.unfilled_minutes ? `${hrs(st.unfilled_minutes)} missing` : undefined} />
            <Stat icon={false} label="Leave hours" value={hrs(st?.leave ?? 0)} info="Approved leave, as working hours." />
            <Stat icon={false} label="Refunded hours" value={hrs(sum(() => true, "refunded"))} tone={sum(() => true, "refunded") ? "late" : undefined} info="Hours on invoices that were refunded to the client." onClick={() => { setShown((x) => x.includes("invoiceState") ? x : [...x, "invoiceState"]); setFilter("invoiceState", "refunded"); }} active={f.invoiceState === "refunded"} />
            <Stat icon={false} label="Cancelled hours" value={hrs(sum(() => true, "cancelled"))} tone={sum(() => true, "cancelled") ? "amber" : undefined} info="Hours that were on an invoice that was cancelled and haven't been billed again yet." onClick={() => { setShown((x) => x.includes("invoiceState") ? x : [...x, "invoiceState"]); setFilter("invoiceState", "cancelled"); }} active={f.invoiceState === "cancelled"} />
            <Stat icon={false} label="Utilization" value={pct(utilization)} tone={utilization == null ? undefined : utilization >= 75 ? "paid" : utilization >= 50 ? "amber" : "late"} info="Approved billable + in-house hours (including tags like Product-Lab) ÷ actual hours, like the old EPM." />
          </div>
          <ErrorNote error={act.err} />
          {view === "analytics" ? (
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_1.2fr]">
              <Card title="Kind of work"><SplitBar format={hrs} parts={CATS.map((c) => ({ key: c.key, label: c.label, value: sum((s) => s.category === c.key), color: c.color }))} />
                <div className="mt-5"><BarChart title="Hours per day" data={d.groups.date} x={(x) => fmtDate(x.label, { day: "numeric", month: "short" })} series={[{ key: "minutes", label: "Hours", color: "var(--series-1)" }]} format={(v) => formatMinutes(v)} height={190} /></div>
              </Card>
              <Card title="Top" actions={<Segmented<"person" | "project" | "client" | "team" | "activity"> value={group} onChange={setGroup} options={[{ id: "project", label: "Projects" }, { id: "person", label: "People" }, { id: "client", label: "Clients" }, { id: "team", label: "Teams" }, { id: "activity", label: "Work types" }]} />}>
                <RankList format={hrs} rows={d.groups[group].map((g: any) => ({ key: g.key, label: g.label, value: g.minutes, sub: g.billable ? `${hrs(g.billable)} billable approved` : undefined }))} />
              </Card>
            </div>
          ) : (
            <DayList data={d} page={page} size={size} setPage={setPage} setSize={(n) => { setSize(n); setPage(0); }} loading={q.isFetching && q.isPlaceholderData}
              canApprove={canApprove} onDecide={decideMany} busy={!!act.busy} total={hrs(sum(() => true))} empty={anyFilter ? "No entries match these filters." : "No sheet entries in these dates."} />
          )}
        </>
      )}
    </>
  );
}

/** Number tiles and rows while the timesheet report loads. */
function ReportSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <span className="sr-only">Loading…</span>
      <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
            <Skeleton className="size-10 shrink-0 rounded-xl" />
            <div className="grid flex-1 gap-2"><Skeleton className="h-3 w-20" /><Skeleton className="h-5 w-16" /></div>
          </div>
        ))}
      </div>
      <Card><ListSkeleton rows={6} /></Card>
    </div>
  );
}

/** Reporting's sheets: the shared day cards, paged by day on the server. */
function DayList({ data, page, size, setPage, setSize, loading, canApprove, onDecide, busy, total, empty }: {
  data: any; page: number; size: number; setPage: (n: number) => void; setSize: (n: number) => void; loading: boolean;
  canApprove: boolean; onDecide: (ids: string[], a: "approve" | "reject", note?: string) => Promise<unknown>; busy: boolean; total: string; empty: string;
}) {
  const entries = new Map<string, any[]>();
  for (const r of data.rows) entries.set(r.sheet_id, [...(entries.get(r.sheet_id) ?? []), r]);
  const days: SheetDay[] = (data.days ?? []).map((x: any) => ({ ...x, id: x.sheet_id, entryCount: x.entries, entries: entries.get(x.sheet_id) ?? [] }));
  const n = data.day_total ?? days.length;
  return (
    <SheetDays days={days} loading={loading} empty={empty} onDecide={canApprove ? onDecide : undefined} busy={busy}
      totalLabel={<span>{n.toLocaleString()} {n === 1 ? "day" : "days"} · {(data.total ?? 0).toLocaleString()} entries · Total <b className="tabnum text-[var(--text)]">{total}</b></span>}
      footer={<div className="mt-3 rounded-2xl border border-[var(--line)] bg-[var(--card)]"><Pager page={page} pages={Math.max(1, Math.ceil(n / size))} setPage={setPage} total={n} size={size} setSize={setSize} noun="days" /></div>} />
  );
}

// ------------------------------------------------------------------------------------------------ leave reporting
const KIND_LABEL: Record<string, string> = { full: "Full day", half: "Half day", short: "Short leave" };
const days = (n: number) => `${Math.round(n * 10) / 10} ${Math.abs(n - 1) < 0.001 ? "day" : "days"}`;

/** Leave taken per person and type, half and short leave, WFH, pending requests and unpaid days, with every request. */
export function LeaveReporting() {
  const [range, setRange] = useRange("year");
  const [team, setTeam] = useState("");
  const [dept, setDept] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [view, setView] = useState<"people" | "requests">("people");
  const teams = useTeams();
  const depts = useDepartments();
  const users = useUsers();
  const q = useQuery({
    queryKey: ["rep-leave", range.from, range.to, team, dept, userId, type, status],
    queryFn: () => get(`/reporting/leave${qs({ from: range.from, to: range.to, teamId: team, departmentId: dept, userId, leaveTypeId: type, leaveStatus: status })}`),
  });
  const d = q.data;
  const types = d?.types ?? [];
  const series = types.map((t: any, i: number) => ({ key: t.id, label: t.name, color: `var(--series-${(i % 6) + 1})` }));
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <DateRange value={range} onChange={setRange} />
        <Select value={team} onChange={(e) => setTeam(e.target.value)} className="w-40" aria-label="Team"><option value="">All teams</option>{teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <Select value={dept} onChange={(e) => setDept(e.target.value)} className="w-44" aria-label="Department"><option value="">All departments</option>{depts.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <div className="w-52"><Combobox value={userId} onChange={setUserId} options={userOpts(users.data, false)} placeholder="Employee" /></div>
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-40" aria-label="Leave type"><option value="">All leave types</option>{types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" aria-label="Status"><option value="">Any status</option><option value="approved">Approved</option><option value="pending">Pending</option><option value="rejected">Rejected</option><option value="cancelled">Cancelled</option></Select>
      </div>
      {q.isLoading || !d ? <Spinner /> : (
        <>
          <StatGrid cols={6}>
            <Stat label="Leave taken" value={days(d.totals.days)} sub={`${d.totals.people_on_leave} people`} />
            <Stat label="Half days" value={d.totals.half} />
            <Stat label="Short leave" value={d.totals.short} />
            <Stat label="Pending requests" value={d.totals.pending} tone={d.totals.pending ? "amber" : undefined} />
            <Stat label="Unpaid" value={days(d.totals.unpaid)} tone={d.totals.unpaid ? "late" : undefined} info="Days taken after the balance ran out, or on an unpaid leave type." />
            <Stat label="Work from home" value={days(d.totals.wfh_days)} info="Approved full and half WFH days." />
          </StatGrid>
          <div className="mb-6 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <Card title="Leave days per month" sub="Approved leave, by the month it starts">
              {d.byMonth.length ? <BarChart title="" stacked data={d.byMonth} x={(m) => new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "2-digit" })} series={series} format={(v) => `${Math.round(v * 10) / 10}`} height={200} />
                : <p className="py-10 text-center text-[13.5px] text-[var(--muted)]">No approved leave in these dates.</p>}
            </Card>
            <Card title="Most leave" sub="Approved days in these dates">
              <RankList format={(v) => days(v)} rows={[...d.people].filter((p: any) => p.days > 0).sort((a: any, b: any) => b.days - a.days).slice(0, 8).map((p: any) => ({ key: p.id, label: <Link to={`/people/${p.id}?tab=leave`} className="hover:underline">{p.name}</Link>, value: p.days, sub: p.team_name ?? undefined }))} empty="Nobody has taken leave in these dates." />
            </Card>
          </div>
          <div className="mb-3"><Segmented<"people" | "requests"> value={view} onChange={setView} options={[{ id: "people", label: "By person" }, { id: "requests", label: `Requests (${d.requests.length})` }]} /></div>
          {view === "people" ? (
            <DataTable dateFilter={false} rows={d.people} rowKey={(p: any) => p.id} rowHref={(p: any) => `/people/${p.id}?tab=leave`} exportName="leave-report" searchPlaceholder="Search people" pageSize={50} initialSort={{ key: "total", dir: "desc" }}
              columns={[
                { key: "n", header: "Employee", cell: (p: any) => <Person id={p.id} name={p.name} sub={[p.employee_code, p.team_name].filter(Boolean).join(" · ")} size={28} />, sort: (p: any) => p.name, text: (p: any) => `${p.name} ${p.employee_code ?? ""} ${p.team_name ?? ""}` },
                { key: "m", header: "Reporting manager", cell: (p: any) => p.manager_name ?? "—", text: (p: any) => p.manager_name ?? "" },
                ...types.map((t: any) => ({ key: `t${t.id}`, header: t.name, cell: (p: any) => (p.by_type[t.id] ? <span className="tabnum">{Math.round(p.by_type[t.id] * 10) / 10}</span> : <span className="text-[var(--muted)]">—</span>), sort: (p: any) => p.by_type[t.id] ?? 0, align: "right" as const, text: (p: any) => String(p.by_type[t.id] ?? 0) })),
                { key: "total", header: "Total days", cell: (p: any) => <b className="tabnum">{Math.round(p.days * 10) / 10}</b>, sort: (p: any) => p.days, align: "right", text: (p: any) => String(p.days) },
                { key: "h", header: "Half / short", cell: (p: any) => <span className="tabnum">{p.half} / {p.short}</span>, sort: (p: any) => p.half + p.short, align: "right", text: (p: any) => `${p.half}/${p.short}` },
                { key: "u", header: "Unpaid", cell: (p: any) => (p.unpaid ? <span className="font-semibold text-[#9c3a19] tabnum">{p.unpaid}</span> : "—"), sort: (p: any) => p.unpaid, align: "right", text: (p: any) => String(p.unpaid) },
                { key: "w", header: "WFH", cell: (p: any) => <span className="tabnum">{p.wfh_days || "—"}{p.wfh_hours ? <span className="text-[var(--muted)]"> + {hrs(p.wfh_hours)}</span> : null}</span>, sort: (p: any) => p.wfh_days, align: "right", text: (p: any) => String(p.wfh_days) },
                { key: "p", header: "Pending", cell: (p: any) => (p.pending ? <Pill status="pending">{p.pending}</Pill> : "—"), sort: (p: any) => p.pending, align: "right", text: (p: any) => String(p.pending) },
              ]} />
          ) : (
            <DataTable dateFilter={false} rows={d.requests} rowKey={(r: any) => r.id} exportName="leave-requests" searchPlaceholder="Search people, type or reason" pageSize={50}
              columns={[
                { key: "n", header: "Employee", cell: (r: any) => <><Link to={`/people/${r.user_id}?tab=leave`} className="font-semibold hover:underline">{r.user_name}</Link><DeactivatedTag id={r.user_id} /></>, sort: (r: any) => r.user_name, text: (r: any) => `${r.user_name} ${r.team_name ?? ""}` },
                { key: "t", header: "Type", cell: (r: any) => <>{r.type_name}{!r.paid && <span className="ml-1 text-[12px] text-[var(--muted)]">unpaid</span>}</>, sort: (r: any) => r.type_name, text: (r: any) => r.type_name },
                { key: "k", header: "Kind", cell: (r: any) => <>{KIND_LABEL[r.kind]}{r.kind === "half" && r.part !== "full" && <div className="text-[12px] text-[var(--muted)]">{r.part === "first_half" ? "First half" : r.part === "second_half" ? "Second half" : ""}</div>}{r.kind === "short" && <div className="text-[12px] text-[var(--muted)]">{hrs(r.short_minutes)}</div>}</>, sort: (r: any) => r.kind, text: (r: any) => KIND_LABEL[r.kind] },
                { key: "d", header: "Dates", cell: (r: any) => <span className="whitespace-nowrap">{fmtDate(r.start_date)}{r.end_date !== r.start_date && <> – {fmtDate(r.end_date)}</>}</span>, sort: (r: any) => r.start_date, text: (r: any) => r.start_date },
                { key: "days", header: "Days", cell: (r: any) => <span className="tabnum">{Number(r.days)}</span>, sort: (r: any) => Number(r.days), align: "right", text: (r: any) => String(r.days) },
                { key: "r", header: "Reason", cell: (r: any) => <span className="line-clamp-2 max-w-[34ch] text-[13px]">{r.reason || "—"}</span>, text: (r: any) => r.reason },
                { key: "s", header: "Status", cell: (r: any) => <><Pill status={r.status} />{r.decided_by_name && <div className="mt-0.5 text-[12px] text-[var(--muted)]">by {r.decided_by_name}</div>}</>, sort: (r: any) => r.status, text: (r: any) => r.status },
                { key: "a", header: "Applied", cell: (r: any) => fmtDate(r.created_at), sort: (r: any) => r.created_at, text: () => "" },
              ]} />
          )}
        </>
      )}
    </>
  );
}

