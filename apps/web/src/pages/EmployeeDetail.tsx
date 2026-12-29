import { RateBadge } from "../components/ui";
import { ActivityLog } from "../components/ActivityLog";
import { DeactivateButton } from "../components/Deactivate";
import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Wallet, Mail, Pencil, Phone, Plus, ShieldCheck } from "lucide-react";
import { AccessEditor } from "../components/AccessEditor";
import { RoleReport } from "./RoleReport";
import { formatMinutes } from "@eszy/shared";
import { get, put, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { EMPLOYMENT, useAction } from "../lib/hooks";
import { BarChart, RankList, CATS, SplitBar } from "../components/Charts";
import { Avatar } from "../components/Avatar";
import { AttendanceLegend, HourCards, MonthCalendar, expectedHours } from "../components/Timesheets";
import { SheetDays, daysFromEntries } from "../components/SheetDays";
import { Button, Card, Combobox, DataTable, ErrorNote, Field, LinkButton, DateRange, DetailList, Modal, PageHeader, Pager, Pill, Segmented, Select, Spinner, Stat, Tabs, fmtDate, hrs, rangeFor, usePaged, useRange, useView } from "../components/ui";
import { EmployeeForm } from "./People";

export function EmployeeDetail() {
  const { id } = useParams();
  const { can, me, money } = useSession();
  const [params, setParams] = useSearchParams();
  const [lv, setLv] = useView<"leave" | "wfh">("leave", ["leave", "wfh"]);
  const rawTab = params.get("tab") ?? "overview";
  const [range, setRange] = useRange("month");
  const [edit, setEdit] = useState(false);
  const [access, setAccess] = useState(false);
  const [addProj, setAddProj] = useState(false);
  // Admin / Billing / Sales set any role on any project; a PM or Team Lead can add members to projects they run.
  const canAssign = can("projects.assign") || can("projects.manage");
  const isLead = can("time.approve_team") || can("leave.approve_team") || can("performance.view_team");
  const canAddProject = canAssign || isLead;
  const q = useQuery({ queryKey: ["employee", id, range.from, range.to], queryFn: () => get(`/users/${id}/overview${qs({ from: range.from, to: range.to })}`) });
  const full = useQuery({ queryKey: ["user", id], queryFn: () => get(`/users/${id}`), enabled: can("users.view") });
  // Only people who fill daily sheets have Timesheet and Attendance tabs (no sheet stats means they don't).
  const fills = q.data ? !!q.data.stats : true;
  const tab = !fills && (rawTab === "timesheet" || rawTab === "attendance") ? "overview" : rawTab;
  const [month, setMonth] = useState(() => rangeFor("month"));
  const att = useQuery({ queryKey: ["employee-att", id, month.from], queryFn: () => get(`/reporting/person/${id}${qs({ from: month.from, to: month.to })}`), enabled: tab === "attendance" });
  const sheets = useQuery({ queryKey: ["employee-entries", id, range.from, range.to], queryFn: () => get(`/reporting/person/${id}${qs({ from: range.from, to: range.to })}`), enabled: tab === "timesheet" });
  if (q.isLoading || !q.data) return <Spinner page />;
  const d = q.data;
  const u = d.user;
  const emp = EMPLOYMENT.find((x) => x.id === u.employment_status)?.label;
  const byStatus = (s: string) => d.projects.filter((p: any) => p.status === s).length;
  const shiftMonth = (n: number) => { const f = new Date(`${month.from}T00:00:00`); f.setMonth(f.getMonth() + n); const t = new Date(f.getFullYear(), f.getMonth() + 1, 0); const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; setMonth({ from: iso(f), to: iso(t) }); };

  return (
    <>
      <PageHeader back={{ to: "/people", label: "Employees" }}
        title={<span className="flex items-center gap-3"><Avatar id={u.id} name={u.name} hasPhoto={u.has_photo} size={44} /><span>{u.name}</span></span>}
        meta={<>
          {u.employee_code && <span className="font-semibold text-[var(--text)]">{u.employee_code}</span>}
          {u.designation && <span>{u.designation}</span>}
          <Pill status={u.employment_status}>{emp}</Pill>
          {u.status !== "active" && <Pill status={u.status} />}
          {u.team_name && <span>Team: <b className="text-[var(--text)]">{u.team_name}</b></span>}
          {u.reporting_manager_name && <span>Reports to <b className="text-[var(--text)]">{u.reporting_manager_name}</b></span>}
        </>}
        actions={<>
          <a href={`mailto:${u.email}`}><Button variant="secondary" size="sm"><Mail />Email</Button></a>
          {u.phone && <a href={`tel:${u.phone}`}><Button variant="secondary" size="sm"><Phone />Call</Button></a>}
          {can("roles.manage") && <Button variant="secondary" size="sm" onClick={() => setAccess(true)}><ShieldCheck />Permissions</Button>}
          {(can("projects.assign") || can("users.manage")) && u.status !== "disabled" && <LinkButton size="sm" to={`/handover?from=${u.id}`}><ArrowLeftRight />Hand over</LinkButton>}
          {can("users.manage") && <DeactivateButton user={u} />}
          {can("users.manage") && <Button size="sm" onClick={() => setEdit(true)}><Pencil />Edit</Button>}
        </>} />
      {u.status === "disabled" && <div className="mb-5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-[13px] text-[var(--muted)]"><b className="text-[var(--text)]">Deactivated</b>{u.last_working_day ?? u.inactive_from ? ` since ${fmtDate(u.last_working_day ?? u.inactive_from)}` : ""}{u.deactivated_reason ? ` · ${u.deactivated_reason}` : ""}. They can't sign in. Their timesheets, leave and hours up to that day are kept and still count in every report; they show with a Deactivated tag.</div>}
      <AccessEditor userId={u.id} open={access} onClose={() => setAccess(false)} />

      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
        { id: "overview", label: "Overview" },
        { id: "timesheet", label: "Timesheet", group: "Work", hide: !fills }, { id: "attendance", label: "Attendance", group: "Work", hide: !fills }, { id: "leave", label: "Leave and WFH", count: d.leaves.length, group: "Work" },
        { id: "projects", label: "Projects", count: d.projects.length, group: "Assigned" }, { id: "accessories", label: "Accessories", count: d.assets.length, group: "Assigned" },
        { id: "profile", label: "Profile", group: "About" }, { id: "activity", label: "Activity", group: "About" },
      ]} />
      {tab === "activity" && <ActivityLog entity="user" id={u.id} />}

      {(tab === "overview" || tab === "timesheet") && <div className="mb-4 flex justify-end"><DateRange value={range} onChange={setRange} /></div>}

      {tab === "overview" && (
        <>
          {fills && d.rate && <RateStrip rate={d.rate} />}
          <RoleReport userId={u.id} from={range.from} to={range.to} />
          {d.stats ? <HourCards s={d.stats} /> : (
            <p className="mb-6 rounded-xl border border-dashed border-[var(--line)] px-4 py-3 text-[13px] text-[var(--muted)]">
              {u.name.split(" ")[0]} doesn't fill a daily timesheet, so there are no expected hours or unfilled days for them. Their report above follows their role.
              {can("roles.manage") && " If they do log hours, switch on “Fills a daily timesheet” under Permissions."}
            </p>
          )}
          {u.roles.some((r: any) => r.key === "account_manager") && can("users.manage") && <AccountsCard userId={u.id} onEdit={() => setEdit(true)} />}
          {/* Project list on the left (it's the long one); the rest stack beside it so no card leaves a gap. */}
          <div className="grid items-start gap-5 lg:grid-cols-3 [&>*]:min-w-0">
            <Card title="Project overview" actions={canAddProject ? <Button size="sm" variant="secondary" onClick={() => setAddProj(true)}><Plus />Add to a project</Button> : undefined}>
              <div className="grid grid-cols-3 gap-2">
                <Stat label="Total" value={d.projects.length} icon={false} />
                <Stat label="Active" value={byStatus("active")} tone="paid" icon={false} />
                <Stat label="Paused" value={byStatus("paused")} icon={false} />
              </div>
              <div className="mt-4"><RankList format={hrs} rows={d.projects.filter((p: any) => p.period_minutes).map((p: any) => ({ key: p.id, label: <Link to={`/projects/${p.id}`} className="hover:underline">{p.name}</Link>, value: p.period_minutes }))} empty="No hours on projects in these dates." /></div>
            </Card>
            <div className="grid min-w-0 gap-5 lg:col-span-2 [&>*]:min-w-0">
              <div className="grid gap-5 md:grid-cols-2 [&>*]:min-w-0">
                <Card title="Activity distribution" sub="Hours by work type in these dates">
                  <RankList format={hrs} rows={activityRows(d.activity)} />
                  {d.activity.length > 0 && <div className="mt-4 flex items-baseline justify-between border-t border-[var(--line)] pt-3 text-[13px]"><span className="text-[var(--muted)]">Total logged</span><b className="tabnum">{hrs(d.activity.reduce((t: number, a: any) => t + a.minutes, 0))}</b></div>}
                </Card>
                <Card title="Billable vs other hours" sub="Last 6 months">
                  <BarChart title="" data={d.months.map((m: any) => ({ ...m, other: m.minutes - (m.billable ?? 0) }))} x={(m) => new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "short" })} stacked
                    series={[{ key: "billable", label: "Billable", color: "var(--series-1)" }, { key: "other", label: "In-house and no work", color: "var(--series-2)" }]} format={(v) => formatMinutes(v)} height={200} />
                </Card>
              </div>
              <Card title="Leave this year">
                <div className="grid gap-3 sm:grid-cols-4">
                  <Stat label="Applied" value={d.leaves.length} />
                  <Stat label="Approved" value={d.leaves.filter((l: any) => l.status === "approved").length} tone="paid" />
                  <Stat label="Pending" value={d.leaves.filter((l: any) => l.status === "pending").length} tone="amber" />
                  <Stat label="Rejected" value={d.leaves.filter((l: any) => l.status === "rejected").length} />
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-3">
                  {d.balances.map((b: any) => {
                    const left = Number(b.credited_days) + Number(b.carried_days) - Number(b.used_days);
                    return <div key={b.name} className="rounded-lg border border-[var(--line)] p-3"><div className="text-[12.5px] text-[var(--muted)]">{b.name}</div><div className="mt-0.5 text-[16px] font-bold tabnum">{left} <span className="text-[13px] font-medium text-[var(--muted)]">of {Number(b.credited_days) + Number(b.carried_days)} days left</span></div></div>;
                  })}
                </div>
              </Card>
              <Card title="Details">
                <DetailList cols={3} items={[["Email", u.email], ["Phone", u.phone], ["Joined", fmtDate(u.joined_on)], ["Department", u.department_name], ["Roles", u.roles.map((r: any) => r.name).join(", ")], ["Last sign-in", u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "Never"]]} />
              </Card>
            </div>
          </div>
        </>
      )}

      {tab === "projects" && canAddProject && <div className="mb-3 flex justify-end"><Button onClick={() => setAddProj(true)}><Plus />Add to a project</Button></div>}
      {tab === "projects" && (
        <DataTable dateFilter={false} rows={d.projects} rowKey={(p: any) => p.id} rowHref={(p: any) => `/projects/${p.id}`} exportName={`${u.name}-projects`}
          columns={[
            { key: "n", header: "Project", cell: (p: any) => p.name, sort: (p: any) => p.name, text: (p: any) => `${p.name} ${p.client_name}` },
            { key: "c", header: "Client", cell: (p: any) => p.client_name, sort: (p: any) => p.client_name },
            { key: "r", header: "Role", cell: (p: any) => (p.role === "pm" ? "Project Manager" : p.role === "tl" ? "Team Lead" : "Member"), sort: (p: any) => p.role },
            { key: "s", header: "Status", cell: (p: any) => <Pill status={p.status} />, sort: (p: any) => p.status },
            { key: "h", header: "Hours (all time)", cell: (p: any) => hrs(p.logged_minutes), sort: (p: any) => p.logged_minutes, align: "right" },
            { key: "t", header: "Open tasks", cell: (p: any) => p.open_tasks, sort: (p: any) => p.open_tasks, align: "right" },
            { key: "l", header: "Last worked", cell: (p: any) => fmtDate(p.last_on), sort: (p: any) => p.last_on ?? "" },
          ]} />
      )}

      {tab === "timesheet" && (sheets.isLoading || !sheets.data ? <Spinner /> : (
        <>
          <div className="mb-5 grid gap-5 lg:grid-cols-2">
            <Card title="By work type" sub="All hours logged in these dates"><RankList format={hrs} color="var(--series-2)" rows={sheets.data.byActivity.map((a: any) => ({ key: a.activity, label: a.activity, value: a.minutes }))} /></Card>
            <Card title="Kind of work" sub="Share of the hours logged">
              <SplitBar format={hrs} parts={CATS.map((c) => ({ key: c.key, label: c.label, value: sheets.data.byProject.reduce((a: number, p: any) => a + (p[c.key] ?? 0), 0), color: c.color }))} />
            </Card>
          </div>
          <div className="mb-5">
            <DataTable dateFilter={false} title="By project" rows={sheets.data.byProject} rowKey={(p: any) => p.project_id} rowHref={(p: any) => `/projects/${p.project_id}`} search={false} exportName={`${u.name}-by-project`} empty="No hours on projects in these dates."
              footer={<tr><td>Total</td>{(["minutes", "billable", "inhouse", "no_work", "approved", "refunded", "cancelled"] as const).map((k) => <td key={k} className="text-right tabnum">{hrs(sheets.data.byProject.reduce((a: number, p: any) => a + (p[k] ?? 0), 0))}</td>)}</tr>}
              columns={[
                { key: "p", header: "Project", cell: (p: any) => <>{p.project_name}<div className="text-[12.5px] font-normal text-[var(--muted)]">{p.client_name}</div></>, sort: (p: any) => p.project_name, text: (p: any) => `${p.project_name} ${p.client_name ?? ""}`, filter: false },
                { key: "m", header: "Logged", cell: (p: any) => <b>{hrs(p.minutes)}</b>, sort: (p: any) => p.minutes, align: "right" },
                { key: "b", header: "Billable", cell: (p: any) => hrs(p.billable), sort: (p: any) => p.billable, align: "right" },
                { key: "i", header: "In-house", cell: (p: any) => hrs(p.inhouse), sort: (p: any) => p.inhouse, align: "right" },
                { key: "n", header: "No work", cell: (p: any) => hrs(p.no_work), sort: (p: any) => p.no_work, align: "right" },
                { key: "a", header: "Approved", cell: (p: any) => hrs(p.approved), sort: (p: any) => p.approved, align: "right" },
                { key: "r", header: "Refunded", cell: (p: any) => <span className={p.refunded ? "font-semibold text-[#b4441f] dark:text-[#f3a98c]" : "text-[var(--muted)]"}>{hrs(p.refunded)}</span>, sort: (p: any) => p.refunded, align: "right" },
                { key: "c", header: "Cancelled", cell: (p: any) => <span className={p.cancelled ? "font-semibold text-[#8a5300] dark:text-[#f0a531]" : "text-[var(--muted)]"}>{hrs(p.cancelled)}</span>, sort: (p: any) => p.cancelled, align: "right" },
              ]} />
          </div>
          <EntriesTable rows={sheets.data.entries} name={`${u.name}-timesheet`} />
        </>
      ))}

      {tab === "attendance" && (
        <Card title={new Date(`${month.from}T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          actions={<><Button size="sm" variant="secondary" onClick={() => shiftMonth(-1)}>Previous month</Button><Button size="sm" variant="secondary" onClick={() => shiftMonth(1)}>Next month</Button></>}>
          {att.isLoading || !att.data ? <Spinner /> : (
            <>
              <div className="mb-4 grid gap-3 sm:grid-cols-5">
                <Stat label="Present" value={att.data.stats.present_days} tone="paid" />
                <Stat label="Absent / no sheet" value={att.data.stats.absent_days} tone={att.data.stats.absent_days ? "late" : undefined} />
                <Stat label="Leave days" value={att.data.stats.leave_days} />
                <Stat label="WFH days" value={att.data.stats.wfh_days} />
                <Stat label="Logged" value={hrs(att.data.stats.logged)} sub={`of ${hrs(expectedHours(att.data.stats))} expected`} />
              </div>
              <MonthCalendar days={att.data.stats.days} weekStartsOn={me!.settings.locale.weekStartsOn} />
              <div className="mt-4"><AttendanceLegend /></div>
            </>
          )}
        </Card>
      )}

      {tab === "leave" && (
        <div>
          <div className="mb-3"><Segmented<"leave" | "wfh"> value={lv} onChange={setLv} options={[{ id: "leave", label: "Leave", count: d.leaves.length }, { id: "wfh", label: "Work from home", count: d.wfh.length }]} /></div>
          {lv === "leave" ? (
          <DataTable key="leave" dateFilter={false} rows={d.leaves} rowKey={(l: any) => l.id} exportName={`${u.name}-leave`} searchPlaceholder="Search leave"
            columns={[
              { key: "d", header: "Dates", cell: (l: any) => <>{fmtDate(l.start_date)}{l.end_date !== l.start_date && ` – ${fmtDate(l.end_date)}`}</>, sort: (l: any) => l.start_date, text: (l: any) => l.start_date },
              { key: "t", header: "Type", cell: (l: any) => <>{l.leave_type}<div className="text-[12.5px] text-[var(--muted)]">{partLabel(l)}</div></>, sort: (l: any) => l.leave_type, text: (l: any) => l.leave_type },
              { key: "n", header: "Days", cell: (l: any) => <>{Number(l.days)}{Number(l.unpaid_days) > 0 && <div className="text-[12.5px] text-[#9c3a19]">{Number(l.unpaid_days)} unpaid</div>}</>, sort: (l: any) => Number(l.days), align: "right" },
              { key: "r", header: "Reason", cell: (l: any) => l.reason || "—", text: (l: any) => l.reason },
              { key: "s", header: "Status", cell: (l: any) => <Pill status={l.status} />, sort: (l: any) => l.status, text: (l: any) => l.status },
            ]} />
          ) : (
          <DataTable key="wfh" dateFilter={false} rows={d.wfh} rowKey={(w: any) => w.id} searchPlaceholder="Search WFH" empty="No WFH requests."
              columns={[
                { key: "d", header: "Date", cell: (w: any) => fmtDate(w.date), sort: (w: any) => w.date },
                { key: "k", header: "Kind", cell: (w: any) => (w.kind === "full" ? "Full day" : w.kind === "half" ? "Half day" : `${formatMinutes(w.minutes ?? 0)} from home`) },
                { key: "r", header: "Reason", cell: (w: any) => w.reason || "—" },
                { key: "s", header: "Status", cell: (w: any) => <Pill status={w.status} /> },
              ]} />
          )}
        </div>
      )}

      {tab === "profile" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Employment">
            <DetailList items={[
              ["Employee ID", u.employee_code], ["Designation", u.designation], ["Employment status", emp], ["Joining date", fmtDate(u.joined_on)],
              ["Probation ends", fmtDate(u.probation_ends_on)], ["Notice started", fmtDate(u.notice_starts_on)], ["Last working day", fmtDate(u.last_working_day)], ["Inactive from", fmtDate(u.inactive_from)],
              ["Team", u.team_name], ["Team Lead", u.team_lead_name], ["Reporting manager", u.reporting_manager_name], ["Department", u.department_name],
              ...(can("money.view") ? [["Cost per hour", u.cost_per_hour_minor != null ? money(u.cost_per_hour_minor) : null] as [string, any]] : []),
            ]} />
          </Card>
          <Card title="Contact">
            <DetailList items={[["Email", u.email], ["Phone", u.phone], ["Date of birth", fmtDate(u.date_of_birth)], ["Address", u.address], ["Emergency contact", u.emergency_contact_name], ["Emergency phone", u.emergency_contact_phone]]} />
          </Card>
        </div>
      )}

      {tab === "accessories" && (
        <DataTable dateFilter={false} rows={d.assets} rowKey={(a: any) => a.id} search={false} empty="No accessories assigned."
          columns={[
            { key: "n", header: "Item", cell: (a: any) => <span className="font-semibold">{a.name}</span> },
            { key: "c", header: "Category", cell: (a: any) => a.category || "—" },
            { key: "s", header: "Serial", cell: (a: any) => a.serial_number || "—" },
            { key: "o", header: "Condition", cell: (a: any) => <Pill status={a.condition} /> },
            { key: "d", header: "Since", cell: (a: any) => fmtDate(a.assigned_on) },
          ]} />
      )}
      <EmployeeForm open={edit} user={full.data} onClose={() => setEdit(false)} />
      {addProj && <AddToProject userId={u.id} userName={u.name} canAssign={canAssign} meId={me!.user.id} alreadyIn={d.projects.map((p: any) => p.id)} onClose={() => setAddProj(false)} onDone={() => { setAddProj(false); q.refetch(); }} />}
    </>
  );
}

/** Assign this person to an existing project straight from their profile, without going to the Projects section. */
function AddToProject({ userId, userName, canAssign, meId, alreadyIn, onClose, onDone }: { userId: string; userName: string; canAssign: boolean; meId: string; alreadyIn: string[]; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [role, setRole] = useState<"member" | "tl" | "pm">("member");
  const list = useQuery({ queryKey: ["assignable-projects"], queryFn: () => get<any[]>("/projects") });
  // Admin/Billing/Sales can add to any project; a PM/Team Lead only to projects they run, so limit the picker to those.
  const runs = (p: any) => p.pm_user_id === meId || (p.pms ?? []).some((x: any) => x.id === meId) || (p.tls ?? []).some((x: any) => x.id === meId);
  const options = (list.data ?? [])
    .filter((p: any) => p.status !== "archived" && (canAssign || runs(p)))
    .map((p: any) => ({ value: p.id, label: p.name, sub: [p.client_name, alreadyIn.includes(p.id) ? "already a member" : null].filter(Boolean).join(" · ") }));
  const save = async () => {
    if (!projectId) return;
    // Merge this person into the project's current team for the chosen role, then save the whole team.
    const p = await get<any>(`/projects/${projectId}`);
    const byRole = (r: string) => (p.members ?? []).filter((m: any) => m.role === r).map((m: any) => m.id);
    const members = byRole("member"), tls = byRole("tl"), pms = byRole("pm");
    const add = (ids: string[]) => [...new Set([...ids, userId])];
    const body = role === "pm" ? { memberIds: members, pmIds: add(pms) }
      : role === "tl" ? { memberIds: members, tlIds: add(tls) }
        : { memberIds: add(members) };
    if (await act.run(() => put(`/projects/${projectId}/members`, body), `Added ${userName.split(" ")[0]} to the project`)) onDone();
  };
  return (
    <Modal open onClose={onClose} title="Add to a project"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={!!act.busy} disabled={!projectId} onClick={save}>Add to project</Button></>}>
      <div className="grid gap-4">
        <Field label="Project">
          {list.isLoading ? <Spinner /> : options.length ? <Combobox value={projectId} onChange={setProjectId} placeholder="Pick a project" options={options} /> : <p className="text-[13px] text-[var(--muted)]">{canAssign ? "No projects to add to yet." : "You can only add people to projects you're the PM or Team Lead on, and you have none yet."}</p>}
        </Field>
        {canAssign && (
          <Field label="Role on the project">
            <Select value={role} onChange={(e) => setRole(e.target.value as any)}>
              <option value="member">Member</option>
              <option value="tl">Team Lead</option>
              <option value="pm">Project Manager</option>
            </Select>
          </Field>
        )}
        <ErrorNote error={act.err} />
      </div>
    </Modal>
  );
}

export const partLabel = (l: any) => (l.part === "first_half" ? "Half day, morning" : l.part === "second_half" ? "Half day, afternoon" : l.part === "short" ? `Short leave, ${formatMinutes(l.short_minutes ?? 0)}` : l.end_date !== l.start_date ? "Multiple days" : "Full day");

/** A person's (or several people's) sheets: one collapsible row per day, 20 days a page. */
/** Sheet entries with filters by status and kind of work. */
export function EntriesTable({ rows, name, showPerson }: { rows: any[]; name: string; showPerson?: boolean }) {
  const days = useMemo(() => daysFromEntries(rows), [rows]);
  const pg = usePaged(days, 20);
  const total = rows.reduce((a, r) => a + r.minutes, 0);
  return (
    <SheetDays days={pg.rows} showPerson={!!showPerson} exportName={name} empty="No sheets in these dates."
      totalLabel={<span>{days.length} {days.length === 1 ? "day" : "days"} · {rows.length} entries · Total <b className="tabnum text-[var(--text)]">{hrs(total)}</b></span>}
      footer={<div className="mt-3 rounded-2xl border border-[var(--line)] bg-[var(--card)]"><Pager {...pg} noun="days" /></div>} />
  );
}

/** Average rate and what their hours earned, for money roles: these dates and all time. */
function RateStrip({ rate }: { rate: any }) {
  const { money } = useSession();
  const cell = (label: string, value: string, sub?: string, rate?: boolean) => (
    <div className="min-w-0 px-5 py-4"><div className="text-[12.5px] font-medium text-[var(--muted)]">{label}</div><div className="mt-1 whitespace-nowrap text-[16px] font-semibold tabnum">{rate ? <RateBadge big value={value === "—" ? null : value} /> : value}</div>{sub && <div className="mt-0.5 truncate text-[12px] text-[var(--muted)]">{sub}</div>}</div>
  );
  const p = rate.period, a = rate.all;
  return (
    <section className="mb-6 grid overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] sm:grid-cols-2 lg:grid-cols-5 [&>div:not(:last-child)]:border-b sm:[&>div:not(:last-child)]:border-r [&>div]:border-[var(--line)] lg:[&>div]:border-b-0">
      <div className="flex items-center gap-3 bg-[var(--brand-soft)]/50 px-5 py-4"><span className="grid size-10 place-items-center rounded-xl bg-brand-gradient text-white"><Wallet className="size-5" /></span><div><div className="text-[13px] font-bold">Average rate</div><div className="text-[12px] text-[var(--muted)]">Their hours × each project's rate</div></div></div>
      {cell("In these dates", p?.rate_minor != null ? `${money(p.rate_minor)}/h` : "—", p?.minutes ? `over ${hrs(p.minutes)} approved` : "No approved hours", true)}
      {cell("All time", a?.rate_minor != null ? `${money(a.rate_minor)}/h` : "—", a?.minutes ? `over ${hrs(a.minutes)} approved` : undefined, true)}
      {cell("Earned in these dates", p ? money(p.revenue_minor) : "—", p && p.cost_minor ? `cost ${money(p.cost_minor)}` : undefined)}
      {cell("Margin in these dates", p && p.revenue_minor ? `${Math.round(((p.revenue_minor - p.cost_minor) / p.revenue_minor) * 100)}%` : "—", p ? money(p.revenue_minor - p.cost_minor) : undefined)}
    </section>
  );
}

/** Hours per work type, coloured by its kind (billable, in-house, no work). The kind is shown only when it says more than the name. */
function activityRows(list: { activity: string; category: string; minutes: number }[]) {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
  const m = new Map<string, { key: string; label: string; value: number; sub?: string; color?: string }>();
  for (const a of list) {
    // Group case-insensitively so a work type never splits into near-identical rows ("No Work" vs "No work").
    const key = norm(a.activity);
    const cat = CATS.find((c) => c.key === a.category);
    // When a row is named after its own work type, show it under that work type's canonical label,
    // so entries that carry an activity type and plain ones ("Billable" + "Billable") land in one row.
    const canon = CATS.find((c) => norm(c.label) === key);
    const existing = m.get(key);
    if (existing) existing.value += a.minutes;
    else m.set(key, { key, label: canon?.label ?? a.activity, value: a.minutes, sub: cat && norm(cat.label) !== key ? cat.label : undefined, color: cat?.color });
  }
  const total = [...m.values()].reduce((t, r) => t + r.value, 0) || 1;
  return [...m.values()].sort((a, b) => b.value - a.value).map((r) => ({ ...r, sub: [r.sub, `${Math.round((r.value / total) * 100)}%`].filter(Boolean).join(" · ") }));
}

/** What an Account Manager handles: the clients, projects, teams and departments they were given. */
function AccountsCard({ userId, onEdit }: { userId: string; onEdit: () => void }) {
  const q = useQuery({ queryKey: ["account-access", userId], queryFn: () => get<any>(`/users/${userId}/account-access`) });
  const groups = ([["Clients", "clients"], ["Projects", "projects"], ["Teams", "teams"], ["Departments", "departments"]] as const).filter(([, k]) => q.data?.[k]?.length);
  return (
    <div className="mb-5">
      <Card title="Accounts they handle" sub={q.data ? `${q.data.projectCount} ${q.data.projectCount === 1 ? "project" : "projects"} in all, with their invoices and payments` : undefined} actions={<Button size="sm" variant="secondary" onClick={onEdit}><Pencil />Change</Button>}>
        {q.isLoading ? <Spinner /> : groups.length ? (
          <dl className="grid gap-3 sm:grid-cols-2">
            {groups.map(([label, k]) => (
              <div key={k}><dt className="mb-1 text-[12.5px] text-[var(--muted)]">{label}</dt>
                <dd className="flex flex-wrap gap-1.5">{q.data[k].map((x: any) => <span key={x.id} className="rounded-md bg-[var(--bg)] px-2 py-0.5 text-[12.5px] font-semibold ring-1 ring-[var(--line)]">{x.name}</span>)}</dd></div>
            ))}
          </dl>
        ) : <p className="text-[13px] text-[var(--muted)]">Nothing given yet, so they see no clients or projects.</p>}
      </Card>
    </div>
  );
}
