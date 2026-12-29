import { ANY_RANGE, DateRange, RateBadge, type Range } from "../components/ui";
import { DeactivatedTag, useDeactivated } from "../components/Deactivated";
import { describeSchedule } from "@eszy/shared";
import { InvoiceScheduleFields, scheduleBody, scheduleFromProject, type ScheduleValue } from "../components/InvoiceSchedule";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ProjectAbout, ProjectNotes, ProjectOnboarding } from "./ProjectExtras";
import { STAGE_TONES } from "../components/Board";
import { Chip, PillSelect, ProjectActivityFeed, ProjectBoard, ProjectCommentsPanel, ProjectDescription, ProjectFiles, ProjectPeople, StageSelect } from "./ProjectParts";
import { STATUS_TONES, toneFor } from "../lib/colors";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Gauge, Layers3, ListFilter, Radar, Trash2, UserCheck, CalendarDays, ChevronDown, ChevronRight, CircleDot, Clock3, Columns3, Eye, Briefcase, ListTodo, Tag, UserCog, Wallet, Rows3, Search, Building2, CalendarClock, LayoutGrid, List, Pencil, Plus, Timer, Upload, Users } from "lucide-react";
import { FIXED_OPTION_INFO, formatMinutes, formatMoney } from "@eszy/shared";
import { del, get, post, put } from "../lib/api";
import { useSession } from "../lib/session";
import { opts, useAction, useClients, useList, useUsers, userOpts } from "../lib/hooks";
import { BarChart, CATS, RankList, SplitBar } from "../components/Charts";
import { Avatar, Person } from "../components/Avatar";
import {
  Button, Card, CapBar, ListSkeleton, Checkbox, Combobox, DataTable, DetailList, Drawer, Empty, ErrorNote, Field, HoursInput, Input, LinkButton, Modal, MoneyInput, MultiSelect,
  Choose, TaggedText, PageHeader, Pill, Progress, Segmented, Select, Spinner, Stat, StatGrid, Table, Tabs, Textarea, cx, fmtDate, hrs, useConfirm, useToast, type Column,
} from "../components/ui";
import { ImportModal } from "./People";
import { ServicePicker } from "../components/Masters";

const PER_LABEL: Record<string, string> = { week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly" };
export const typeLabel = (p: any) => {
  const base = p.type === "retainer" ? `Retainer, ${p.retainer_kind === "flat" ? "flat fee" : "hours block"}, ${PER_LABEL[p.invoice_frequency] ?? "recurring"}`
    : p.type === "fixed" ? (p.fixed_option === "milestones" ? "Fixed price, milestones" : `Fixed price, ${FIXED_OPTION_INFO[p.fixed_option]?.label ?? ""}`)
    : p.invoice_mode ? `Hourly, ${p.invoice_mode === "manual" ? "manual invoices" : `${PER_LABEL[p.invoice_frequency] ?? "one-time"} invoices`}`
    : `Hourly, ${p.billing_type}, ${p.invoicing === "recurring" ? "recurring" : "one-time"}`;
  return `${base}${p.currency ? ` · ${p.currency}` : ""}${p.billing_channel === "marketplace" ? ` · ${p.marketplace || "Marketplace"}` : ""}`;
};

/** An amount in the project's own currency (falls back to the company currency). */
export const projectMoney = (home: (m: number | null | undefined) => string) => (p: any, m: number | null | undefined) => (p?.currency && m != null ? formatMoney(m, p.currency) : home(m));

export function Projects() {
  const { can, money } = useSession();
  const pmoney = projectMoney(money);
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "active";
  // The board by stage (like ClickUp) is the default; the grouped list and the plain table stay available.
  const view = (params.get("view") ?? "board") as "grouped" | "list" | "board";
  const [groupBy, setGroupBy] = useState<"stage" | "pm" | "type" | "client">("stage");
  const [search, setSearch] = useState("");
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(params); n.set(k, v); setParams(n); };
  const qc = useQueryClient();
  const { me } = useSession();
  const q = useQuery({ queryKey: ["projects", "all"], queryFn: () => get<any[]>("/projects") });
  const clients = useClients();
  const users = useUsers();
  const sources = useList("project-sources");
  const [type, setType] = useState("");
  const [client, setClient] = useState<string | null>(null);
  const [pm, setPm] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [mine, setMine] = useState(false);
  const [importing, setImporting] = useState(false);
  const all = q.data ?? [];
  const rows = all.filter((p) => (status === "all" || p.status === status) && (!type || (type === "internal" ? p.is_internal : type === "fixed" || type === "retainer" ? p.type === type : p.type === "hourly" && p.billing_type === type && !p.is_internal))
    && (!client || p.client_id === client) && (!pm || p.pm_user_id === pm) && (!source || p.source_id === source) && (!mine || p.is_member));
  const term = search.trim().toLowerCase();
  const shown = term ? rows.filter((p) => `${p.name} ${p.code ?? ""} ${p.client_name ?? ""} ${(p.tags ?? []).join(" ")} ${p.pm_name ?? ""} ${p.source_name ?? ""} ${p.account_name ?? ""}`.toLowerCase().includes(term)) : rows;
  const near = all.filter((p) => p.status === "active" && p.cap_minutes && p.logged_minutes / p.cap_minutes >= 0.8);
  const moneyOn = can("money.view");
  const cols: Column<any>[] = [
    { key: "n", header: "Project", cell: (p) => <><span className="font-semibold">{p.name}</span><div className="text-[12.5px] text-[var(--muted)]">{[p.code, p.client_name].filter(Boolean).join(" · ")}</div></>, sort: (p) => p.name.toLowerCase(), text: (p) => `${p.name} ${p.code} ${p.client_name} ${(p.tags ?? []).join(" ")}` },
    { key: "t", header: "Type", cell: (p) => <span className="text-[13px]">{p.is_internal ? "Internal (in-house)" : typeLabel(p)}</span>, sort: (p) => `${p.type}${p.billing_type}`, text: (p) => typeLabel(p) },
    { key: "team", header: "Team", cell: (p) => <div className="text-[13px]"><div>PM: {p.pm_name ?? <span className="text-[var(--muted)]">none</span>}</div><div className="text-[var(--muted)]">TL: {p.tls.length ? p.tls.map((t: any) => t.name).join(", ") : "none"} · {p.member_count} members</div></div>, text: (p) => `${p.pm_name ?? ""} ${p.tls.map((t: any) => t.name).join(" ")}` },
    { key: "s", header: "Source", cell: (p) => <span className="text-[13px]">{p.source_name ?? "—"}{p.account_name && <div className="text-[var(--muted)]">{p.account_name}</div>}</span>, sort: (p) => p.source_name ?? "", text: (p) => `${p.source_name ?? ""} ${p.account_name ?? ""}` },
    { key: "h", header: "Hours", cell: (p) => (p.line_count ? <CapBar used={p.logged_minutes} cap={p.cap_minutes} /> : <span className="tabnum">{hrs(p.logged_minutes)}</span>), sort: (p) => (p.cap_minutes ? p.logged_minutes / p.cap_minutes : 0), className: "min-w-44" },
    { key: "w", header: "Last 7 days", cell: (p) => hrs(p.week_minutes), sort: (p) => p.week_minutes, align: "right" },
    { key: "r", header: "Rate / price", cell: (p) => (p.type === "retainer" ? `${pmoney(p, p.price_minor)}/${p.invoice_frequency ?? "period"}` : p.type === "fixed" ? pmoney(p, p.price_minor) : `${pmoney(p, p.hourly_rate_minor)}/h`), align: "right", hide: !moneyOn },
    { key: "ar", header: "Average rate", cell: (p) => <RateBadge value={p.avg_rate_minor != null ? `${pmoney(p, p.avg_rate_minor)}/h` : null} />, sort: (p) => Number(p.avg_rate_minor ?? -1), align: "right", hide: !moneyOn },
    { key: "stg", header: "Stage", cell: (p) => <span className="text-[13px]">{p.stage_name ?? "—"}</span>, sort: (p) => p.stage_name ?? "" },
    { key: "st", header: "Status", cell: (p) => <Pill status={p.status} />, sort: (p) => p.status },
    { key: "act", header: "", align: "right", cell: (p) => (
      <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <Link to={`/projects/${p.id}`} title="View project" aria-label={`View ${p.name}`} className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--brand)]"><Eye className="size-4" /></Link>
        {(can("projects.manage") || can("projects.billing")) && <Link to={`/projects/${p.id}/edit`} title="Edit project" aria-label={`Edit ${p.name}`} className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--brand)]"><Pencil className="size-4" /></Link>}
      </span>
    ) },
  ];
  const n = (s: string) => all.filter((p) => s === "all" || p.status === s).length;
  return (
    <>
      <PageHeader title="Projects" sub="Every project with its team, hours against the cap, and where it came from."
        actions={<>{can("import_export") && can("projects.manage") && <Button variant="secondary" onClick={() => setImporting(true)}><Upload />Import</Button>}{(can("projects.manage") || can("projects.billing")) && <LinkButton to="/projects/new" variant="primary"><Plus />New project</LinkButton>}</>} />
      {/* One slim toolbar: view, status (with counts), then search and filters, like ClickUp. */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented value={view} onChange={(v) => setParam("view", v)} options={[{ id: "board", label: <span className="inline-flex items-center gap-1.5"><LayoutGrid className="size-3.5" />Board</span> }, { id: "grouped", label: <span className="inline-flex items-center gap-1.5"><Rows3 className="size-3.5" />Grouped list</span> }, { id: "list", label: <span className="inline-flex items-center gap-1.5"><List className="size-3.5" />Table</span> }]} />
        <div className="flex flex-wrap items-center gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--card)] p-0.5" role="radiogroup" aria-label="Status">
          {([["active", "Active"], ["awaiting_payment", "Awaiting payment"], ["paused", "Paused"], ["ended", "Ended"], ["all", "All"]] as const).filter(([k]) => k !== "awaiting_payment" || n(k)).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={status === k} onClick={() => setParam("status", k)}
              className={cx("inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold transition", status === k ? "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white" : "text-[var(--muted)] hover:text-[var(--text)]")}>
              {l}<span className="tabnum text-[12px] font-bold opacity-80">{n(k).toLocaleString()}</span>
            </button>
          ))}
        </div>
        {near.length > 0 && <span title={near.slice(0, 5).map((p) => p.name).join(", ")} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#fdf3e1] px-2.5 text-[12.5px] font-semibold text-[#8a5300] dark:bg-[#7d4c00]/25 dark:text-[#f5c879]"><Gauge className="size-3.5" />{near.length} at 80% of the cap</span>}
        <div className="ml-auto flex items-center gap-2">
          <div className="relative w-56"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search projects" className="h-9 pl-9" aria-label="Search projects" /></div>
          <ProjectFilters type={type} setType={setType} client={client} setClient={setClient} pm={pm} setPm={setPm} source={source} setSource={setSource} mine={mine} setMine={setMine}
            clientOpts={opts(clients.data, "name", "company")} pmOpts={userOpts(users.data)} sourceOpts={(sources.data ?? []).map((x: any) => ({ value: x.id, label: x.name }))} />
        </div>
      </div>
      {view === "grouped" ? (
        <ProjectGroups rows={shown} loading={q.isLoading} groupBy={groupBy} setGroupBy={setGroupBy}
          moneyOn={moneyOn} pmoney={pmoney} canEdit={can("projects.manage") || can("projects.billing")} onOpen={(p) => nav(`/projects/${p.id}`)} />
      ) : view === "board" ? (
        <>
          {q.isLoading ? <Spinner /> : <ProjectBoard canAdd={can("projects.manage") || can("projects.billing")} projects={shown} canMove={(p) => can("projects.manage") || p.pm_user_id === me!.user.id || (p.pms ?? []).some((x: any) => x.id === me!.user.id)} onMoved={() => qc.invalidateQueries({ queryKey: ["projects"] })} />}
        </>
      ) : (
        <DataTable rows={shown} columns={cols} rowKey={(p) => p.id} loading={q.isLoading} onRowClick={(p) => nav(`/projects/${p.id}`)} exportName="projects" search={false} empty="No projects match these filters." />
      )}
      <ImportModal open={importing} onClose={() => setImporting(false)} entity="projects" title="Import projects" invalidate={["projects"]} />
    </>
  );
}

/**
 * ClickUp-style filters: one "Filter" button with a count; the panel lists the filters in use (each with its own
 * value and a bin) and "Add filter" opens a searchable list of the rest.
 */
function ProjectFilters({ type, setType, client, setClient, pm, setPm, source, setSource, mine, setMine, clientOpts, pmOpts, sourceOpts }: {
  type: string; setType: (v: string) => void; client: string | null; setClient: (v: string | null) => void; pm: string | null; setPm: (v: string | null) => void;
  source: string; setSource: (v: string) => void; mine: boolean; setMine: (v: boolean) => void; clientOpts: any[]; pmOpts: any[]; sourceOpts: any[];
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [extra, setExtra] = useState<string[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest?.("[role=listbox]")) { setOpen(false); setAdding(false); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const FIELDS = [
    { key: "type", label: "Type", icon: <Layers3 />, on: !!type, clear: () => setType("") },
    { key: "client", label: "Client", icon: <Building2 />, on: !!client, clear: () => setClient(null) },
    { key: "pm", label: "Project Manager", icon: <UserCog />, on: !!pm, clear: () => setPm(null) },
    { key: "source", label: "Source", icon: <Radar />, on: !!source, clear: () => setSource("") },
    { key: "mine", label: "Only my projects", icon: <UserCheck />, on: mine, clear: () => setMine(false) },
  ];
  const used = FIELDS.filter((f) => f.on || extra.includes(f.key));
  const count = FIELDS.filter((f) => f.on).length;
  const control = (k: string) => {
    if (k === "type") return <Select value={type} onChange={(e) => setType(e.target.value)} className="h-9" aria-label="Type"><option value="">Any type</option><option value="prepaid">Hourly prepaid</option><option value="postpaid">Hourly postpaid</option><option value="fixed">Fixed price</option><option value="retainer">Retainer</option><option value="internal">Internal</option></Select>;
    if (k === "client") return <Combobox value={client} onChange={setClient} options={clientOpts} placeholder="Any client" searchPlaceholder="Search clients" />;
    if (k === "pm") return <Combobox value={pm} onChange={setPm} options={pmOpts} placeholder="Any PM" searchPlaceholder="Search people" />;
    if (k === "source") return <Combobox value={source || null} onChange={(v) => setSource(v ?? "")} options={sourceOpts} placeholder="Any source" searchPlaceholder="Search sources" />;
    return <Checkbox label="Projects I'm on" checked={mine} onChange={setMine} />;
  };
  const left = FIELDS.filter((f) => !used.includes(f) && f.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div ref={ref} className="relative">
      <Button size="sm" variant={count ? "primary" : "secondary"} className="h-9" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ListFilter />Filter{count > 0 && <span className="rounded-full bg-white/25 px-1.5 text-[11.5px] tabnum">{count}</span>}
      </Button>
      {open && (
        <div className="absolute right-0 top-11 z-40 w-[min(560px,90vw)] rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 shadow-[0_24px_60px_-20px_rgba(16,24,40,.35)]">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13.5px] font-bold">Filters</h3>
            {count > 0 && <button type="button" onClick={() => { FIELDS.forEach((f) => f.clear()); setExtra([]); }} className="text-[13px] font-semibold text-[var(--brand)] hover:underline dark:text-white">Clear all</button>}
          </div>
          <div className="grid gap-2 rounded-xl bg-[var(--bg)] p-2.5">
            {!used.length && <p className="px-1 py-1 text-[13px] text-[var(--muted)]">No filters yet. Add one to narrow the projects.</p>}
            {used.map((f) => (
              <div key={f.key} className="grid grid-cols-[150px_minmax(0,1fr)_32px] items-center gap-2">
                <span className="flex items-center gap-2 text-[13px] font-medium [&>svg]:size-4 [&>svg]:text-[var(--muted)]">{f.icon}{f.label}</span>
                <div className="min-w-0">{control(f.key)}</div>
                <button type="button" aria-label={`Remove ${f.label} filter`} onClick={() => { f.clear(); setExtra(extra.filter((x) => x !== f.key)); }} className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--card)] hover:text-[#b4441f]"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
          {left.length > 0 || q ? (
            <div className="relative mt-3">
              <Button size="sm" variant="secondary" onClick={() => { setAdding(!adding); setQ(""); }}><Plus />Add filter</Button>
              {adding && (
                <div className="absolute left-0 top-10 z-10 w-64 rounded-xl border border-[var(--line)] bg-[var(--card)] p-2 shadow-lg">
                  <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="mb-1 h-9" aria-label="Search filters" />
                  {left.map((f) => (
                    <button key={f.key} type="button" onClick={() => { setExtra([...extra, f.key]); setAdding(false); }} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-[var(--bg)] [&>svg]:size-4 [&>svg]:text-[var(--muted)]">{f.icon}{f.label}</button>
                  ))}
                  {!left.length && <p className="px-2.5 py-2 text-[13px] text-[var(--muted)]">Nothing matches.</p>}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

const GROUP_TONES = STAGE_TONES;
/**
 * Projects grouped like ClickUp's list view: a coloured header per stage (or PM, type, client) with a count,
 * folding open and shut, and compact rows under it. Each group shows 25 rows, then "Show more".
 */
function ProjectGroups({ rows, loading, groupBy, setGroupBy, moneyOn, pmoney, canEdit, onOpen }: {
  rows: any[]; loading: boolean; groupBy: "stage" | "pm" | "type" | "client"; setGroupBy: (g: "stage" | "pm" | "type" | "client") => void;
  moneyOn: boolean; pmoney: (p: any, m: number | null | undefined) => string;
  canEdit: boolean; onOpen: (p: any) => void;
}) {
  const stages = useList("project-stages");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<Record<string, number>>({});
  const list = rows;
  const activeStages = (stages.data ?? []).filter((x: any) => x.active).sort((a: any, b: any) => a.position - b.position);
  const groups: { key: string; label: string; tone: string; items: any[] }[] = (() => {
    const by = new Map<string, { key: string; label: string; tone: string; items: any[] }>();
    const add = (key: string, label: string, p: any, order = 999) => {
      if (!by.has(key)) by.set(key, { key, label, tone: GROUP_TONES[(order === 999 ? by.size : order) % GROUP_TONES.length], items: [] });
      by.get(key)!.items.push(p);
    };
    if (groupBy === "stage") {
      // Projects with no stage sit in the first stage, as on the board.
      activeStages.forEach((x: any, i: number) => by.set(x.id, { key: x.id, label: x.name, tone: GROUP_TONES[i % GROUP_TONES.length], items: [] }));
      for (const p of list) { const g = by.get(p.stage_id) ?? (activeStages[0] ? by.get(activeStages[0].id) : null); if (g) g.items.push(p); else add("none", "No stage", p); }
    } else for (const p of list) {
      if (groupBy === "pm") add(p.pm_user_id ?? "none", p.pm_name ?? "No PM", p);
      else if (groupBy === "type") add(p.is_internal ? "internal" : `${p.type}${p.type === "hourly" ? p.billing_type : ""}`, p.is_internal ? "Internal (in-house)" : typeLabel(p), p);
      else add(p.client_id ?? "none", p.client_name ?? "No client", p);
    }
    const out = [...by.values()];
    for (const g of out) g.items.sort((a, b) => (b.week_minutes ?? 0) - (a.week_minutes ?? 0) || a.name.localeCompare(b.name));
    return groupBy === "stage" ? out : out.sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
  })();
  const PAGE = 25;
  const grid = "grid grid-cols-[minmax(0,2.4fr)_96px_minmax(0,1.1fr)_minmax(0,1fr)_88px_84px_96px_40px] items-center gap-3";
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[13px] font-semibold text-[var(--muted)]">Group by
          <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as any)} className="w-32" aria-label="Group by"><option value="stage">Stage</option><option value="pm">PM</option><option value="type">Type</option><option value="client">Client</option></Select>
        </label>
        <span className="ml-auto flex gap-2 text-[13px]">
          <button type="button" className="font-semibold text-[var(--brand)] hover:underline dark:text-white" onClick={() => setClosed({})}>Expand all</button>
          <button type="button" className="font-semibold text-[var(--brand)] hover:underline dark:text-white" onClick={() => setClosed(Object.fromEntries(groups.map((g) => [g.key, true])))}>Collapse all</button>
        </span>
      </div>
      {loading || stages.isLoading ? <ListSkeleton rows={6} /> : !list.length ? <Empty icon={<Briefcase />} title="No projects match">Change the filters or the search.</Empty> : (
        <div className="grid gap-4">
          {groups.map((g) => {
            const open = !closed[g.key];
            const limit = shown[g.key] ?? PAGE;
            return (
              <section key={g.key} className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
                <button type="button" onClick={() => setClosed({ ...closed, [g.key]: open })} aria-expanded={open}
                  className="flex w-full items-center gap-2.5 px-4 py-3 text-left hover:bg-[var(--bg)]">
                  {open ? <ChevronDown className="size-4 text-[var(--muted)]" /> : <ChevronRight className="size-4 text-[var(--muted)]" />}
                  <span className="rounded-md px-2 py-0.5 text-[12.5px] font-bold uppercase tracking-[.04em] text-white" style={{ background: g.tone }}>{g.label}</span>
                  <span className="text-[13px] font-semibold text-[var(--muted)] tabnum">{g.items.length}</span>
                </button>
                {open && (
                  g.items.length === 0 ? <p className="border-t border-[var(--line)] px-11 py-3 text-[13px] text-[var(--muted)]">No projects here.</p> : (
                  <div className="border-t border-[var(--line)]">
                    <div className={cx(grid, "hidden px-4 py-2 text-[11.5px] font-semibold uppercase tracking-[.05em] text-[var(--muted)] lg:grid")} style={{ borderLeft: `3px solid ${g.tone}` }}>
                      <span className="pl-6">Project</span><span>Team</span><span>Type</span><span>Hours</span><span className="text-right">Last 7 days</span><span className="text-right">Open tasks</span><span>Status</span><span />
                    </div>
                    {g.items.slice(0, limit).map((p) => (
                      <div key={p.id} role="link" tabIndex={0} onClick={() => onOpen(p)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(p); }}
                        className={cx(grid, "cursor-pointer border-t border-[var(--line)] px-4 py-2.5 text-[13px] hover:bg-[var(--bg)] focus:bg-[var(--bg)] focus:outline-none")} style={{ borderLeft: `3px solid ${g.tone}` }}>
                        <span className="flex min-w-0 items-center gap-2.5 pl-1">
                          <span className="size-2 shrink-0 rounded-full" style={{ background: g.tone }} />
                          <span className="min-w-0"><span className="block truncate font-semibold" title={p.name}>{p.name}</span><span className="block truncate text-[12px] text-[var(--muted)]">{[p.code, p.client_name].filter(Boolean).join(" · ")}</span></span>
                        </span>
                        <span className="flex -space-x-1.5">{[...(p.pms ?? []), ...(p.tls ?? [])].slice(0, 3).map((m: any) => <span key={m.id} title={m.name} className="rounded-full ring-2 ring-[var(--card)]"><Avatar id={m.id} name={m.name} size={24} /></span>)}{!(p.pms?.length || p.tls?.length) && <span className="text-[12.5px] text-[var(--muted)]">—</span>}</span>
                        <span className="truncate text-[12.5px] text-[var(--muted)]" title={p.is_internal ? "Internal (in-house)" : typeLabel(p)}>{p.is_internal ? "Internal" : p.type === "fixed" ? "Fixed price" : p.type === "retainer" ? "Retainer" : p.billing_type === "prepaid" ? "Hourly, prepaid" : "Hourly"}{moneyOn && !p.is_internal && p.type === "hourly" ? ` · ${pmoney(p, p.hourly_rate_minor)}/h` : ""}</span>
                        <span className="min-w-0">{p.line_count || p.cap_minutes ? <CapBar used={p.logged_minutes} cap={p.cap_minutes} /> : <span className="tabnum">{hrs(p.logged_minutes)}</span>}</span>
                        <span className="text-right tabnum">{p.week_minutes ? hrs(p.week_minutes) : <span className="text-[var(--muted)]">—</span>}</span>
                        <span className="text-right tabnum">{p.open_tasks || <span className="text-[var(--muted)]">—</span>}</span>
                        <span><Pill status={p.status} /></span>
                        <span onClick={(e) => e.stopPropagation()} className="flex justify-end">
                          {canEdit && <Link to={`/projects/${p.id}/edit`} title="Edit project" aria-label={`Edit ${p.name}`} className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--card)] hover:text-[var(--brand)]"><Pencil className="size-4" /></Link>}
                        </span>
                      </div>
                    ))}
                    {g.items.length > limit && (
                      <button type="button" onClick={() => setShown({ ...shown, [g.key]: limit + 50 })} className="w-full border-t border-[var(--line)] px-4 py-2.5 text-left text-[13px] font-semibold text-[var(--brand)] hover:bg-[var(--bg)] dark:text-white" style={{ borderLeft: `3px solid ${g.tone}` }}>
                        Show {Math.min(50, g.items.length - limit)} more of {g.items.length - limit}
                      </button>
                    )}
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

/** The project's Hours and payments, Invoices, Tracking and Profit tabs are hidden for now. */
const HIDDEN_TABS = true;

export function ProjectDetail() {
  const { id } = useParams();
  const { can, money: homeMoney, me, has } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const askedTab = params.get("tab") ?? "overview";
  const tab = HIDDEN_TABS && ["billing", "invoices", "about", "costs"].includes(askedTab) ? "overview" : askedTab;
  const setTab = (t: string) => setParams({ tab: t });
  const [modal, setModal] = useState<null | "extra" | "line" | "team" | "settings" | "edit">(null);
  const [err, setErr] = useState<unknown>(null);
  const q = useQuery({ queryKey: ["project", id], queryFn: () => get(`/projects/${id}`) });
  if (q.isLoading) return <Spinner page />;
  if (!q.data) return <Empty icon={<Briefcase />} title="Project not found" />;
  const p = q.data;
  const money = (m: number | null | undefined) => (p.currency ? (m == null && !can("money.view") ? "—" : formatMoney(m ?? 0, p.currency)) : homeMoney(m));
  const refresh = () => {
    for (const k of [["project", id], ["projects"], ["invoices"], ["assignments"], ["activity", p.id], ["project-files", p.id]]) qc.invalidateQueries({ queryKey: k });
  };
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); refresh(); } catch (e) { setErr(e); } };
  const r = p.remaining;
  const billing = can("projects.billing") && has("projects_billing");
  const moneyOn = can("money.view");
  const meId = me!.user.id;
  const amTl = p.members.some((m: any) => m.id === meId && m.role === "tl");
  const amPm = can("projects.manage") || p.pm_user_id === meId || !!p.amPm;
  const canTeam = amPm || amTl;
  const tls = p.members.filter((m: any) => m.role === "tl");
  const pms = p.members.filter((m: any) => m.role === "pm" || m.id === p.pm_user_id);
  const cat = (k: string) => p.byActivity.filter((a: any) => a.category === k).reduce((x: number, a: any) => x + a.minutes, 0);
  const openTasks = p.tasks.filter((t: any) => t.status !== "done").length;

  return (
    <>
      <Link to="/projects" className="mb-3 inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--text)]"><ArrowLeft className="size-3.5" />Projects</Link>
      <ErrorNote error={err} />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0">
      {/* Project header: one compact row. Status, stage, people, hours and details live in the sidebar beside the work. */}
      <section className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl font-display text-[13.5px] font-bold text-white" style={{ background: toneFor(p.client_name ?? p.name) }}>
            {(p.code || p.name).replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase()}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-[16px] font-bold leading-tight tracking-[-0.02em]" title={p.name}>{p.name}</h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-[var(--muted)]">
              <Link to={`/clients/${p.client_id}`} className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)] hover:underline"><Building2 className="size-3.5 text-[var(--muted)]" />{p.client_name}</Link>
              <span>·</span><span>{p.is_internal ? "Internal project" : typeLabel(p)}</span>
              {p.code && <span className="rounded-md bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[12px] ring-1 ring-[var(--line)]">{p.code}</span>}
              <span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-[.03em] text-white" style={{ background: STATUS_TONES[p.status] ?? "#64748b" }}>{p.status.replace(/_/g, " ")}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can("projects.manage", "projects.billing") && <LinkButton size="sm" variant="secondary" to={`/projects/${p.id}/edit`}><Pencil />Edit</LinkButton>}
          {billing && can("invoices.manage") && p.type === "retainer" && <Button size="sm" variant="secondary" onClick={() => run(async () => { const x = await post(`/projects/${p.id}/retainer-invoice`); toast(`Invoice ${x.number} created`); }, "Retainer invoice ready")}>Create invoice</Button>}
        </div>
      </section>

      <ProjectProperties p={p} money={money} moneyOn={moneyOn} amPm={amPm} canTeam={canTeam} canStatus={can("projects.manage")} pms={pms} tls={tls} openTasks={openTasks}
        onTeam={() => setModal("team")} onTab={setTab} onStatus={(x) => run(() => post(`/projects/${p.id}/status`, { status: x }), "Status changed")} refresh={refresh} />

      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "overview", label: "Overview" }, { id: "tasks", label: "Tasks", count: openTasks },
        { id: "team", label: "Team", count: p.members.length }, { id: "files", label: "Files", count: p.fileCount }, { id: "description", label: "Description" },
        // Hidden for now: Hours and payments, Invoices, Tracking and Profit (set HIDDEN_TABS to false to bring them back).
        { id: "billing", label: "Hours and payments", hide: HIDDEN_TABS }, { id: "invoices", label: "Invoices", count: p.invoices.length, hide: HIDDEN_TABS || !(can("invoices.view") && has("projects_billing")) },
        { id: "about", label: "Tracking", hide: HIDDEN_TABS }, { id: "costs", label: "Profit", hide: HIDDEN_TABS || !moneyOn },
        { id: "notes", label: "Notes" },
      ]} />

      {tab === "overview" && (
        <div className="grid gap-5">
          {p.description && (
            <Card title="Description" actions={<button onClick={() => setTab("description")} className="text-[13px] font-semibold text-[var(--brand)] hover:underline dark:text-white">Open</button>}>
              <div className="max-h-40 overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]"><TaggedText text={p.description} projectId={p.id} /></div>
            </Card>
          )}
          {!p.is_internal && <ProjectOnboarding project={p} canEdit={amPm || p.sales_user_id === meId || can("clients.manage")} onChange={refresh} />}
          <ProjectHours project={p} />
        </div>
      )}

      {tab === "description" && <ProjectDescription project={p} onChange={refresh} canEdit={amPm} />}
      {tab === "files" && <ProjectFiles project={p} onChange={refresh} />}

      {tab === "team" && (
        <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
          <ProjectPeople project={p} onChange={refresh} />
          <Card title="Everyone on the project" sub="PMs assign Team Leads; each TL assigns the employees who log hours."
            actions={canTeam && <Button size="sm" variant="secondary" onClick={() => setModal("team")}><Users />Edit in bulk</Button>}>
            <DataTable rows={p.members} rowKey={(m: any) => m.id} rowHref={(m: any) => `/people/${m.id}`} search={false} pageSize={100}
              columns={[
                { key: "n", header: "Person", cell: (m: any) => <Person id={m.id} name={m.name} hasPhoto={m.has_photo} sub={[m.employee_code, m.designation].filter(Boolean).join(" · ")} />, sort: (m: any) => m.name },
                { key: "r", header: "Role", cell: (m: any) => (m.role === "pm" || m.id === p.pm_user_id ? (m.id === p.pm_user_id && pms.length > 1 ? "Project Manager (main)" : "Project Manager") : m.role === "tl" ? "Team Lead" : "Employee"), sort: (m: any) => ({ pm: 0, tl: 1, member: 2 } as any)[m.role] },
                { key: "t", header: "Team", cell: (m: any) => m.team_name ?? "—" },
                { key: "h", header: "Hours", cell: (m: any) => hrs(m.logged_minutes), sort: (m: any) => m.logged_minutes, align: "right" },
                { key: "l", header: "Last worked", cell: (m: any) => fmtDate(m.last_on), sort: (m: any) => m.last_on ?? "" },
                { key: "a", header: "Added", cell: (m: any) => <span className="text-[13px]">{fmtDate(m.assigned_at)}{m.assigned_by_name && <span className="text-[var(--muted)]"> by {m.assigned_by_name}</span>}</span> },
              ]} />
          </Card>
          <RoleHistory projectId={p.id} />
        </div>
      )}

      {tab === "billing" && (
        <Card title="Billing lines" actions={billing ? <Button size="sm" variant="secondary" onClick={() => setModal("line")}><Plus />Add billing line</Button> : undefined}>
          <p className="mb-3 text-[13px] text-[var(--muted)]">Each line is what the client agreed: these hours{moneyOn ? ", for this amount" : ""}, by this date. Approved hours fill the lines in order. Lines at 0 are non-billable.</p>
          <Table head={["Line", "Hours", "Used", ...(moneyOn ? ["Amount", "Invoice"] : []), "Date", "Kind", ""]} empty="No billing lines yet.">
            {p.billingLines.map((l: any) => (
              <tr key={l.id}>
                <td className="font-semibold">{l.label}</td><td className="tabnum">{hrs(l.minutes)}</td>
                <td className="min-w-36"><CapBar used={l.used_minutes} cap={l.minutes} /></td>
                {moneyOn && <td className="tabnum">{l.amount_minor ? money(l.amount_minor) : <Pill status="draft">Non-billable</Pill>}</td>}
                {moneyOn && <td>{l.invoice_id ? <Link to={`/invoices/${l.invoice_id}`} className="font-semibold hover:underline">{l.invoice_number}</Link> : l.amount_minor ? (p.invoice_mode === "manual" && can("invoices.manage") ? <Button size="sm" variant="secondary" onClick={() => run(() => post(`/billing-lines/${l.id}/invoice`), "Invoice created")}>Create invoice</Button> : <span className="text-[var(--muted)]">Not yet</span>) : "—"} {l.invoice_status && <Pill status={l.invoice_status} />}</td>}
                <td className="whitespace-nowrap">{fmtDate(l.due_date)}</td><td>{l.kind === "extra" ? "Extra" : "Plan"}</td>
                <td className="text-right">{billing && !l.invoice_id && !l.used_minutes && <Button size="sm" variant="ghost" onClick={() => run(() => del(`/billing-lines/${l.id}`), "Line removed")}>Remove</Button>}</td>
              </tr>
            ))}
          </Table>
          {can("invoices.manage") && has("projects_billing") && <Button className="mt-4" size="sm" variant="secondary" onClick={() => run(async () => { const x = await post(`/projects/${p.id}/run-billing`); toast(`${x.invoices.length} invoice(s) created`); }, "Checked for invoices due today")}>Create invoices due today</Button>}
        </Card>
      )}

      {tab === "tasks" && <TaskBoard project={p} onChange={refresh} />}
      {(tab === "notes" || tab === "activity") && <ProjectNotes project={p} />}
      {tab === "about" && <ProjectAbout project={p} onChange={refresh} />}

      {tab === "invoices" && (
        <Card title="Invoices" actions={can("invoices.manage") ? <LinkButton size="sm" to={`/invoices/new?projectId=${p.id}`}><Plus />New invoice</LinkButton> : undefined}>
          <Table head={["Number", "Kind", "Date", "Due", ...(moneyOn ? ["Total", "Paid"] : []), "Status"]} empty="No invoices yet.">
            {p.invoices.map((i: any) => (
              <tr key={i.id}><td><Link className="font-semibold hover:underline" to={`/invoices/${i.id}`}>{i.number}</Link></td><td className="capitalize">{i.kind}</td><td>{fmtDate(i.issue_date)}</td><td>{fmtDate(i.due_date)}</td>
                {moneyOn && <><td className="tabnum">{money(i.total_minor)}</td><td className="tabnum">{money(i.paid_minor)}</td></>}<td><Pill status={i.status} /></td></tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "costs" && <Costs project={p} onChange={refresh} />}

      </div>
      <ProjectCommentsPanel project={p} />
      </div>

      <ExtraHoursModal open={modal === "extra"} onClose={() => setModal(null)} projectId={p.id} currency={me!.settings.locale.currency} onDone={refresh} />
      <LineModal open={modal === "line"} onClose={() => setModal(null)} projectId={p.id} currency={me!.settings.locale.currency} onDone={refresh} />
      <TeamDrawer open={modal === "team"} onClose={() => setModal(null)} project={p} onDone={refresh} canSetTl={can("projects.assign")} />
      <BillingSettingsModal open={modal === "settings"} onClose={() => setModal(null)} project={p} currency={me!.settings.locale.currency} onDone={refresh} />
      <ProjectEditDrawer open={modal === "edit"} onClose={() => setModal(null)} project={p} onDone={refresh} />
    </>
  );
}

/** PM, Team Leads and members. A TL can only change members. */
export function TeamDrawer({ open, onClose, project: p, onDone, canSetTl }: { open: boolean; onClose: () => void; project: any; onDone: () => void; canSetTl: boolean }) {
  const users = useUsers(open);
  const { can } = useSession();
  const act = useAction();
  const [f, setF] = useState<any>(null);
  const canSetPm = can("projects.assign");
  // From the project page members carry a role; from the assignments page they come as separate pms/tls/members lists.
  const v = f ?? (p.tls ? {
    pmIds: (p.pms?.length ? p.pms.map((x: any) => x.id) : p.pm_user_id ? [p.pm_user_id] : []), tlIds: p.tls.map((t: any) => t.id), memberIds: p.members.map((m: any) => m.id), leadUserId: p.lead_user_id ?? null,
  } : {
    pmIds: p.members.filter((m: any) => m.role === "pm" || m.id === p.pm_user_id).map((m: any) => m.id),
    tlIds: p.members.filter((m: any) => m.role === "tl").map((m: any) => m.id),
    memberIds: p.members.filter((m: any) => m.role === "member" && m.id !== p.pm_user_id && m.id !== p.lead_user_id).map((m: any) => m.id),
    leadUserId: p.lead_user_id ?? null,
  });
  const lead: string | null = v.leadUserId ?? null;
  const close = () => { setF(null); act.setErr(null); onClose(); };
  // Pickers list active people, plus anyone already on the project who has since been deactivated (shown as such),
  // so a deactivated PM or TL doesn't look like an empty field.
  const onProject = new Set<string>([...v.pmIds, ...v.tlIds, ...v.memberIds, ...(lead ? [lead] : [])]);
  const people = [...userOpts(users.data), ...(users.data ?? []).filter((u: any) => u.status === "disabled" && onProject.has(u.id)).map((u: any) => ({ value: u.id, label: `${u.name} (deactivated)` }))];
  const name = (i: string) => people.find((o) => o.value === i)?.label;
  return (
    <Drawer open={open} onClose={close} title={`Team for ${p.name}`}
      footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button busy={!!act.busy} onClick={async () => {
        const body: any = { memberIds: v.memberIds };
        if (canSetPm && lead !== (p.lead_user_id ?? null)) body.leadUserId = lead;
        if (canSetTl) body.tlIds = v.tlIds;
        if (canSetPm) body.pmIds = v.pmIds;
        if (await act.run(() => put(`/projects/${p.id}/members`, body), "Team saved")) { onDone(); close(); }
      }}>Save team</Button></>}>
      <div className="grid gap-5">
        <Field label="Project Managers" info="Plan the work and assign Team Leads. The first one is the main PM." hint={!canSetPm ? "Admin, Billing Manager or Sales assign Project Managers." : undefined}>
          {canSetPm ? <MultiSelect value={v.pmIds} onChange={(x) => setF({ ...v, pmIds: x, tlIds: v.tlIds.filter((t: string) => !x.includes(t)), memberIds: v.memberIds.filter((t: string) => !x.includes(t)) })} options={people} placeholder="Add a Project Manager" />
            : <div className="text-[13.5px]">{v.pmIds.map(name).join(", ") || "None"}</div>}
        </Field>
        <Field label="Team Leads" info="Assign members and approve their sheets for this project." hint={!canSetTl ? "Admin, Billing Manager or Sales assign Team Leads." : undefined}>
          {canSetTl ? <MultiSelect value={v.tlIds} onChange={(x) => setF({ ...v, tlIds: x, memberIds: v.memberIds.filter((t: string) => !x.includes(t)) })} options={people.filter((o) => !v.pmIds.includes(o.value))} placeholder="Add a Team Lead" />
            : <div className="text-[13.5px]">{v.tlIds.map(name).join(", ") || "None"}</div>}
        </Field>
        <Field label="Project Lead" info="The person who leads the work on this project day to day. Anyone can be it, often an employee who also logs hours here." hint={!canSetPm ? "Admin, Billing Manager, Sales or the project's PMs choose the Project Lead." : "They're added to the project, so they can log hours on it."}>
          {canSetPm ? <Combobox value={lead} onChange={(x) => setF({ ...v, leadUserId: x ?? null,
            // The previous lead stays on the project as an employee; the new one moves out of the employee list.
            memberIds: [...new Set([...v.memberIds, ...(lead && lead !== x && !v.pmIds.includes(lead) && !v.tlIds.includes(lead) ? [lead] : [])])].filter((m: string) => m !== x) })} options={people} placeholder="Choose a Project Lead" clearable />
            : <div className="text-[13.5px]">{lead ? name(lead) : "None"}</div>}
        </Field>
        <Field label="Employees" hint="They can log hours on this project."><MultiSelect value={v.memberIds} onChange={(x) => setF({ ...v, memberIds: x })} options={people.filter((o) => !v.tlIds.includes(o.value) && !v.pmIds.includes(o.value))} placeholder="Search and add people" /></Field>
        <ErrorNote error={act.err} />
      </div>
    </Drawer>
  );
}

function ProjectEditDrawer({ open, onClose, project: p, onDone }: { open: boolean; onClose: () => void; project: any; onDone: () => void }) {
  const users = useUsers(open);
  const act = useAction();
  const [f, setF] = useState<any>(null);
  const [tag, setTag] = useState("");
  const v = f ?? { name: p.name, code: p.code ?? "", description: p.description ?? "", startDate: p.start_date ?? "", deliveryDate: p.delivery_date ?? "", salesUserId: p.sales_user_id ?? null,
    estimatorUserId: p.estimator_user_id ?? null, callerUserId: p.caller_user_id ?? null, tags: p.tags ?? [], isInternal: !!p.is_internal, serviceIds: p.service_ids ?? [] };
  const close = () => { setF(null); act.setErr(null); onClose(); };
  const people = userOpts(users.data);
  return (
    <Drawer open={open} onClose={close} title={`Edit ${p.name}`}
      footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button busy={!!act.busy} disabled={!v.name} onClick={async () => { if (await act.run(() => put(`/projects/${p.id}`, { ...v, startDate: v.startDate || null, deliveryDate: v.deliveryDate || null }), "Project saved")) { onDone(); close(); } }}>Save</Button></>}>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
          <Field label="Project name" required><Input value={v.name} onChange={(e) => setF({ ...v, name: e.target.value })} /></Field>
          <Field label="Code"><Input value={v.code} onChange={(e) => setF({ ...v, code: e.target.value })} /></Field>
        </div>
        <Field label="Description"><Textarea mention={p.id} value={v.description} onChange={(e) => setF({ ...v, description: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date"><Input type="date" value={v.startDate} onChange={(e) => setF({ ...v, startDate: e.target.value })} /></Field>
          <Field label="Delivery date"><Input type="date" value={v.deliveryDate} onChange={(e) => setF({ ...v, deliveryDate: e.target.value })} /></Field>
          <Field label="Sales person"><Combobox value={v.salesUserId} onChange={(x) => setF({ ...v, salesUserId: x })} options={people} /></Field>
          <Field label="Estimated by" info="Who estimated the hours or price."><Combobox value={v.estimatorUserId} onChange={(x) => setF({ ...v, estimatorUserId: x })} options={people} /></Field>
          <Field label="Call person" info="Who handled the pre-sales calls."><Combobox value={v.callerUserId} onChange={(x) => setF({ ...v, callerUserId: x })} options={people} /></Field>
        </div>
        <Field label="Services"><ServicePicker value={v.serviceIds} onChange={(x) => setF({ ...v, serviceIds: x })} /></Field>
        <Field label="Tags" hint="Press Enter to add a tag.">
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--line)] p-1.5">
            {v.tags.map((t: string) => <span key={t} className="inline-flex items-center gap-1 rounded-md bg-black/5 px-2 py-0.5 text-[13px] dark:bg-white/10">#{t}<button aria-label={`Remove ${t}`} onClick={() => setF({ ...v, tags: v.tags.filter((x: string) => x !== t) })}>×</button></span>)}
            <input value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && tag.trim()) { e.preventDefault(); setF({ ...v, tags: [...new Set([...v.tags, tag.trim().toLowerCase()])] }); setTag(""); } }} className="min-w-24 flex-1 bg-transparent px-1 text-[13.5px] outline-none" placeholder="e.g. shopify" />
          </div>
        </Field>
        <Checkbox label="Internal project" hint="Company work (training, hiring, meetings). Its hours count as in-house, never billable." checked={v.isInternal} onChange={(x) => setF({ ...v, isInternal: x })} />
        <ErrorNote error={act.err} />
      </div>
    </Drawer>
  );
}

const COLS = [{ id: "todo", label: "To do" }, { id: "in_progress", label: "In progress" }, { id: "review", label: "In review" }, { id: "done", label: "Done" }];
/** Tasks as a board (drag-free: change the status from the card) or a list, with details, assignee, priority and due date. */
function TaskBoard({ project, onChange }: { project: any; onChange: () => void }) {
  const { can, me } = useSession();
  const [view, setView] = useState<"board" | "list">("board");
  const [open, setOpen] = useState<any | null>(null);
  const [who, setWho] = useState("");
  const tasks = project.tasks.filter((t: any) => !who || (t.assignees ?? []).some((a: any) => a.id === (who === "me" ? me!.user.id : who)));
  const canAdd = can("tasks.manage") || can("projects.manage") || project.pm_user_id === me!.user.id;
  const budget = useQuery({ queryKey: ["task-budget", project.id], queryFn: () => get<any>(`/projects/${project.id}/task-budget`) });
  const [extra, setExtra] = useState(false);
  const qc = useQueryClient();
  const b = budget.data;
  return (
    <>
      {b && b.cap !== null && (
        <section className="mb-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[13.5px] font-bold">Hours split into tasks</h3>
              <p className="text-[12.5px] text-[var(--muted)]">Each task gets part of the project's {hrs(b.cap)}. People can only log a task's hours up to what it was given.</p>
            </div>

          </div>
          <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-black/[.06] dark:bg-white/10">
            <span className="h-full bg-[var(--series-1)]" style={{ width: `${Math.min(100, (b.allocated / Math.max(1, b.cap)) * 100)}%` }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
            <span><span className="text-[var(--muted)]">Project hours </span><b className="tabnum">{hrs(b.cap)}</b></span>
            <span><span className="inline-block size-2 rounded-full bg-[var(--series-1)] align-middle" /> <span className="text-[var(--muted)]">Given to tasks </span><b className="tabnum">{hrs(b.allocated)}</b></span>
            <span><span className="text-[var(--muted)]">Left to give out </span><b className={cx("tabnum", !b.available && "text-[#b4441f]")}>{hrs(b.available)}</b></span>
            <span><span className="text-[var(--muted)]">Logged so far </span><b className="tabnum">{hrs(b.logged)}</b></span>
          </div>
        </section>
      )}
      {b?.source === "budget"
        ? <BudgetHoursModal open={extra} onClose={() => setExtra(false)} projectId={project.id} budget={b} onDone={() => { qc.invalidateQueries({ queryKey: ["task-budget"] }); onChange(); }} />
        : <ExtraHoursModal open={extra} onClose={() => setExtra(false)} projectId={project.id} currency={me!.settings.locale.currency} onDone={() => { qc.invalidateQueries({ queryKey: ["task-budget", project.id] }); onChange(); }} />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Segmented<"board" | "list"> value={view} onChange={setView} options={[{ id: "board", label: <span className="inline-flex items-center gap-1.5"><LayoutGrid className="size-3.5" />Board</span> }, { id: "list", label: <span className="inline-flex items-center gap-1.5"><List className="size-3.5" />List</span> }]} />
          <Select value={who} onChange={(e) => setWho(e.target.value)} className="h-9 w-44" aria-label="Assignee"><option value="">Everyone's tasks</option><option value="me">My tasks</option>{project.members.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
        </div>
        {canAdd && <Button size="sm" onClick={() => setOpen({})}><Plus />New task</Button>}
      </div>
      {view === "board" ? (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLS.map((c, ci) => {
            const list = tasks.filter((t: any) => t.status === c.id);
            const tone = ["#64748b", "#2563eb", "#ea580c", "#16a34a"][ci] ?? "#64748b";
            return (
              <div key={c.id} className="rounded-xl bg-black/[.03] p-2.5 dark:bg-white/5">
                <div className="mb-2.5 flex items-center justify-between px-1">
                  <span className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-[.04em] text-white" style={{ background: tone }}>{c.label}</span>
                  <span className="text-[12px] font-semibold text-[var(--muted)] tabnum">{list.length}</span>
                </div>
                {/* Long columns scroll on their own, so the page doesn't run on. */}
                <div className="scrollbar-thin -mr-1 grid max-h-[560px] gap-2 overflow-y-auto pr-1">
                  {list.map((t: any) => (
                    <button key={t.id} onClick={() => setOpen(t)} className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2.5 text-left shadow-sm hover:border-[var(--brand)]/50">
                      <div className={cx("line-clamp-2 text-[13px] font-semibold leading-snug", t.status === "done" && "text-[var(--muted)] line-through")}>{t.title}</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--muted)]">
                        <Pill status={t.priority}>{t.priority}</Pill>
                        <span>{(t.assignees ?? []).length ? t.assignees.map((a: any) => a.name).join(", ") : "Unassigned"}</span>
                        {t.due_date && <span className={cx("inline-flex items-center gap-1", t.status !== "done" && t.due_date < new Date().toISOString().slice(0, 10) && "font-semibold text-[#9c3a19]")}><CalendarClock className="size-3" />{fmtDate(t.due_date, { day: "numeric", month: "short" })}</span>}
                        {!t.estimated_minutes && t.logged_minutes > 0 && <span>{hrs(t.logged_minutes)} logged</span>}
                        {t.log_count > 0 && <span>{t.log_count} sheet notes</span>}
                        {t.comment_count > 0 && <span>{t.comment_count} comments</span>}
                      </div>
                      {t.estimated_minutes > 0 && (
                        <div className="mt-2.5">
                          <div className="flex justify-between text-[11.5px] text-[var(--muted)] tabnum"><span>{hrs(t.logged_minutes)} of {hrs(t.estimated_minutes)}</span><span className={cx(t.logged_minutes >= t.estimated_minutes && "font-semibold text-[#b4441f]")}>{t.logged_minutes >= t.estimated_minutes ? "No hours left" : `${hrs(t.estimated_minutes - t.logged_minutes)} left`}</span></div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/[.07] dark:bg-white/10"><div className={cx("h-full rounded-full", t.logged_minutes >= t.estimated_minutes ? "bg-[#b4441f]" : t.logged_minutes >= t.estimated_minutes * 0.8 ? "bg-[#e08a1e]" : "bg-[var(--series-1)]")} style={{ width: `${Math.min(100, (t.logged_minutes / t.estimated_minutes) * 100)}%` }} /></div>
                        </div>
                      )}
                    </button>
                  ))}
                  {!list.length && <p className="px-1 py-4 text-center text-[12.5px] text-[var(--muted)]">Nothing here</p>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <DataTable rows={tasks} rowKey={(t: any) => t.id} onRowClick={setOpen} searchPlaceholder="Search tasks" pageSize={50}
          columns={[
            { key: "t", header: "Task", cell: (t: any) => <span className="font-semibold">{t.title}</span>, sort: (t: any) => t.title, text: (t: any) => `${t.title} ${t.description}` },
            { key: "a", header: "Assignees", cell: (t: any) => (t.assignees ?? []).map((a: any) => a.name).join(", ") || "—", sort: (t: any) => (t.assignees ?? []).map((a: any) => a.name).join(", "), text: (t: any) => (t.assignees ?? []).map((a: any) => a.name).join(", ") },
            { key: "p", header: "Priority", cell: (t: any) => <Pill status={t.priority}>{t.priority}</Pill>, sort: (t: any) => ({ high: 0, medium: 1, low: 2 } as any)[t.priority] },
            { key: "d", header: "Due", cell: (t: any) => fmtDate(t.due_date), sort: (t: any) => t.due_date ?? "9" },
            { key: "e", header: "Hours given", cell: (t: any) => hrs(t.estimated_minutes), align: "right", sort: (t: any) => t.estimated_minutes ?? 0 },
            { key: "h", header: "Logged", cell: (t: any) => hrs(t.logged_minutes), align: "right", sort: (t: any) => t.logged_minutes },
            { key: "l", header: "Left", cell: (t: any) => (t.estimated_minutes ? <span className={cx(t.logged_minutes >= t.estimated_minutes && "font-semibold text-[#b4441f]")}>{hrs(Math.max(0, t.estimated_minutes - t.logged_minutes))}</span> : "—"), align: "right", sort: (t: any) => (t.estimated_minutes ?? 0) - t.logged_minutes },
            { key: "s", header: "Status", cell: (t: any) => <Pill status={t.status} />, sort: (t: any) => t.status },
          ]} />
      )}
      <TaskDrawer task={open} project={project} onClose={() => setOpen(null)} onDone={onChange} />
    </>
  );
}
function TaskDrawer({ task, project, onClose, onDone }: { task: any; project: any; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const confirm = useConfirm();
  const { can, me } = useSession();
  const qc = useQueryClient();
  const budget = useQuery({ queryKey: ["task-budget", project.id, task?.id ?? "new"], queryFn: () => get<any>(`/projects/${project.id}/task-budget${task?.id ? `?exclude=${task.id}` : ""}`), enabled: !!task });
  const [extra, setExtra] = useState(false);
  const isNew = task && !task.id;
  const [f, setF] = useState<any>(null);
  const v = f ?? { title: task?.title ?? "", description: task?.description ?? "", assigneeIds: (task?.assignees ?? []).map((a: any) => a.id), status: task?.status ?? "todo", priority: task?.priority ?? "medium", dueDate: task?.due_date ?? "", estimatedMinutes: task?.estimated_minutes ?? null, links: task?.links ?? [] };
  const close = () => { setF(null); act.setErr(null); onClose(); };
  return (
    <Drawer open={!!task} onClose={close} title={isNew ? "New task" : "Task"} width="max-w-2xl"
      footer={<>
        {task?.id && (can("tasks.manage") || can("projects.manage")) && <Button variant="ghost" className="mr-auto text-[#9c3a19]" onClick={async () => { if (await confirm({ title: "Delete this task?", danger: true, confirm: "Delete" }) !== false && await act.run(() => del(`/tasks/${task.id}`), "Task deleted")) { onDone(); close(); } }}>Delete</Button>}
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button busy={!!act.busy} disabled={!v.title} onClick={async () => { const body = { ...v, dueDate: v.dueDate || null }; if (await act.run(() => (isNew ? post(`/projects/${project.id}/tasks`, body) : put(`/tasks/${task.id}`, body)), "Task saved")) { qc.invalidateQueries({ queryKey: ["task-budget", project.id] }); onDone(); close(); } }}>Save task</Button>
      </>}>
      <div className="grid gap-4">
        <Field label="Task" required><Input value={v.title} onChange={(e) => setF({ ...v, title: e.target.value })} placeholder="What needs doing" /></Field>
        <Field label="Details"><Textarea mention={project.id} value={v.description} onChange={(e) => setF({ ...v, description: e.target.value })} className="min-h-32" placeholder="Steps, acceptance criteria, links" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Assignees"><MultiSelect value={v.assigneeIds} onChange={(x) => setF({ ...v, assigneeIds: x })} options={project.members.map((m: any) => ({ value: m.id, label: m.name }))} placeholder="Add people" /></Field>
          <Field label="Priority"><Choose value={v.priority} onChange={(x) => setF({ ...v, priority: x })} options={[["high", "High"], ["medium", "Medium"], ["low", "Low"]]} /></Field>
          <Field label="Due date"><Input type="date" value={v.dueDate} onChange={(e) => setF({ ...v, dueDate: e.target.value })} /></Field>
          <Field label="Hours for this task" required={budget.data?.cap != null}
            hint={budget.data?.cap != null ? `${hrs(budget.data.available)} of the project's ${hrs(budget.data.cap)} left to give out` : undefined}>
            <HoursInput value={v.estimatedMinutes} onChange={(m) => setF({ ...v, estimatedMinutes: m })} />
          </Field>
          {task?.id && <Field label="Logged so far"><div className="flex h-10 items-center text-[13.5px] font-semibold tabnum">{hrs(task.logged_minutes)}{task.estimated_minutes ? <span className="ml-1 font-normal text-[var(--muted)]">of {hrs(task.estimated_minutes)}</span> : null}</div></Field>}
        </div>
        {budget.data?.cap != null && (!budget.data.available || (v.estimatedMinutes ?? 0) > budget.data.available) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0a531]/50 bg-[#fdf3e1] px-4 py-3 text-[13px] text-[#6b4100] dark:bg-[#7d4c00]/20 dark:text-[#f5c879]">
            <span>{!budget.data.available ? <><b>Hours balance is 0.</b> All of the project's {hrs(budget.data.cap)} is given to tasks already.</> : <><b>Only {hrs(budget.data.available)} left</b> to give out; this task needs {hrs((v.estimatedMinutes ?? 0) - budget.data.available)} more.</>}</span>
            {budget.data.canAddHours ? <LinkButton size="sm" variant="secondary" to={`/projects/${project.id}/edit`}><Pencil />Add hours in Edit project</LinkButton> : <span className="text-[12.5px]">{budget.data.source === "budget" ? "Ask the project's PM to add hours." : "Ask the Billing Manager to add extra hours."}</span>}
          </div>
        )}
        {budget.data?.source === "budget" ? (
          <BudgetHoursModal open={extra} onClose={() => setExtra(false)} projectId={project.id} budget={budget.data} reason={v.title ? `For task: ${v.title}` : ""}
            minutes={Math.max(60, (v.estimatedMinutes ?? 0) - (budget.data.available ?? 0))}
            onDone={() => { qc.invalidateQueries({ queryKey: ["task-budget"] }); onDone(); }} />
        ) : (
        <ExtraHoursModal open={extra} onClose={() => setExtra(false)} projectId={project.id} currency={me!.settings.locale.currency} label={v.title ? `Extra hours: ${v.title}` : undefined}
          minutes={budget.data ? Math.max(60, (v.estimatedMinutes ?? 0) - (budget.data.available ?? 0)) : null}
          onDone={() => { qc.invalidateQueries({ queryKey: ["task-budget", project.id] }); onDone(); }} />
        )}
        <ErrorNote error={act.err} />
        {task?.id && (
          <div className="border-t border-[var(--line)] pt-4">
            <h3 className="text-[13.5px] font-bold">Task activity</h3>
            <p className="mb-3 text-[13px] text-[var(--muted)]">What people wrote on their sheets for this task, who approved them, changes and comments.</p>
            <ProjectActivityFeed project={project} taskId={task.id} />
          </div>
        )}
      </div>
    </Drawer>
  );
}

/** Hours for a project with no billing: the PM sets them once, then adds more when a task needs it. */
function BudgetHoursModal({ open, onClose, projectId, budget, onDone, minutes, reason }: { open: boolean; onClose: () => void; projectId: string; budget: any; onDone: () => void; minutes?: number; reason?: string }) {
  const toast = useToast();
  const first = budget?.cap == null;
  const [f, setF] = useState({ minutes: (minutes ?? null) as number | null, reason: reason ?? "" });
  useEffect(() => { if (open) setF({ minutes: minutes ?? null, reason: reason ?? "" }); }, [open, minutes, reason]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const after = (budget?.cap ?? 0) + (f.minutes ?? 0);
  return (
    <Modal open={open} onClose={onClose} title={first ? "Set project hours" : "Add hours"}>
      <p className="mb-4 text-sm text-[var(--muted)]">{first ? "How many hours the work on this project has in total. Tasks then share them out, each with its own cap." : `The project has ${hrs(budget?.cap)}; ${hrs(budget?.allocated)} is given to tasks. Add hours so new or bigger tasks fit.`}</p>
      <div className="grid gap-4">
        <Field label={first ? "Project hours" : "Hours to add"} required><HoursInput value={f.minutes} onChange={(m) => setF({ ...f, minutes: m })} /></Field>
        <Field label="Reason" hint="Shown in the project's activity"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={first ? "e.g. Estimate agreed with the client" : "e.g. New screens added to scope"} /></Field>
        {!first && !!f.minutes && <p className="text-[13px] text-[var(--muted)]">The project will have <b className="text-[var(--text)] tabnum">{hrs(after)}</b>, with <b className="text-[var(--text)] tabnum">{hrs(after - (budget?.allocated ?? 0))}</b> left to give to tasks.</p>}
        <ErrorNote error={err} />
        <Button busy={busy} disabled={!f.minutes} onClick={async () => {
          setBusy(true); setErr(null);
          try {
            await put(`/projects/${projectId}/task-budget`, first ? { minutes: f.minutes, reason: f.reason } : { addMinutes: f.minutes, reason: f.reason });
            toast(first ? "Project hours set" : "Hours added"); onDone(); onClose();
          } catch (e) { setErr(e); } finally { setBusy(false); }
        }}>{first ? "Set hours" : "Add hours"}</Button>
      </div>
    </Modal>
  );
}

function ExtraHoursModal({ open, onClose, projectId, currency, onDone, minutes, label }: { open: boolean; onClose: () => void; projectId: string; currency: string; onDone: () => void; minutes?: number | null; label?: string }) {
  const toast = useToast();
  const [f, setF] = useState({ label: label ?? "Extra hours", minutes: minutes ?? (null as number | null), amountMinor: 0 as number | null, paidNowMinor: null as number | null });
  useEffect(() => { if (open) setF((x) => ({ ...x, minutes: minutes ?? x.minutes, label: label ?? x.label })); }, [open, minutes, label]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title="Add extra hours">
      <p className="mb-4 text-sm text-[var(--muted)]">Leave the amount at 0 when the team needs more time at no charge (non-billable). Add an amount when the client pays for new work; eszy creates the invoice now.</p>
      <div className="grid gap-4">
        <Field label="Label"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Hours"><HoursInput value={f.minutes} onChange={(m) => setF({ ...f, minutes: m })} /></Field>
          <Field label="Amount" hint="0 = non-billable"><MoneyInput currency={currency} value={f.amountMinor} onChange={(m) => setF({ ...f, amountMinor: m })} /></Field>
        </div>
        {!!f.amountMinor && <Field label="Already received (optional)"><MoneyInput currency={currency} value={f.paidNowMinor} onChange={(m) => setF({ ...f, paidNowMinor: m })} /></Field>}
        <ErrorNote error={err} />
        <Button busy={busy} disabled={!f.minutes} onClick={async () => {
          setBusy(true); setErr(null);
          try { const r = await post(`/projects/${projectId}/extra-hours`, { label: f.label, minutes: f.minutes, amountMinor: f.amountMinor ?? 0, paidNowMinor: f.paidNowMinor ?? 0 }); toast(r.invoices.length ? `Hours added and invoice ${r.invoices[0].number} created` : "Non-billable hours added"); onDone(); onClose(); }
          catch (e) { setErr(e); } finally { setBusy(false); }
        }}>Add hours</Button>
      </div>
    </Modal>
  );
}

function LineModal({ open, onClose, projectId, currency, onDone }: { open: boolean; onClose: () => void; projectId: string; currency: string; onDone: () => void }) {
  const [f, setF] = useState({ label: "", minutes: null as number | null, amountMinor: null as number | null, dueDate: "" });
  const [err, setErr] = useState<unknown>(null);
  return (
    <Modal open={open} onClose={onClose} title="Add billing line">
      <div className="grid gap-4">
        <Field label="Label"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Next 50 hours" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Hours"><HoursInput value={f.minutes} onChange={(m) => setF({ ...f, minutes: m })} /></Field>
          <Field label="Amount"><MoneyInput currency={currency} value={f.amountMinor} onChange={(m) => setF({ ...f, amountMinor: m })} /></Field>
        </div>
        <Field label="Date" hint="Invoiced on this date. Blank = today."><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <ErrorNote error={err} />
        <Button disabled={!f.label || f.minutes == null} onClick={async () => { try { await post(`/projects/${projectId}/billing-lines`, { ...f, amountMinor: f.amountMinor ?? 0, dueDate: f.dueDate || null }); onDone(); onClose(); } catch (e) { setErr(e); } }}>Add line</Button>
      </div>
    </Modal>
  );
}

function BillingSettingsModal({ open, onClose, project: p, currency, onDone }: { open: boolean; onClose: () => void; project: any; currency: string; onDone: () => void }) {
  const [f, setF] = useState<any>(null);
  const v = f ?? { hourlyRateMinor: p.hourly_rate_minor, billingCapMinutes: p.billing_cap_minutes, billingPeriod: p.billing_period ?? "week", dueDays: p.due_days, dueSoonDays: p.due_soon_days, dueSoonClientEmail: p.due_soon_client_email, invoicing: p.invoicing };
  const [sch, setSch] = useState<ScheduleValue | null>(null);
  const schedule = sch ?? scheduleFromProject(p);
  const [err, setErr] = useState<unknown>(null);
  const recurring = p.type === "hourly" && v.invoicing === "recurring";
  return (
    <Modal open={open} onClose={() => { setF(null); setSch(null); onClose(); }} title="Billing settings" wide>
      <div className="grid gap-4">
        {p.type === "hourly" && <Field label="Hourly rate"><MoneyInput currency={currency} value={v.hourlyRateMinor} onChange={(m) => setF({ ...v, hourlyRateMinor: m })} /></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Billing cap"><HoursInput value={v.billingCapMinutes} onChange={(m) => setF({ ...v, billingCapMinutes: m })} /></Field>
          <Field label="Per"><Choose value={v.billingPeriod} onChange={(x) => setF({ ...v, billingPeriod: x })} options={[["week", "Week"], ["month", "Month"]]} /></Field>
          <Field label="Due days"><Input type="number" value={v.dueDays ?? ""} onChange={(e) => setF({ ...v, dueDays: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
          <Field label="Due soon (days before)" hint="Blank = company setting"><Input type="number" value={v.dueSoonDays ?? ""} onChange={(e) => setF({ ...v, dueSoonDays: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
        </div>
        {p.type === "hourly" && (
          <div className="rounded-2xl border border-[var(--line)] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="text-[13.5px] font-bold">Invoicing</h3><p className="text-[12.5px] text-[var(--muted)]">{p.billing_type === "prepaid" ? "Prepaid hours are invoiced at the start of each period." : "Approved hours are invoiced after each period."}</p></div>
              <div className="w-48"><Choose aria-label="Invoicing" value={v.invoicing} onChange={(x) => setF({ ...v, invoicing: x })} options={[["one_time", "One-time"], ["recurring", "Recurring"]]} /></div>
            </div>
            {recurring ? <InvoiceScheduleFields value={schedule} onChange={setSch} capPeriod={v.billingPeriod} prepaid={p.billing_type === "prepaid"} />
              : <p className="text-[13px] text-[var(--muted)]">{p.billing_type === "prepaid" ? "Invoices go out for each billing line on its date." : "One invoice for all approved hours when the project ends."} Switch to Recurring to invoice on a schedule.</p>}
          </div>
        )}
        <Field label="Client reminder email when due soon"><Choose value={v.dueSoonClientEmail === null ? "" : String(v.dueSoonClientEmail)} onChange={(x) => setF({ ...v, dueSoonClientEmail: x === "" ? null : x === "true" })} options={[["", "Use company setting"], ["true", "Send"], ["false", "Don't send"]]} /></Field>
        <ErrorNote error={err} />
        <Button onClick={async () => { setErr(null); try { const b: any = { ...v, ...(recurring ? scheduleBody(schedule) : { invoiceFrequency: null }) }; if (p.type !== "hourly") { delete b.hourlyRateMinor; delete b.invoicing; delete b.invoiceFrequency; } await put(`/projects/${p.id}`, b); onDone(); setF(null); setSch(null); onClose(); } catch (e) { setErr(e); } }}>Save</Button>
      </div>
    </Modal>
  );
}

function Costs({ project, onChange }: { project: any; onChange: () => void }) {
  const { money, me, can } = useSession();
  const rates = useQuery({ queryKey: ["rates-projects"], queryFn: () => get<any[]>("/rates/projects"), enabled: can("money.view") });
  const r = rates.data?.find((x) => x.project_id === project.id);
  const [f, setF] = useState({ date: "", description: "", amountMinor: null as number | null });
  const [err, setErr] = useState<unknown>(null);
  return (
    <div className="grid gap-5">
      {r && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Stat label="Revenue" value={money(r.revenue_minor)} sub="Invoiced, less refunds" />
          <Stat label="Project rate" value={r.rate_minor ? `${money(r.rate_minor)}/h` : "—"} sub={`${formatMinutes(r.minutes)} approved`} />
          <Stat label="Team cost" value={money(r.labour_cost_minor)} sub="Hours × cost per hour" />
          <Stat label="Expenses" value={money(r.expenses_minor)} />
          <Stat label="Profit" value={money(r.profit_minor)} tone={r.profit_minor < 0 ? "late" : "paid"} />
        </div>
      )}
      <Card title="Expenses">
        {can("expenses.manage") && (
          <div className="mb-4 flex flex-wrap items-end gap-2">
            <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="What for" className="min-w-60 flex-1"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="Amount"><MoneyInput currency={me!.settings.locale.currency} value={f.amountMinor} onChange={(m) => setF({ ...f, amountMinor: m })} /></Field>
            <Button disabled={!f.date || !f.description || !f.amountMinor} onClick={async () => { try { await post("/expenses", { ...f, projectId: project.id }); setF({ date: "", description: "", amountMinor: null }); onChange(); rates.refetch(); } catch (e) { setErr(e); } }}>Add</Button>
          </div>
        )}
        <ErrorNote error={err} />
        <Table head={["Date", "Description", "Amount", ""]} empty="No expenses recorded.">
          {project.expenses.map((x: any) => <tr key={x.id}><td>{x.date}</td><td>{x.description}</td><td className="tabnum">{money(x.amount_minor)}</td><td className="text-right">{can("expenses.manage") && <Button size="sm" variant="ghost" onClick={async () => { await del(`/expenses/${x.id}`); onChange(); rates.refetch(); }}>Remove</Button>}</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

/**
 * The project's properties at the top of the page, ClickUp style: a two-column grid of label → value
 * (status, stage, people, dates, hours, rate, tags), then the rest folded under "Fields".
 */
function ProjectProperties({ p, money, moneyOn, amPm, canTeam, canStatus, pms, tls, openTasks, onTeam, onTab, onStatus, refresh }: {
  p: any; money: (m: number | null | undefined) => string; moneyOn: boolean; amPm: boolean; canTeam: boolean; canStatus: boolean; pms: any[]; tls: any[]; openTasks: number;
  onTeam: () => void; onTab: (t: string) => void; onStatus: (status: string) => void; refresh: () => void;
}) {
  const [fields, setFields] = useState(false);
  const r = p.remaining;
  const emps = p.members.filter((m: any) => m.role !== "pm" && m.role !== "tl" && m.id !== p.pm_user_id);
  // Each property has its own colour, so the eye finds Stage, People or Hours quickly.
  const Prop = ({ icon, label, color, children }: { icon: React.ReactNode; label: string; color?: string; children: React.ReactNode }) => (
    <div className="grid min-w-0 grid-cols-[140px_minmax(0,1fr)] items-center gap-2 py-[5px]">
      <span className="flex items-center gap-2 whitespace-nowrap text-[13px] text-[var(--muted)]">
        {icon && <span className="grid size-6 shrink-0 place-items-center rounded-md [&>svg]:size-3.5" style={{ background: `${color}1a`, color }}>{icon}</span>}{label}
      </span>
      <div className="min-w-0 text-[13px]">{children}</div>
    </div>
  );
  const left = useDeactivated();
  // Deactivated people keep their place on the project (their history stays), tagged so it's clear they've left.
  const People = ({ list, empty }: { list: any[]; empty: string }) => {
    const gone = list.filter((m) => left.has(m.id)).length;
    return (
      <button type="button" onClick={canTeam ? onTeam : () => onTab("team")} className="flex max-w-full items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-[var(--bg)]" title={list.map((m) => `${m.name}${left.has(m.id) ? " (deactivated)" : ""}`).join(", ")}>
        {list.length ? <>
          <span className="flex shrink-0 -space-x-1.5">{list.slice(0, 4).map((m: any) => <span key={m.id} className={cx("rounded-full ring-2 ring-[var(--card)]", left.has(m.id) && "opacity-50 grayscale")}><Avatar id={m.id} name={m.name} hasPhoto={m.has_photo} size={24} /></span>)}</span>
          <span className="truncate font-medium">{list.length === 1 ? list[0].name : `${list[0].name} +${list.length - 1}`}</span>
          {list.length === 1 ? <DeactivatedTag id={list[0].id} /> : gone > 0 && <span className="shrink-0 rounded-md bg-[#f6e3dc] px-1.5 py-px text-[11px] font-semibold text-[#a03c17] dark:bg-[#a03c17]/30 dark:text-[#f2b9a3]">{gone} deactivated</span>}
        </> : <span className="text-[var(--muted)]">{canTeam ? `Add ${empty}` : "None"}</span>}
      </button>
    );
  };
  const chips = [p.is_internal ? "internal" : p.type, p.source_name, p.account_name, ...(p.tags ?? [])].filter(Boolean) as string[];
  const capPct = r.projectCap ? Math.min(100, (r.projectUsed / r.projectCap) * 100) : null;
  const fieldRows: [string, React.ReactNode][] = [
    ["Sales person", p.people.sales_name ? <>{p.people.sales_name}<DeactivatedTag id={p.sales_user_id} /></> : "—"],
    ["Estimated by", p.people.estimator_name ? <>{p.people.estimator_name}<DeactivatedTag id={p.estimator_user_id} /></> : "—"],
    ["Call by", p.people.caller_name ? <>{p.people.caller_name}<DeactivatedTag id={p.caller_user_id} /></> : "—"],
    ...(!p.is_internal && p.currency ? [
      ["Billing", p.billing_channel === "marketplace" ? `${p.marketplace || "Marketplace"}${p.contract_ref ? ` · ${p.contract_ref}` : ""}` : "Direct client"],
      ...(p.account_manager_name ? [["Account manager", <>{p.account_manager_name}<DeactivatedTag id={p.account_manager_id} /></>]] as [string, React.ReactNode][] : []),
      ["Invoices", `${p.invoice_mode === "manual" ? "Manual" : "Automatic"}${p.type === "hourly" && p.invoicing === "recurring" && p.invoice_frequency ? `, ${describeSchedule({ frequency: p.invoice_frequency, weekday: p.invoice_weekday, monthDay: p.invoice_month_day }).toLowerCase()}` : ""}`],
      ["Currency", p.currency], ["Time tracking", p.time_tracking === false ? "Off" : p.auth_scope === "per_employee" ? "On, per employee" : "On"],
    ] as [string, React.ReactNode][] : []),
    ["Communication", p.communication_types?.join(", ") || "—"], ["Services", p.service_names?.join(", ") || "—"],
    ...(p.lead ? [["From lead", <Link to={`/leads/${p.lead.id}`} className="text-[var(--brand)] hover:underline dark:text-white">{p.lead.title ?? "Open lead"}</Link>] as [string, React.ReactNode]] : []),
    ["Created", `${fmtDate(p.created_at)}${p.people.created_by_name ? ` by ${p.people.created_by_name}` : ""}`],
  ];
  return (
    <section className="mb-5">
      <div className="grid gap-x-10 border-b border-[var(--line)] pb-4 lg:grid-cols-2">
        <Prop icon={<CircleDot />} color="#16a34a" label="Status">
          <PillSelect label="Project status" value={p.status} tone={STATUS_TONES[p.status] ?? "#64748b"} disabled={!canStatus} onChange={onStatus}
            options={[...(p.status === "awaiting_payment" ? [["awaiting_payment", "Awaiting payment"] as [string, string]] : []), ["active", "Active"], ["paused", "Paused"], ["ended", "Ended"]]} />
        </Prop>
        <Prop icon={<Columns3 />} color="#7c3aed" label="Stage"><StageSelect project={p} onChange={refresh} disabled={!amPm} /></Prop>
        <Prop icon={<UserCog />} color="#2563eb" label="Project Manager"><People list={pms} empty="a PM" /></Prop>
        <Prop icon={<Users />} color="#0891b2" label="Team Leads"><People list={tls} empty="a TL" /></Prop>
        <Prop icon={<UserCheck />} color="#9333ea" label="Project Lead"><People list={p.members.filter((m: any) => m.id === p.lead_user_id)} empty="a Project Lead" /></Prop>
        <Prop icon={<Users />} color="#db2777" label="Employees"><People list={emps.filter((m: any) => m.id !== p.lead_user_id)} empty="people" /></Prop>
        <Prop icon={<CalendarDays />} color="#ea580c" label="Dates"><span className="font-medium">{fmtDate(p.start_date)}</span><span className="mx-1.5 text-[var(--muted)]">→</span><span className={cx("font-medium", !p.delivery_date && "text-[var(--muted)]")}>{p.delivery_date ? fmtDate(p.delivery_date) : "Due"}</span></Prop>
        <Prop icon={<Clock3 />} color="#0d9488" label="Hours">
          <span className="flex items-center gap-2"><b className="tabnum">{hrs(r.projectUsed)}</b>
            {capPct !== null ? <><span className="w-24"><Progress pct={capPct} tone={r.projectUsed >= r.projectCap ? "late" : r.projectUsed >= r.projectCap * 0.8 ? "amber" : "brand"} /></span><span className="text-[12.5px] text-[var(--muted)]">of {hrs(r.projectCap)}</span></> : <span className="text-[12.5px] text-[var(--muted)]">logged, no cap</span>}
          </span>
          {r.periodCap !== null && <span className="text-[12px] text-[var(--muted)]">This {p.billing_period ?? "period"}: {hrs(Math.max(0, r.periodLeft ?? 0))} left of {hrs(r.periodCap)}</span>}
        </Prop>
        <Prop icon={<ListTodo />} color="#4f46e5" label="Open tasks"><button type="button" onClick={() => onTab("tasks")} className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-[#4f46e5]/10 px-2 font-bold text-[#4f46e5] hover:bg-[#4f46e5]/20 dark:text-[#a5b4fc]">{openTasks}</button></Prop>
        {moneyOn && <Prop icon={<Wallet />} color="#16a34a" label={p.type === "retainer" ? "Fee" : p.type === "fixed" ? "Price" : "Rate"}>
          {p.is_internal ? <span className="text-[var(--muted)]">Internal work, not billed</span> : <>
            <span className="font-medium">{p.type === "retainer" ? `${money(p.price_minor)} / ${p.invoice_frequency ?? "period"}` : p.type === "fixed" ? money(p.price_minor) : `${money(p.hourly_rate_minor)}/h`}</span>
            {/* The average earned per approved hour, only when it says something the set rate doesn't. */}
            {p.rate?.rate_minor != null && !(p.type === "hourly" && p.rate.rate_minor === p.hourly_rate_minor) && (
              <span className="ml-2 inline-flex items-center gap-1 text-[12px] text-[var(--muted)]">avg <RateBadge value={`${money(p.rate.rate_minor)}/h`} /></span>
            )}
          </>}
        </Prop>}
        <Prop icon={<Tag />} color="#db2777" label="Tags"><span className="flex flex-wrap gap-1">{chips.map((t) => <Chip key={t} text={t} big />)}</span></Prop>
      </div>
      <button type="button" onClick={() => setFields(!fields)} className="mt-3 flex items-center gap-1.5 text-[13.5px] font-bold" aria-expanded={fields}>
        {fields ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}Fields<span className="font-normal text-[var(--muted)]">{fieldRows.length}</span>
      </button>
      {fields && <div className="mt-1 grid gap-x-10 pl-5 lg:grid-cols-2">{fieldRows.map(([k, v]) => <Prop key={k} icon={null} label={k}><span className="font-medium">{v}</span></Prop>)}</div>}
    </section>
  );
}

function HeroStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "late" }) {
  return (
    <div className="min-w-0">
      <span className="block truncate text-[12.5px] font-medium text-[var(--muted)]">{label}</span>
      <div className={cx("mt-1 whitespace-nowrap text-[16px] font-semibold tracking-[-0.02em] tabnum", tone === "late" && "text-[#b4441f] dark:text-[#f3a98c]")}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[12px] text-[var(--muted)]">{sub}</div>}
    </div>
  );
}

/** Who has been PM and Team Lead of the project, when, and what they approved while in the role. Kept after a handover. */
function RoleHistory({ projectId }: { projectId: string }) {
  const q = useQuery({ queryKey: ["role-history", projectId], queryFn: () => get<any[]>(`/projects/${projectId}/role-history`) });
  const rows = q.data ?? [];
  return (
    <Card title="PMs and Team Leads over time" sub="Everyone who has led this project. Their approvals, comments and activity stay on the project after they hand over.">
      <DataTable rows={rows} loading={q.isLoading} rowKey={(r: any) => r.id} rowHref={(r: any) => `/people/${r.user_id}`} search={false} pageSize={50} empty="No PM or Team Lead yet."
        columns={[
          { key: "n", header: "Person", cell: (r: any) => <span className="font-semibold">{r.user_name}<DeactivatedTag id={r.user_id} /></span>, sort: (r: any) => r.user_name },
          { key: "r", header: "Role", cell: (r: any) => <Pill status={r.role === "pm" ? "brand" : "wfh"}>{r.role === "pm" ? "Project Manager" : "Team Lead"}</Pill>, text: (r: any) => (r.role === "pm" ? "Project Manager" : "Team Lead") },
          { key: "s", header: "From", cell: (r: any) => fmtDate(r.started_at), sort: (r: any) => r.started_at },
          { key: "e", header: "Until", cell: (r: any) => (r.ended_at ? fmtDate(r.ended_at) : <Pill status="active">Now</Pill>), sort: (r: any) => r.ended_at ?? "9999" },
          { key: "h", header: "Handed to", cell: (r: any) => r.handed_to_name ?? "—", text: (r: any) => r.handed_to_name ?? "" },
          { key: "a", header: "Sheets approved", cell: (r: any) => r.approvals, sort: (r: any) => r.approvals, align: "right" },
          { key: "l", header: "Last approval", cell: (r: any) => fmtDate(r.last_approval), sort: (r: any) => r.last_approval ?? "" },
        ]} />
    </Card>
  );
}


/** The Overview charts (kind of work, hours by person, hours over time) for a date range picked above them. */
function ProjectHours({ project: p }: { project: any }) {
  const [range, setRange] = useState<Range>(ANY_RANGE);
  const q = useQuery({
    queryKey: ["project-hours", p.id, range.from, range.to],
    queryFn: () => get<any>(`/projects/${p.id}/hours${range.from ? `?from=${range.from}&to=${range.to}` : ""}`),
    enabled: !!range.from,
    placeholderData: (prev: any) => prev,
  });
  // All time comes with the project itself; a picked range is fetched.
  const d = range.from ? q.data : { byActivity: p.byActivity, byPerson: p.byPerson, byWeek: p.byWeek, unit: "week" };
  const cat = (k: string) => (d?.byActivity ?? []).filter((a: any) => a.category === k).reduce((x: number, a: any) => x + a.minutes, 0);
  const total = (d?.byActivity ?? []).reduce((x: number, a: any) => x + a.minutes, 0);
  const span = range.from ? `${fmtDate(range.from)} – ${fmtDate(range.to)}` : "All time";
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <DateRange value={range} onChange={setRange} allowAll />
        {range.from && <button type="button" onClick={() => setRange(ANY_RANGE)} className="text-[12.5px] font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]">All time</button>}
        <span className="ml-auto text-[12.5px] text-[var(--muted)] tabnum">{q.isFetching && range.from ? "Loading…" : `${hrs(total)} logged · ${span}`}</span>
      </div>
      {!d ? <Spinner /> : <>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Kind of work" sub={range.from ? `Hours logged ${span}` : "All hours logged on this project"}>
            <SplitBar format={hrs} parts={CATS.map((c) => ({ key: c.key, label: c.label, value: cat(c.key), color: c.color }))} />
            <div className="mt-5"><RankList format={hrs} color="var(--series-2)" rows={d.byActivity.slice(0, 8).map((a: any) => ({ key: a.name, label: a.name, value: a.minutes }))} /></div>
          </Card>
          <Card title="Hours by person" sub={span}>
            <RankList format={hrs} rows={d.byPerson.map((x: any) => ({ key: x.id ?? x.name, label: x.name, value: x.minutes, sub: `${hrs(x.approved_minutes ?? 0)} approved` }))} empty="No hours in these dates." />
          </Card>
        </div>
        <Card title={d.unit === "month" ? "Hours per month" : "Hours per week"} sub={range.from ? span : "Last 12 weeks"}>
          <BarChart title="" data={d.byWeek} x={(w) => new Date(`${w.week}T00:00:00`).toLocaleDateString(undefined, d.unit === "month" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" })} series={[{ key: "minutes", label: "Hours", color: "var(--series-1)" }]} format={(v) => formatMinutes(v)} height={200} />
        </Card>
      </>}
    </div>
  );
}
