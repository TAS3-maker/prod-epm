import { expectedHours } from "../components/Timesheets";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { BadgeIndianRupee, Briefcase, PhoneCall, UserCog, Users } from "lucide-react";
import { get, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { pct } from "../lib/hooks";
import { Person } from "../components/Avatar";
import { CapBar, Card, DataTable, Pill, Segmented, Spinner, Stat, cx, fmtDate, hrs } from "../components/ui";
import { motion } from "../components/magic";

const ICON: Record<string, any> = { team: Users, projects: Briefcase, sales: PhoneCall, billing: BadgeIndianRupee, hr: UserCog };
const OUTCOME: Record<string, string> = { no_answer: "No answer", interested: "Interested", not_interested: "Not interested", follow_up: "Follow up", converted: "Converted" };

/** The part of a person's page that depends on what they do: their team, the projects they run, their sales, billing or HR work. */
export function RoleReport({ userId, from, to }: { userId: string; from: string; to: string }) {
  const { money } = useSession();
  const q = useQuery({ queryKey: ["role-report", userId, from, to], queryFn: () => get(`/reporting/person/${userId}/role${qs({ from, to })}`) });
  if (q.isLoading) return <Spinner page />;
  if (q.isError || !q.data?.sections?.length) return null;
  const d = q.data;
  return (
    <div className="mb-6 grid gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-[16px] font-bold">Report for their role</h2>
        {d.user.roles.map((r: string) => <span key={r} className="rounded-full bg-[var(--brand-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--brand)] dark:text-white">{r}</span>)}
      </div>
      {d.sections.map((s: any, i: number) => {
        const I = ICON[s.kind] ?? Users;
        return (
          <motion.div key={s.kind} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
            <Card title={<span className="inline-flex items-center gap-2"><span className="grid size-7 place-items-center rounded-lg bg-brand-gradient text-white"><I className="size-4" /></span>{s.title}</span>}>
              {s.kind === "team" && <TeamSection s={s} />}
              {s.kind === "projects" && <ProjectsSection s={s} />}
              {s.kind === "sales" && <SalesSection s={s} money={money} />}
              {s.kind === "billing" && (
                <div className="grid gap-3 sm:grid-cols-4">
                  <Stat label="Invoices raised" value={s.totals.invoices} />
                  <Stat label="Payments recorded" value={s.totals.payments} />
                  <Stat label="Collected" value={s.totals.collected_minor == null ? "—" : money(s.totals.collected_minor)} tone="paid" />
                  <Stat label="Overdue in the company" value={s.totals.overdue_company} tone={s.totals.overdue_company ? "late" : undefined} />
                </div>
              )}
              {s.kind === "hr" && (
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <Stat label="Headcount" value={s.totals.headcount} />
                  <Stat label="Joined in these dates" value={s.totals.joined} />
                  <Stat label="Provisional" value={s.totals.provisional} />
                  <Stat label="Serving notice" value={s.totals.on_notice} tone={s.totals.on_notice ? "amber" : undefined} />
                  <Stat label="Leave waiting" value={s.totals.leave_pending} tone={s.totals.leave_pending ? "amber" : undefined} />
                  <Stat label="Leave they decided" value={s.totals.leave_decided} />
                </div>
              )}
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}

function TeamSection({ s }: { s: any }) {
  const t = s.totals;
  const leads: any[] = s.leads ?? [];
  const [view, setView] = useState<"leads" | "people">(leads.length ? "leads" : "people");
  const [lead, setLead] = useState<string | null>(null);
  const people = lead ? s.people.filter((p: any) => p.under_id === lead) : s.people;
  const leadName = lead ? leads.find((l) => l.user_id === lead)?.name : null;
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Employees" value={s.people.length} sub={leads.length ? `Through ${leads.length} Team ${leads.length === 1 ? "Lead" : "Leads"}` : "Who fill daily sheets"} />
        <Stat label="Expected" value={hrs(expectedHours(t))} sub={`${hrs(t.logged)} logged${t.leave ? `, ${hrs(t.leave)} on leave` : ""}`} />
        <Stat label="Approved billable" value={hrs(t.billable)} tone="paid" />
        <Stat label="Team utilization" value={pct(t.utilization)} tone={t.utilization == null ? undefined : t.utilization >= 75 ? "paid" : t.utilization >= 50 ? "amber" : "late"} sub={t.fill_rate == null ? undefined : `${pct(t.fill_rate)} of sheets filled`} />
        <Stat label="Unfilled days" value={t.unfilled_sheets} tone={t.unfilled_sheets ? "late" : undefined} sub={`${s.pendingSheets} sheets waiting for approval`} />
        <Stat label="Leave waiting" value={s.pendingLeave} tone={s.pendingLeave ? "amber" : undefined} />
      </div>
      {leads.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Segmented<"leads" | "people"> value={view} onChange={(v) => { setView(v); if (v === "leads") setLead(null); }} options={[
            { id: "leads", label: "By Team Lead", count: leads.length }, { id: "people", label: lead ? `${leadName}'s team` : "All employees", count: people.length },
          ]} />
          {lead && view === "people" && <button type="button" onClick={() => setLead(null)} className="text-[13px] font-semibold text-[var(--brand)] hover:underline dark:text-white">Show everyone</button>}
        </div>
      )}
      {view === "leads" && leads.length > 0 ? (
        <DataTable key="leads" rows={leads} rowKey={(l: any) => l.user_id} onRowClick={(l: any) => { setLead(l.user_id); setView("people"); }} pageSize={10} search={false}
          columns={[
            { key: "n", header: "Team Lead", cell: (l: any) => <Person id={l.user_id} name={l.name} sub={`${l.people} ${l.people === 1 ? "employee" : "employees"} · click to see them`} size={28} />, sort: (l: any) => l.name, text: (l: any) => l.name },
            { key: "e", header: "Expected", cell: (l: any) => hrs(expectedHours(l)), sort: (l: any) => expectedHours(l), align: "right" },
            { key: "lg", header: "Logged", cell: (l: any) => hrs(l.logged), sort: (l: any) => l.logged, align: "right" },
            { key: "b", header: "Billable approved", cell: (l: any) => hrs(l.billable), sort: (l: any) => l.billable, align: "right" },
            { key: "p", header: "Waiting", cell: (l: any) => (l.pending ? <span className="text-[#8a5300]">{hrs(l.pending)}</span> : "—"), sort: (l: any) => l.pending, align: "right" },
            { key: "f", header: "Unfilled days", cell: (l: any) => (l.unfilled_sheets ? <span className="font-semibold text-[#b4441f]">{l.unfilled_sheets}</span> : "—"), sort: (l: any) => l.unfilled_sheets, align: "right" },
            { key: "u", header: "Utilization", cell: (l: any) => <Util v={l.utilization} />, sort: (l: any) => l.utilization ?? -1, align: "right" },
          ]} />
      ) : (
        <DataTable key={`people-${lead ?? "all"}`} rows={people} rowKey={(p: any) => p.user_id} rowHref={(p: any) => `/people/${p.user_id}`} pageSize={10} searchPlaceholder="Search their team" initialSort={{ key: "u", dir: "asc" }}
          empty="Nobody under them fills daily sheets."
          columns={[
            { key: "n", header: "Employee", cell: (p: any) => <Person id={p.user_id} name={p.name} sub={p.designation || p.team_name || undefined} size={28} />, sort: (p: any) => p.name, text: (p: any) => p.name },
            ...(leads.length && !lead ? [{ key: "l", header: "Team Lead", cell: (p: any) => <span className="text-[13px]">{p.under_name ?? (p.direct ? "Reports to them" : "—")}</span>, sort: (p: any) => p.under_name ?? "", text: (p: any) => p.under_name ?? "" }] : []),
            { key: "e", header: "Expected", cell: (p: any) => hrs(expectedHours(p)), sort: (p: any) => expectedHours(p), align: "right" as const },
            { key: "b", header: "Billable approved", cell: (p: any) => hrs(p.billable), sort: (p: any) => p.billable, align: "right" as const },
            { key: "i", header: "In-house", cell: (p: any) => hrs(p.inhouse), sort: (p: any) => p.inhouse, align: "right" as const },
            { key: "p", header: "Waiting", cell: (p: any) => (p.pending ? <span className="text-[#8a5300]">{hrs(p.pending)}</span> : "—"), sort: (p: any) => p.pending, align: "right" as const },
            { key: "f", header: "Unfilled days", cell: (p: any) => (p.unfilled_sheets ? <span className="font-semibold text-[#b4441f]">{p.unfilled_sheets}</span> : "—"), sort: (p: any) => p.unfilled_sheets, align: "right" as const },
            { key: "u", header: "Utilization", cell: (p: any) => <Util v={p.utilization} />, sort: (p: any) => p.utilization ?? -1, align: "right" as const },
          ]} />
      )}
    </>
  );
}
const Util = ({ v }: { v: number | null }) => (
  <span className="inline-flex items-center gap-2">
    <span className="h-1.5 w-16 overflow-hidden rounded-full bg-black/5 dark:bg-white/10"><span className={cx("block h-full rounded-full", v == null ? "" : v >= 75 ? "bg-[#1c7a4f]" : v >= 50 ? "bg-[#eda100]" : "bg-[#b4441f]")} style={{ width: `${Math.min(100, v ?? 0)}%` }} /></span>
    <b className="w-10 text-right tabnum">{pct(v)}</b>
  </span>
);

function ProjectsSection({ s }: { s: any }) {
  const t = s.totals;
  const [view, setView] = useState<"worked" | "all" | "people">(t.with_hours ? "worked" : "all");
  const rows = view === "worked" ? s.rows.filter((p: any) => p.minutes > 0) : s.rows;
  const lead = [t.as_pm && `${t.as_pm} as PM`, t.as_tl && `${t.as_tl} as TL`].filter(Boolean).join(" · ");
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Projects they run" value={t.projects} sub={lead} />
        <Stat label="Worked on in these dates" value={t.with_hours} />
        <Stat label="Hours logged" value={hrs(t.minutes)} sub={`${hrs(t.approved)} approved`} />
        <Stat label="Billable approved" value={hrs(t.billable)} tone="paid" sub={t.approved ? `${pct((t.billable / t.approved) * 100)} of approved` : undefined} />
        <Stat label="Waiting for approval" value={hrs(t.waiting)} tone={t.waiting ? "amber" : undefined} />
        <Stat label="Over the client cap" value={t.over_cap} tone={t.over_cap ? "late" : undefined} sub={`${t.open_tasks} open tasks${t.late_tasks ? `, ${t.late_tasks} late` : ""}`} />
      </div>
      <div className="mb-3"><Segmented<"worked" | "all" | "people"> value={view} onChange={setView} options={[
        { id: "worked", label: "Worked on", count: t.with_hours }, { id: "all", label: "All their projects", count: t.projects }, { id: "people", label: "Who logged the hours", count: s.people.length },
      ]} /></div>
      {view === "people" ? (
        <DataTable key="people" rows={s.people} rowKey={(p: any) => p.user_id} rowHref={(p: any) => `/people/${p.user_id}?tab=timesheet`} pageSize={10} searchPlaceholder="Search people" empty="Nobody logged hours on their projects in these dates."
          columns={[
            { key: "n", header: "Person", cell: (p: any) => <Person id={p.user_id} name={p.name} sub={p.designation || undefined} size={28} />, sort: (p: any) => p.name, text: (p: any) => p.name },
            { key: "h", header: "Hours on their projects", cell: (p: any) => hrs(p.minutes), sort: (p: any) => p.minutes, align: "right" },
            { key: "a", header: "Approved", cell: (p: any) => hrs(p.approved), sort: (p: any) => p.approved, align: "right" },
            { key: "p", header: "Projects", cell: (p: any) => p.projects, sort: (p: any) => p.projects, align: "right" },
          ]} />
      ) : (
        <DataTable key={view} rows={rows} rowKey={(p: any) => p.id} rowHref={(p: any) => `/projects/${p.id}`} pageSize={10} searchPlaceholder="Search projects or clients"
          empty={view === "worked" ? "No hours on their projects in these dates." : "No projects."}
          columns={[
            { key: "n", header: "Project", cell: (p: any) => <span className="block max-w-[320px]"><b className="block truncate" title={p.name}>{p.name}</b><span className="block truncate text-[12.5px] text-[var(--muted)]">{p.client_name}</span></span>, sort: (p: any) => p.name, text: (p: any) => `${p.name} ${p.client_name}` },
            { key: "r", header: "As", cell: (p: any) => <span className="text-[13px]">{p.as_role === "pm" ? "PM" : "TL"}</span>, sort: (p: any) => p.as_role },
            { key: "h", header: "Hours", cell: (p: any) => <>{hrs(p.minutes)}<div className="text-[12px] text-[var(--muted)]">{hrs(p.approved)} approved</div></>, sort: (p: any) => p.minutes, align: "right" },
            { key: "b", header: "Billable", cell: (p: any) => (p.billable ? hrs(p.billable) : "—"), sort: (p: any) => p.billable, align: "right" },
            { key: "w", header: "Waiting", cell: (p: any) => (p.waiting ? <span className="text-[#8a5300]">{hrs(p.waiting)}</span> : "—"), sort: (p: any) => p.waiting, align: "right" },
            { key: "pp", header: "People", cell: (p: any) => <span className="tabnum">{p.people_logged}<span className="text-[var(--muted)]"> / {p.people}</span></span>, sort: (p: any) => p.people_logged, align: "right" },
            { key: "c", header: "Client cap", cell: (p: any) => (p.cap_minutes ? <div className="w-36"><CapBar used={p.used_minutes} cap={p.cap_minutes} /></div> : <span className="text-[12.5px] text-[var(--muted)]">No cap · {hrs(p.used_minutes)}</span>), sort: (p: any) => (p.cap_minutes ? p.used_minutes / p.cap_minutes : -1) },
            { key: "t", header: "Open tasks", cell: (p: any) => <>{p.open_tasks || "—"}{p.late_tasks > 0 && <span className="ml-1 text-[12px] font-semibold text-[#b4441f]">{p.late_tasks} late</span>}</>, sort: (p: any) => p.open_tasks, align: "right" },
          ]} />
      )}
    </>
  );
}

function SalesSection({ s, money }: { s: any; money: (n: number) => string }) {
  const t = s.totals;
  const hasLeads = t.brought || t.converted || t.calls || t.open_assigned || s.recent.length;
  const [view, setView] = useState<"new" | "all">(t.new_projects ? "new" : "all");
  const rows = view === "new" ? s.projects.filter((p: any) => p.is_new || p.minutes > 0) : s.projects;
  const part = (p: any) => [p.sold && "Sold", p.called && "Called", p.estimated && "Estimated"].filter(Boolean) as string[];
  return (
    <div className="grid gap-6">
      <div>
        <h3 className="mb-3 text-[13px] font-bold">Projects they brought in</h3>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Stat label="Projects sold" value={t.projects_sold} sub={`${t.new_projects} new in these dates`} tone={t.new_projects ? "paid" : undefined} />
          <Stat label="Sales calls taken" value={t.projects_called} />
          <Stat label="Estimates made" value={t.projects_estimated} />
          <Stat label="Sold and still active" value={t.active_projects} />
          <Stat label="Hours on them" value={hrs(t.project_minutes)} sub="In these dates" />
          <Stat label="Invoiced on them" value={t.project_invoiced_minor == null ? "—" : money(t.project_invoiced_minor)} sub="Before tax, in these dates" />
        </div>
        <div className="mb-3"><Segmented<"new" | "all"> value={view} onChange={setView} options={[
          { id: "new", label: "New or worked on", count: s.projects.filter((p: any) => p.is_new || p.minutes > 0).length }, { id: "all", label: "All", count: s.projects.length },
        ]} /></div>
        <DataTable key={view} rows={rows} rowKey={(p: any) => p.id} rowHref={(p: any) => `/projects/${p.id}`} pageSize={10} searchPlaceholder="Search projects or clients"
          empty={view === "new" ? "No new projects and no hours on their projects in these dates." : "No projects yet."}
          columns={[
            { key: "n", header: "Project", cell: (p: any) => <span className="block max-w-[320px]"><b className="block truncate" title={p.name}>{p.name}</b><span className="block truncate text-[12.5px] text-[var(--muted)]">{p.client_name}</span></span>, sort: (p: any) => p.name, text: (p: any) => `${p.name} ${p.client_name}` },
            { key: "r", header: "Their part", cell: (p: any) => <span className="flex flex-wrap gap-1">{part(p).map((x) => <span key={x} className="rounded-md bg-[var(--brand-soft)] px-1.5 py-px text-[12px] font-semibold text-[var(--brand)] dark:text-white">{x}</span>)}</span>, text: (p: any) => part(p).join(" ") },
            { key: "d", header: "Started", cell: (p: any) => <>{fmtDate(String(p.created_at).slice(0, 10))}{p.is_new && <span className="ml-1.5 text-[12px] font-semibold text-[#1c7a4f]">new</span>}</>, sort: (p: any) => p.created_at },
            { key: "s", header: "Status", cell: (p: any) => <Pill status={p.status} />, sort: (p: any) => p.status },
            { key: "h", header: "Hours", cell: (p: any) => (p.minutes ? hrs(p.minutes) : "—"), sort: (p: any) => p.minutes, align: "right" },
            ...(t.project_invoiced_minor == null ? [] : [{ key: "i", header: "Invoiced", cell: (p: any) => (Number(p.invoiced_minor) ? money(Number(p.invoiced_minor)) : "—"), sort: (p: any) => Number(p.invoiced_minor), align: "right" as const }]),
          ]} />
      </div>
      <div className="grid gap-5 border-t border-[var(--line)] pt-5 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <h3 className="mb-3 text-[13px] font-bold">Leads</h3>
          {!hasLeads ? <p className="text-[13px] text-[var(--muted)]">No leads in eszy for them yet. Leads, calls and follow-ups show here once they're added under Leads.</p> : (
            <>
              <div className="mb-4 grid gap-3 sm:grid-cols-3">
                <Stat label="Leads brought" value={t.brought} />
                <Stat label="Converted" value={t.converted} tone="paid" sub={t.converted_value_minor != null && t.converted_value_minor > 0 ? `${money(t.converted_value_minor)} estimated` : undefined} />
                <Stat label="Lost" value={t.lost} tone={t.lost ? "late" : undefined} />
                <Stat label="Calls made" value={t.calls} />
                <Stat label="Open leads assigned" value={t.open_assigned} />
                <Stat label="Follow-ups overdue" value={t.overdue} tone={t.overdue ? "late" : undefined} />
              </div>
              {s.calls.length > 0 && (
                <div className="flex flex-wrap gap-2">{s.calls.map((c: any) => <span key={c.outcome} className="rounded-lg bg-[var(--bg)] px-2.5 py-1 text-[13px]"><b className="tabnum">{c.n}</b> {OUTCOME[c.outcome] ?? c.outcome}</span>)}</div>
              )}
            </>
          )}
        </div>
        {hasLeads ? (
          <div>
            <h3 className="mb-2 text-[13px] font-bold">Recent leads</h3>
            <ul className="divide-y divide-[var(--line)]">
              {s.recent.map((l: any) => (
                <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                  <Link to={`/leads/${l.id}`} className="min-w-0"><span className="block truncate font-semibold hover:underline">{l.title}</span><span className="text-[12.5px] text-[var(--muted)]">{l.company || "—"} · {l.how}</span></Link>
                  <Pill status={l.status} />
                </li>
              ))}
              {!s.recent.length && <li className="py-3 text-[13px] text-[var(--muted)]">No leads yet.</li>}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
