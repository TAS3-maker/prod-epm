import { ReviewBadge } from "../components/EntryReview";
import React, { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Briefcase, Building2, Check, ChevronLeft, ChevronRight, Clock3, FileText, Folder, Link2, ListChecks, Pin, Plus, Radar, Send, StickyNote, Tag, Trash2, Undo2, Users } from "lucide-react";
import { Ring } from "../components/magic";
import { formatMinutes } from "@eszy/shared";
import { get, post, put, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { Choose, Combobox, Stat, Button, Card, ErrorNote, HoursInput, Input, PageHeader, Pill, Spinner, Table, Tabs, Textarea, cx, fmtDate, fmtDateTime, hrs, plainText, useRange, DateRange, useToast, RichText } from "../components/ui";
import { EntriesTable } from "./EmployeeDetail";
import { CATS } from "../components/Charts";

/** Client work, internal work (In-House, Product-Lab…), or time not on any project (no work, meetings, research). */
type Kind = "client" | "internal" | "nonproject";
interface Row { key: number; kind: Kind; projectId: string; taskId: string | null; minutes: number | null; description: string; source: string; activityTypeId: string | null; category: "billable" | "inhouse" | "no_work" | null; trackerId: string | null; offline: boolean; offlineReason: string; nonprojectActivityId: string | null; relatedProjectId: string | null; open?: boolean; existing?: boolean;
  /** The approver's decision on this entry (shown only; editing it clears an approval on the server). */
  review?: string | null; review_note?: string | null; reviewed_by_name?: string | null }
const KINDS: { id: Kind; label: string; icon: React.ReactNode; hint: string }[] = [
  { id: "client", label: "Client", icon: <Building2 />, hint: "Work for a client. Billable unless you pick in-house." },
  { id: "internal", label: "Internal", icon: <Folder />, hint: "Your company's own projects. Never billed." },
  { id: "nonproject", label: "Non-project", icon: <Clock3 />, hint: "No work, meetings, research and other time not on a project. Never billed." },
];
const QUICK = [30, 60, 120, 240, 480];
const blank = { taskId: null, minutes: null, description: "", source: "eszy", activityTypeId: null, category: null, trackerId: null, offline: false, offlineReason: "", nonprojectActivityId: null, relatedProjectId: null };
/** A new entry starts on client work if the person has a client project, then internal work, else non-project time. */
function newRow(projects: any[], np?: { projectId: string }): Row {
  const client = projects.find((p) => !p.isInternal), internal = projects.find((p) => p.isInternal);
  const kind: Kind = client ? "client" : internal ? "internal" : "nonproject";
  return { key: Date.now(), kind, projectId: (client ?? internal)?.id ?? np?.projectId ?? "", ...blank, open: true };
}

/** Client / Internal / Non-project, as a segmented control above the entry. Switching clears what doesn't fit the new kind. */
function KindPicker({ r, projects, np, set }: { r: Row; projects: any[]; np: { projectId: string }; set: (patch: Partial<Row>) => void }) {
  const pick = (k: Kind) => {
    if (k === r.kind) return;
    const first = k === "nonproject" ? null : projects.find((p) => (k === "internal") === !!p.isInternal);
    set({ ...blank, kind: k, projectId: k === "nonproject" ? np.projectId : first?.id ?? "", minutes: r.minutes, description: r.description });
  };
  return (
    <div role="radiogroup" aria-label="Kind of time" className="inline-flex rounded-xl bg-[var(--card)] p-1 ring-1 ring-[var(--line)]">
      {KINDS.map((k) => (
        <button key={k.id} type="button" role="radio" aria-checked={r.kind === k.id} title={k.hint} onClick={() => pick(k.id)}
          className={cx("flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition [&_svg]:size-4", r.kind === k.id ? "bg-brand-gradient text-white shadow-sm" : "text-[var(--muted)] hover:text-[var(--text)]")}>
          {k.icon}{k.label}
        </button>
      ))}
    </div>
  );
}

/** Time spent, with one-tap amounts. */
function TimeField({ r, locked, set, max }: { r: Row; locked: boolean; set: (patch: Partial<Row>) => void; max?: number }) {
  return (
    <label className="block"><Label icon={<Clock3 />} required>Time</Label>
      <HoursInput aria-label="Time spent" value={r.minutes} disabled={locked} maxMinutes={max} onChange={(m) => set({ minutes: m })} />
      {!locked && <span className="mt-1.5 flex flex-wrap gap-1">{QUICK.map((m) => (
        <button key={m} type="button" onClick={() => set({ minutes: m })} className={cx("rounded-full px-2 py-0.5 text-[12px] font-semibold ring-1 transition", r.minutes === m ? "bg-[var(--brand-soft)] text-[var(--brand)] ring-[var(--brand-2)]/50 dark:text-white" : "text-[var(--muted)] ring-[var(--line)] hover:text-[var(--text)]")}>{m < 60 ? `${m}m` : `${m / 60}h`}</button>
      ))}</span>}
    </label>
  );
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const shift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return iso(x); };

export function MySheet() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "day";
  const { me } = useSession();
  return (
    <>
      <PageHeader title="Timesheet" sub="Log the hours you worked each day. Your Team Lead approves the whole day." />
      <Tabs value={tab} onChange={(t) => setParams(t === "day" ? {} : { tab: t })} tabs={[{ id: "day", label: "Daily timesheet" }, { id: "week", label: "This week" }, { id: "history", label: "My sheet history" }]} />
      {tab === "day" && <DaySheet />}
      {tab === "week" && <WeekView userId={me!.user.id} onOpen={(d) => setParams({ date: d })} />}
      {tab === "history" && <History userId={me!.user.id} />}
    </>
  );
}

/** Week table like the old EPM: billable, non-billable and leave hours, available or overtime, and the day's total. */
function WeekView({ userId, onOpen }: { userId: string; onOpen: (d: string) => void }) {
  const { me } = useSession();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());
  const [start, setStart] = useState(() => { const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); return shift(today, -((dow - me!.settings.locale.weekStartsOn + 7) % 7)); });
  const q = useQuery({ queryKey: ["my-week", start], queryFn: () => get(`/reporting/person/${userId}${qs({ from: start, to: shift(start, 6) })}`) });
  if (q.isLoading || !q.data) return <Spinner page />;
  const days = q.data.stats.days as any[];
  const byDay = (d: string, cat?: string) => q.data.entries.filter((e: any) => e.date === d && (!cat || e.category === cat)).reduce((a: number, e: any) => a + e.minutes, 0);
  const sum = (f: (d: any) => number) => days.reduce((a, d) => a + f(d), 0);
  const leaveOf = (d: any) => (["leave"].includes(d.status) ? me!.settings.policies.dailyMinimumMinutes : d.status === "half_leave" ? Math.round(me!.settings.policies.dailyMinimumMinutes / 2) : 0);
  return (
    <Card title={`Week of ${fmtDate(start)}`} actions={<><Button size="sm" variant="secondary" onClick={() => setStart(shift(start, -7))} aria-label="Previous week"><ChevronLeft className="size-4" /></Button><Button size="sm" variant="secondary" onClick={() => setStart(shift(start, 7))} disabled={shift(start, 7) > today} aria-label="Next week"><ChevronRight className="size-4" /></Button></>}>
      <Table head={["Date", "Day", "Bill hrs", "Non-bill hrs", "Leave hrs", "Avail / OT", "Day total", "Status", ""]}>
        {days.map((d) => {
          const total = byDay(d.date), bill = byDay(d.date, "billable");
          const diff = total - d.expected;
          return (
            <tr key={d.date} className={cx(d.date === today && "bg-[var(--brand-soft)]/50")}>
              <td className="font-semibold">{fmtDate(d.date, { day: "numeric", month: "short" })}</td>
              <td className="text-[var(--muted)]">{fmtDate(d.date, { weekday: "long" })}{d.wfh && <span className="ml-1.5 text-[12px]">(WFH)</span>}{d.holiday && <span className="ml-1.5 text-[12px]">({d.holiday})</span>}</td>
              <td className="tabnum">{hrs(bill)}</td><td className="tabnum">{hrs(total - bill)}</td><td className="tabnum">{hrs(leaveOf(d))}</td>
              <td className={cx("tabnum font-semibold", d.expected && diff < 0 ? "text-[#9c3a19]" : diff > 0 ? "text-[#17623f]" : "")}>{d.expected || total ? `${diff >= 0 ? "+" : "−"}${formatMinutes(Math.abs(diff))}` : "—"}</td>
              <td className="font-bold tabnum">{hrs(total)}<span className="font-normal text-[var(--muted)]"> / {hrs(d.expected)}</span></td>
              <td><Pill status={d.sheet ?? (d.status === "non_working" || d.status === "holiday" ? "none" : d.status === "future" ? "none" : "none")}>{d.sheet ? undefined : ({ non_working: "Weekend", holiday: "Holiday", leave: "On leave", future: "—" } as any)[d.status] ?? "Not filled"}</Pill></td>
              <td className="text-right">{d.date <= today && <Button size="sm" variant="ghost" onClick={() => onOpen(d.date)}>Open</Button>}</td>
            </tr>
          );
        })}
        <tr className="bg-[var(--bg)] font-bold"><td colSpan={2}>Week total</td><td className="tabnum">{hrs(sum((d) => byDay(d.date, "billable")))}</td><td className="tabnum">{hrs(sum((d) => byDay(d.date) - byDay(d.date, "billable")))}</td><td className="tabnum">{hrs(sum(leaveOf))}</td><td className="tabnum">{(() => { const v = sum((d) => byDay(d.date) - d.expected); return `${v >= 0 ? "+" : "−"}${formatMinutes(Math.abs(v))}`; })()}</td><td className="tabnum">{hrs(sum((d) => byDay(d.date)))} / {hrs(sum((d) => d.expected))}</td><td colSpan={2} /></tr>
      </Table>
      <p className="mt-3 text-[12.5px] text-[var(--muted)]">Bill hrs are hours on billable work types for clients. Non-bill hrs are in-house and no-work hours. {CATS.length} kinds of work are set per work type in Settings.</p>
    </Card>
  );
}

function History({ userId }: { userId: string }) {
  const [range, setRange] = useRange("month");
  const q = useQuery({ queryKey: ["my-history", range.from, range.to], queryFn: () => get(`/reporting/person/${userId}${qs({ from: range.from, to: range.to })}`) });
  return (
    <>
      <div className="mb-4"><DateRange value={range} onChange={setRange} /></div>
      {q.isLoading || !q.data ? <Spinner /> : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Stat label="Logged" value={hrs(q.data.stats.logged)} sub={`${hrs(q.data.stats.expected ?? 0)} expected`} />
            <Stat label="Approved" value={hrs(q.data.stats.approved)} tone="paid" />
            <Stat label="Waiting for approval" value={hrs(q.data.stats.pending ?? 0)} tone="amber" />
            <Stat label="Billable (approved)" value={hrs(q.data.stats.billable)} />
            <Stat label="In-house (approved)" value={hrs(q.data.stats.inhouse)} />
            <Stat label="Leave" value={hrs(q.data.stats.leave ?? 0)} />
          </div>
          <EntriesTable rows={q.data.entries} name="my-sheet-history" />
        </>
      )}
    </>
  );
}

function DaySheet() {
  const [params, setParams] = useSearchParams();
  const { me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const date = params.get("date") ?? new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());
  const q = useQuery({ queryKey: ["sheet", date], queryFn: () => get(`/sheets/day${qs({ date })}`) });
  const weekStart = useMemo(() => { const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); return shift(date, -((dow - me!.settings.locale.weekStartsOn + 7) % 7)); }, [date, me]);
  const week = useQuery({ queryKey: ["sheet-week", weekStart], queryFn: () => get<any[]>(`/sheets/mine${qs({ from: weekStart, to: shift(weekStart, 6) })}`) });

  const [rows, setRows] = useState<Row[]>([]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState<"save" | "submit" | null>(null);
  useEffect(() => {
    if (!q.data) return;
    const np = q.data.nonProject?.projectId;
    const kindOf = (pid: string): Kind => (pid === np ? "nonproject" : q.data.projects.find((x: any) => x.id === pid)?.isInternal ? "internal" : "client");
    setRows(q.data.entries.map((e: any, i: number) => ({ key: i, kind: kindOf(e.project_id), projectId: e.project_id, taskId: e.task_id, minutes: e.minutes, description: e.description, source: e.source,
      activityTypeId: e.activity_type_id, category: e.chosen_category ?? e.category ?? null, trackerId: e.tracker_id, offline: e.offline, offlineReason: e.offline_reason,
      nonprojectActivityId: e.nonproject_activity_id ?? null, relatedProjectId: e.related_project_id ?? null, open: false, existing: true,
      review: e.review, review_note: e.review_note, reviewed_by_name: e.reviewed_by_name })));
    setErr(null);
    if (!q.data.entries.length && !(q.data.sheet && ["submitted", "approved"].includes(q.data.sheet.status)) && q.data.editable) {
      setRows([newRow(q.data.projects, q.data.nonProject)]);
    }
  }, [q.data]);

  // The form on the left always has an entry ready: once one is added (or an edit is closed), a fresh one takes its place.
  useEffect(() => {
    if (!q.data || !q.data.editable || (q.data.sheet && ["submitted", "approved"].includes(q.data.sheet.status))) return;
    if (!rows.some((r) => r.open)) setRows((rs) => (rs.some((r) => r.open) ? rs : [...rs, newRow(q.data.projects, q.data.nonProject)]));
  }, [rows, q.data]);

  if (q.isLoading || !q.data) return <Spinner page />;
  const d = q.data;
  const locked = (d.sheet && ["submitted", "approved"].includes(d.sheet.status)) || !d.editable;
  const total = rows.reduce((a, r) => a + (r.minutes ?? 0), 0);
  const expected = d.expected.minutes as number;
  const projects = d.projects as any[];
  const trackersOf = (id: string): any[] => projects.find((x) => x.id === id)?.trackers ?? [];
  const np = d.nonProject as { projectId: string; activities: any[] };
  // Every project an entry can point at, including the hidden "Non-project time" one, for names and kinds of work.
  const allProjects = [...projects, { id: np.projectId, name: "Non-project", isInternal: true, tasks: [] }];
  const npAct = (r: Row) => np.activities.find((a) => a.id === r.nonprojectActivityId);
  const go = (n: number) => setParams({ date: shift(date, n) });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me!.settings.locale.timezone }).format(new Date());

  const save = async (andSubmit: boolean) => {
    setErr(null); setBusy(andSubmit ? "submit" : "save");
    try {
      const noActivity = rows.filter((r) => r.kind === "nonproject" && r.minutes && !r.nonprojectActivityId).length;
      if (noActivity) throw new Error("Pick an activity for the non-project time, e.g. Team meeting or Waiting for client.");
      const entries = rows.filter((r) => r.projectId && r.minutes).map((r) => ({ projectId: r.projectId, taskId: r.taskId, minutes: r.minutes!, description: r.description, source: r.source,
        activityTypeId: r.activityTypeId, category: simple ? (r.kind === "nonproject" ? r.category ?? defaultCat(r.projectId) : fitCat(r)) : null, trackerId: r.trackerId, offline: r.offline, offlineReason: r.offlineReason,
        nonprojectActivityId: r.kind === "nonproject" ? r.nonprojectActivityId : null, relatedProjectId: r.kind === "nonproject" ? r.relatedProjectId : null }));
      if (andSubmit) {
        const missing = rows.filter((r) => r.projectId && r.minutes && !r.description.trim()).length;
        if (missing) throw new Error(`Add a narration (what you did) to ${missing === 1 ? "the entry" : `all ${missing} entries`} before submitting.`);
        const noTracker = rows.filter((r) => r.minutes && !r.offline && !r.trackerId && trackersOf(r.projectId).length).length;
        if (noTracker) throw new Error("Pick the tracking ID for every tracked entry.");
      }
      await put("/sheets/day", { date, entries });
      if (andSubmit) { await post("/sheets/day/submit", { date }); toast("Sheet submitted to your TL"); } else toast("Saved");
      qc.invalidateQueries({ queryKey: ["sheet", date] }); qc.invalidateQueries({ queryKey: ["sheet-week"] }); qc.invalidateQueries({ queryKey: ["dashboard"] });
      setRows((rs) => rs.filter((r) => r.projectId && r.minutes).map((r) => ({ ...r, open: false, existing: true })));
    } catch (e) { setErr(e); } finally { setBusy(null); }
  };
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));

  const simple = d.workTypeMode !== "detailed";
  const defaultCat = (pid: string) => (projects.find((x) => x.id === pid)?.isInternal ? "inhouse" : "billable") as Row["category"];
  /** The kinds of work a project allows: client projects are billable, internal ones in-house. No work is logged under
   *  Non-project; an older internal entry marked no work keeps it. */
  const catsFor = (pid: string, cur?: string | null) => (projects.find((x) => x.id === pid)?.isInternal ? (cur === "no_work" ? ["inhouse", "no_work"] : ["inhouse"]) : ["billable"]);
  /** The row's kind of work, kept to what its project allows (an old in-house entry on a client project becomes billable). */
  const fitCat = (r: Row) => (r.category && catsFor(r.projectId, r.category).includes(r.category) ? r.category : defaultCat(r.projectId));
  const catOf = (r: Row) => {
    if (r.kind === "nonproject") return npAct(r)?.category ?? "no_work";
    if (simple) return fitCat(r) ?? "billable";
    const p = projects.find((x) => x.id === r.projectId);
    if (p?.isInternal) return "inhouse";
    return d.activityTypes.find((a: any) => a.id === r.activityTypeId)?.category ?? "billable";
  };
  const byCat = CATS.map((c) => ({ ...c, minutes: rows.filter((r) => catOf(r) === c.key).reduce((x, r) => x + (r.minutes ?? 0), 0) }));
  // More than the day needs: not saved while the company limits a day to its hours.
  const over = !!me!.settings.policies.dayLimit && expected > 0 && total > expected;
  const tone = over ? "over" : expected && total >= expected ? "ok" : undefined;
  const status = d.sheet?.status ?? "none";
  const saved = rows.filter((r) => locked || !r.open);
  const editing = locked ? [] : rows.filter((r) => r.open).slice(0, 1);
  const showForm = !locked && d.editable;

  const dayName = new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" });
  const dayDate = new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC" });
  const left = Math.max(0, expected - total);

  return (
    <>
      {/* Day header: a dark summary card (matching the dashboard) with the day, the week at a glance, and the hours — leave/WFH included. */}
      <section className="relative mb-5 overflow-hidden rounded-3xl border border-transparent bg-[#0b0912] p-5 text-white dark:border-white/10 dark:bg-[linear-gradient(135deg,#120d1f,#0b0912)] shadow-[0_30px_80px_-40px_rgb(109_40_217/.9)] sm:p-6 animate-fade-up">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-32 size-96 rounded-full bg-[#7c3aed]/45 blur-[100px]" />
        <div aria-hidden className="pointer-events-none absolute -bottom-40 left-1/3 size-80 rounded-full bg-[#c026d3]/20 blur-[100px]" />
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:36px_36px] [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_70%)]" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <button onClick={() => go(-1)} aria-label="Previous day" className="grid size-8 place-items-center rounded-lg text-white/70 ring-1 ring-white/15 transition hover:bg-white/10 hover:text-white"><ChevronLeft className="size-4" /></button>
              <button onClick={() => go(1)} disabled={date >= today} aria-label="Next day" className="grid size-8 place-items-center rounded-lg text-white/70 ring-1 ring-white/15 transition hover:bg-white/10 hover:text-white disabled:opacity-40"><ChevronRight className="size-4" /></button>
              <Input type="date" value={date} max={today} onChange={(e) => e.target.value && setParams({ date: e.target.value })} className="h-8 w-[150px] text-[13px] text-[var(--text)] [color-scheme:light]" aria-label="Pick a day" />
              {date !== today && <button onClick={() => setParams({ date: today })} className="rounded-lg px-2.5 py-1 text-[13px] font-semibold text-white/80 transition hover:bg-white/10 hover:text-white">Today</button>}
            </div>
            <h2 className="mt-3 font-display text-[clamp(20px,2.4vw,26px)] font-bold leading-tight tracking-[-0.02em]">{dayName}<span className="font-semibold text-white/55">, {dayDate}</span></h2>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-[13.5px] text-white/70">
              <span className={cx("size-2 rounded-full", status === "approved" ? "bg-[#34d399]" : status === "submitted" ? "bg-[#b25cff]" : status === "rejected" ? "bg-[#fb923c]" : "bg-white/40")} />
              {({ approved: "Approved", submitted: "Submitted, waiting for your TL", rejected: "Sent back — fix and resubmit", draft: "Draft, not submitted", none: "Not started" } as Record<string, string>)[status] ?? "Not started"}
              <span className="text-white/30">·</span>
              <span>{d.expected.reason}{d.expected.reason.startsWith("WFH") ? "" : d.expected.minutes ? " · from office" : ""}</span>
            </p>
            {/* Hours left on the project being logged right now, shown here in the bar. Capped projects get a bar; uncapped say so. */}
            {(() => {
              const er = editing[0];
              const pj = er && allProjects.find((x) => x.id === er.projectId);
              if (!pj || pj.id === np.projectId) return null;
              const rem = pj.remaining;
              if (!rem || rem.projectCap == null) return (
                <div className="mt-3 flex max-w-sm items-center gap-2 rounded-xl border border-white/10 bg-white/[.04] px-3 py-2 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate font-semibold">{pj.name}</span>
                  <span className="shrink-0 text-white/50">no hour cap</span>
                </div>
              );
              const pct = Math.min(100, (rem.projectUsed / Math.max(1, rem.projectCap)) * 100);
              return (
                <div className="mt-3 max-w-sm rounded-xl border border-white/10 bg-white/[.04] px-3 py-2">
                  <div className="flex items-center justify-between gap-3 text-[12.5px]"><span className="truncate font-semibold">{pj.name}</span><span className="shrink-0 tabnum text-white/80">{formatMinutes(Math.max(0, rem.projectLeft))} left</span></div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10"><div className={cx("h-full rounded-full", pct >= 100 ? "bg-[#fb7185]" : "bg-[#b25cff]")} style={{ width: `${pct}%` }} /></div>
                  {rem.periodCap != null && <div className="mt-1 text-[11.5px] text-white/50">{formatMinutes(Math.max(0, rem.periodLeft))} left this period</div>}
                </div>
              );
            })()}
          </div>
          <div className="flex items-center gap-5 rounded-2xl border border-white/10 bg-white/[.04] p-4 backdrop-blur">
            <Ring value={total} max={expected || 1} size={100} stroke={10} tone={tone}>
              <div className="text-center"><div className="font-display text-[15px] font-bold leading-none tabnum">{formatMinutes(total)}</div><div className="mt-0.5 text-[10.5px] text-white/50">{expected ? `of ${formatMinutes(expected)}` : "day off"}</div></div>
            </Ring>
            <dl className="grid min-w-[9rem] gap-1.5 text-[13px]">
              <div className="flex justify-between gap-6"><dt className="text-white/55">{left ? "To log" : expected ? "Done" : "Logged"}</dt><dd className={cx("font-semibold tabnum", left ? "text-[#fdba74]" : "text-[#6ee7b7]")}>{left ? formatMinutes(left) : expected ? "Day complete" : formatMinutes(total)}</dd></div>
              {byCat.filter((c) => c.minutes > 0).map((c) => <div key={c.key} className="flex justify-between gap-6"><dt className="flex items-center gap-1.5 text-white/55"><i className="size-2 rounded-full" style={{ background: c.color }} />{c.label}</dt><dd className="font-semibold tabnum">{formatMinutes(c.minutes)}</dd></div>)}
              {d.expected.reason?.startsWith("WFH") && <div className="flex justify-between gap-6"><dt className="text-white/55">Work from home</dt><dd className="font-semibold tabnum text-[#c4b5fd]">{formatMinutes(expected)}</dd></div>}
              {(d.away?.leaveMinutes ?? 0) > 0 && <div className="flex justify-between gap-6"><dt className="text-white/55">Leave</dt><dd className="font-semibold tabnum text-[#c4b5fd]">{formatMinutes(d.away.leaveMinutes)}</dd></div>}
              {(d.away?.holidayMinutes ?? 0) > 0 && <div className="flex justify-between gap-6"><dt className="text-white/55">{d.away?.holiday ?? "Holiday"}</dt><dd className="font-semibold tabnum">{formatMinutes(d.away.holidayMinutes)}</dd></div>}
              {(d.away?.eventMinutes ?? 0) > 0 && <div className="flex justify-between gap-6"><dt className="text-white/55">Events{d.away?.events?.length ? ` (${d.away.events.length})` : ""}</dt><dd className="font-semibold tabnum">{formatMinutes(d.away.eventMinutes)}</dd></div>}
              {!total && !(d.away?.leaveMinutes || d.away?.eventMinutes || d.away?.holidayMinutes) && <div className="text-white/45">Nothing logged yet</div>}
            </dl>
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-7 gap-1.5">
          {(week.data ?? []).map((w) => {
            const on = w.date === date, isToday = w.date === today;
            const fill = w.expected ? Math.min(1, w.minutes / w.expected) : w.minutes ? 1 : 0;
            const dot = w.status === "approved" ? "bg-[#34d399]" : w.status === "submitted" ? "bg-[#b25cff]" : w.status === "rejected" ? "bg-[#fb923c]" : w.status === "draft" ? "bg-[#fbbf24]" : "";
            return (
              <button key={w.date} onClick={() => setParams({ date: w.date })} disabled={w.date > today}
                className={cx("rounded-xl px-2.5 py-2 text-left transition disabled:opacity-35", on ? "bg-[#b25cff]/20 ring-1 ring-[#b25cff]" : "bg-white/[.06] ring-1 ring-white/10 hover:bg-white/[.1] hover:ring-white/20")}>
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-white/55">
                  <span className={cx(on && "text-white")}>{new Date(`${w.date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })} {new Date(`${w.date}T00:00:00Z`).getUTCDate()}</span>
                  {dot ? <i className={cx("size-1.5 rounded-full", dot)} /> : isToday ? <span className="text-[10px] font-bold uppercase text-[#c4b5fd]">Today</span> : null}
                </div>
                <div className={cx("mt-0.5 text-[13.5px] font-bold tabnum text-white", !w.minutes && "font-normal text-white/40")}>{w.minutes ? formatMinutes(w.minutes) : "—"}</div>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10"><div className={cx("h-full rounded-full", fill >= 1 ? "bg-[#34d399]" : "bg-[#b25cff]")} style={{ width: `${fill * 100}%` }} /></div>
              </button>
            );
          })}
        </div>
      </section>

      {!d.editable && !(d.sheet && ["submitted", "approved"].includes(d.sheet.status)) && <BackdateRequest date={date} request={d.request} onDone={() => qc.invalidateQueries({ queryKey: ["sheet", date] })} />}
      {status === "rejected" && <Notice tone="late" icon={<Undo2 />}>Your TL sent this sheet back. Fix the entries and submit again.</Notice>}
      {!d.hasApprover && <Notice tone="late" icon={<Users />}>You're not in a team with a Team Lead yet, so nobody can approve your sheet. Ask HR to add you to a team or set your reporting manager.</Notice>}
      {projects.length === 0 && !np ? (
        <Card>
          <div className="grid place-items-center px-6 py-10 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-brand-gradient text-white"><Briefcase className="size-6" /></span>
            <p className="mt-4 font-display text-[14.5px] font-bold">You're not on any active project yet</p>
            <p className="mt-1 max-w-md text-[13.5px] text-[var(--muted)]">Your Project Manager or Team Lead adds you to the projects you work on. Once they do, you can log hours on them here.</p>
          </div>
        </Card>
      ) : (
        /* Layout B: the entry form on the left stays in view; the day's entries, totals and Submit are on the right. */
        <div className={cx("grid items-start gap-5", showForm && "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]")}>
          {showForm && (
            <div className="flex flex-col gap-5">
              <section className="flex flex-1 flex-col rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 shadow-[0_1px_2px_rgba(16,24,40,.05)]">
                {editing.map((r) => {
                  const p = allProjects.find((x) => x.id === r.projectId);
                  const mine = (p?.tasks ?? []).filter((t: any) => t.mine);
                  const others = (p?.tasks ?? []).filter((t: any) => !t.mine);
                  const ready = !!(r.projectId && r.minutes && r.description.trim() && (r.kind !== "nonproject" || r.nonprojectActivityId));
                  const add = () => setRows((rs) => [...rs.map((x) => (x.key === r.key ? { ...x, open: false, existing: true } : x)), ...(r.existing ? [] : [{ ...newRow(projects, np), kind: r.kind, projectId: r.kind === "nonproject" ? np.projectId : r.projectId, key: Date.now() + 1 }])]);
                  return (
                    <div key={r.key} className="flex flex-1 flex-col gap-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[14px] font-semibold">{r.existing ? "Edit entry" : "Log time"}</h3>
                        {r.existing && <button type="button" className="text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--text)]" onClick={() => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, open: false } : x)))}>Cancel</button>}
                      </div>
                      <KindPicker r={r} projects={projects} np={np} set={(patch) => set(r.key, patch)} />
                      <EntryFields r={r} p={p} mine={mine} others={others} locked={false} set={(patch) => set(r.key, patch)} projects={r.kind === "nonproject" ? projects : projects.filter((x) => (r.kind === "internal") === !!x.isInternal)} np={np}
                        simple={simple} cats={catsFor(r.projectId, r.category)} cat={catOf(r)} activityTypes={d.activityTypes} requireType={d.requireActivityType}
                        onSubmit={ready ? add : undefined} maxEntry={expected || undefined} />
                      <div className="mt-auto flex items-center gap-2 pt-1">
                        <Button className="flex-1" disabled={!ready} title={ready ? undefined : r.kind === "nonproject" ? "Pick an activity and fill in the time and note" : "Fill in the project, time and what you did"} onClick={add}>{r.existing ? <><Check className="size-4" />Update entry</> : <><Plus className="size-4" />Add entry</>}</Button>
                        {!r.existing && <Button variant="ghost" onClick={() => set(r.key, { ...blank, kind: r.kind, projectId: r.projectId })}>Clear</Button>}
                      </div>
                    </div>
                  );
                })}
              </section>
            </div>
          )}

          <div className="flex min-w-0 flex-col gap-5">
            <section className="flex flex-col rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_1px_2px_rgba(16,24,40,.05)]">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
                <div>
                  <h3 className="text-[14px] font-semibold">{date === today ? "Today's entries" : "Entries"}{saved.length > 0 && <span className="ml-1.5 text-[var(--muted)] tabnum">· {saved.length}</span>}</h3>
                  <p className="text-[13px] text-[var(--muted)]">{locked ? (status === "approved" ? "Approved. Ask your TL if something needs changing." : status === "submitted" ? "Submitted and waiting for your TL." : "This day can't be changed.") : saved.length ? "Click an entry to change it." : "Entries you add show up here."}</p>
                  {d.sheet?.submitted_at && <p className="mt-0.5 text-[12px] text-[var(--muted)]">Submitted {fmtDateTime(d.sheet.submitted_at)}{d.sheet.decided_at && <> · {status === "approved" ? "Approved" : status === "rejected" ? "Sent back" : "Decided"}{d.sheet.decided_by_name ? ` by ${d.sheet.decided_by_name}` : ""} {fmtDateTime(d.sheet.decided_at)}</>}</p>}
                </div>
                <SheetSteps status={status} />
              </header>
              <div className="max-h-[28rem] overflow-y-auto overflow-x-hidden px-5 py-2 scrollbar-thin">
                {saved.length ? (
                  <ul className="divide-y divide-[var(--line)]">
                    {saved.map((r) => {
                      const p = allProjects.find((x) => x.id === r.projectId);
                      const c = CATS.find((x) => x.key === catOf(r))!;
                      const editingThis = !locked && rows.some((x) => x.key === r.key && x.open);
                      return (
                        <li key={r.key} className={cx("group flex items-center gap-2 py-2.5", editingThis && "opacity-50")}>
                          <EntrySummary r={r} p={p} cat={c} task={r.kind === "nonproject" ? projects.find((x) => x.id === r.relatedProjectId)?.name : (p?.tasks ?? []).find((t: any) => t.id === r.taskId)?.title} activity={r.kind === "nonproject" ? npAct(r)?.name : d.activityTypes.find((a: any) => a.id === r.activityTypeId)?.name}
                            onEdit={locked ? undefined : () => setRows((rs) => rs.filter((x) => !(x.open && !x.existing && !x.minutes && !x.description.trim())).map((x) => (x.key === r.key ? { ...x, open: true } : x.existing ? { ...x, open: false } : x)))} />
                          {!locked && <button aria-label="Remove entry" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--muted)] opacity-0 transition hover:bg-[#fbe4da] hover:text-[#9c3a19] group-hover:opacity-100 focus:opacity-100"><Trash2 className="size-4" /></button>}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="grid place-items-center py-10 text-center">
                    <Clock3 className="size-6 text-[var(--muted)]" />
                    <p className="mt-2 text-[13.5px] font-semibold">{locked ? "No entries on this sheet" : "Nothing logged yet"}</p>
                    {!locked && <p className="mt-0.5 text-[13px] text-[var(--muted)]">Fill in the form on the left and press Add entry.</p>}
                  </div>
                )}
              </div>
              <footer className="flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-[var(--line)] bg-[var(--bg)]/50 px-5 py-3.5">
                <div className="min-w-[12rem] flex-1">
                  <div className="tabnum"><span className="font-display text-[16px] font-bold">{formatMinutes(total)}</span> <span className="text-[13px] text-[var(--muted)]">of {formatMinutes(expected)}{left ? ` · ${formatMinutes(left)} to go` : ""}</span></div>
                  {!locked && over && <p className="mt-1 text-[12.5px] font-semibold text-[#b4441f]">A day can have at most {formatMinutes(expected)}. Take off {formatMinutes(total - expected)} to save it.</p>}
                  {expected > 0 && <div className="mt-1.5 h-1.5 max-w-xs overflow-hidden rounded-full bg-black/[.07] dark:bg-white/10"><div className={cx("h-full rounded-full transition-all", total >= expected ? "bg-[#1c7a4f]" : "bg-brand-gradient")} style={{ width: `${Math.min(100, (total / expected) * 100)}%` }} /></div>}
                  {d.selfApprove && !locked && <p className="mt-1.5 text-[12px] text-[var(--muted)]">You approve your own sheet in Sheet approvals after submitting.</p>}
                </div>
                {!locked && <div className="flex gap-2"><Button variant="secondary" busy={busy === "save"} onClick={() => save(false)} disabled={over}>Save draft</Button><Button busy={busy === "submit"} onClick={() => save(true)} disabled={!d.hasApprover || (over)}><Send className="size-4" />Submit day</Button></div>}
              </footer>
              {err ? <div className="px-5 pb-4"><ErrorNote error={err} /></div> : null}
            </section>
                        <SheetRules />
            <SheetNotes />
          </div>
        </div>
      )}
    </>
  );
}

/** Days older than the edit window need the TL's OK first. */
function BackdateRequest({ date, request, onDone }: { date: string; request: any; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<unknown>(null);
  if (request?.status === "pending") return <p className="mb-4 rounded-lg bg-[#e3ecff] p-3 text-sm text-[#2747a8]">You asked to fill this day. Waiting for your TL.</p>;
  return (
    <div className="mb-4 rounded-xl border border-[var(--line)] p-4">
      <p className="mb-2 font-semibold">This day is outside the edit window.</p>
      <p className="mb-3 text-sm text-[var(--muted)]">{request?.status === "rejected" ? "Your last request was declined. You can ask again." : request?.status === "approved" ? "Your approval has expired. Ask again." : "Ask your TL to let you fill it."}</p>
      <div className="flex flex-wrap gap-2">
        <Input placeholder="Why is it late?" value={reason} onChange={(e) => setReason(e.target.value)} className="min-w-60 flex-1" />
        <Button disabled={reason.length < 3} onClick={async () => { setErr(null); try { await post("/sheet-requests", { date, reason }); onDone(); } catch (e) { setErr(e); } }}>Ask to fill this day</Button>
      </div>
      <ErrorNote error={err} />
    </div>
  );
}


// =====================================================================================================
// One entry on the daily sheet
// =====================================================================================================
const CAT_LABEL: Record<string, { label: string; hint: string }> = {
  billable: { label: "Billable", hint: "Work for the client" },
  inhouse: { label: "In-house", hint: "Meetings, training, internal work" },
  no_work: { label: "No work", hint: "Waiting, no task, idle" },
};

function Label({ icon, children, required }: { icon: React.ReactNode; children: React.ReactNode; required?: boolean }) {
  return <span className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--muted)] [&_svg]:size-3.5">{icon}{children}{required && <span className="text-[#b4441f]" aria-hidden>*</span>}</span>;
}

/**
 * The fields of one entry, each labelled so nobody has to guess: project and time, task and kind of work, tracking, and narration.
 * Tracking depends on the project: an hourly client project with tracking IDs asks which one the hours were tracked on.
 */
function EntryFields({ r, p, mine, others, locked, set, projects, np, simple, cats, cat, activityTypes, requireType, onSubmit, maxEntry }: {
  r: Row; p: any; mine: any[]; others: any[]; locked: boolean; set: (patch: Partial<Row>) => void; projects: any[]; np: { projectId: string; activities: any[] }; simple: boolean; cats: string[]; cat: string;
  activityTypes: any[]; requireType: boolean; onSubmit?: () => void; maxEntry?: number;
}) {
  if (r.kind === "nonproject") return <NonProjectFields r={r} locked={locked} set={set} np={np} projects={projects} onSubmit={onSubmit} maxEntry={maxEntry} />;
  // Tracking is asked only on hourly client projects that have tracking IDs set up (e.g. an Upwork contract): the
  // options are those IDs. Other projects' hours are simply logged here.
  const trackers: any[] = p?.trackers ?? [];
  const hourly = p?.type === "hourly" && !p?.isInternal && trackers.length > 0;
  const types = activityTypes.filter((a: any) => cats.includes(a.category ?? "billable"));
  return (
    <div className="grid gap-4">
      {/* 1 — which project */}
      <div className="min-w-0"><Label icon={<Briefcase />} required>Project</Label>
        <Combobox aria-label="Project" value={r.projectId || null} clearable={false} disabled={locked || !projects.length} searchPlaceholder="Search projects"
          placeholder={projects.length ? "Pick a project" : r.kind === "internal" ? "You're not on any internal project" : "You're not on any client project"}
          onChange={(v) => { if (!v) return; const t = projects.find((x) => x.id === v)?.trackers ?? []; set({ projectId: v, taskId: null, category: null, activityTypeId: null, offline: false, offlineReason: "", trackerId: t.length === 1 ? t[0].id : null, source: "eszy" }); }}
          options={projects.map((x) => ({ value: x.id, label: x.name, sub: x.clientName ?? x.client_name ?? undefined }))} />
      </div>

      {/* 2 — how long + what kind of work, the two things every entry needs */}
      <div className="grid gap-3 sm:grid-cols-2">
        <TimeField r={r} locked={locked} set={set} max={maxEntry} />
        <div className="min-w-0"><Label icon={<Tag />} required={simple || requireType}>Work type</Label>
          {simple ? (
            <div role="radiogroup" aria-label="Work type" className={cx("grid h-10 gap-1 rounded-xl border border-[var(--line)] bg-[var(--card)] p-1", cats.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
              {cats.map((k) => {
                const on = cat === k;
                const c = CATS.find((x) => x.key === k)!;
                return (
                  <button key={k} type="button" role="radio" aria-checked={on} disabled={locked} title={CAT_LABEL[k].hint} onClick={() => set({ category: k as Row["category"] })}
                    className={cx("flex items-center justify-center gap-2 rounded-lg text-[13px] font-semibold transition disabled:cursor-default", on ? "bg-[var(--brand-soft)] text-[var(--text)] ring-1 ring-[var(--brand-2)]/30" : "text-[var(--muted)] hover:text-[var(--text)]")}>
                    <i className="block size-2 rounded-full" style={{ background: c.color }} />{CAT_LABEL[k].label}
                  </button>
                );
              })}
            </div>
          ) : (
            <Combobox aria-label="Work type" value={r.activityTypeId} disabled={locked} clearable={!requireType} placeholder={requireType ? "Pick a work type" : "No particular work type"}
              onChange={(v) => set({ activityTypeId: v })} options={types.map((a: any) => ({ value: a.id, label: a.name }))} />
          )}
        </div>
      </div>

      {/* 3 — optional details: a specific task, and tracking for marketplace work */}
      <div className="min-w-0"><Label icon={<ListChecks />}>Task <span className="font-normal text-[var(--muted)]">· optional</span></Label>
        <Combobox aria-label="Task" value={r.taskId} disabled={locked || !p?.tasks?.length} searchPlaceholder="Search tasks"
          placeholder={p?.tasks?.length ? "No particular task" : "This project has no open tasks"} onChange={(v) => set({ taskId: v })}
          options={[...mine.map((t: any) => ({ value: t.id, label: taskLabel(t), sub: "Assigned to you" })), ...others.filter((t: any) => taskLeft(t) !== 0 || t.id === r.taskId).map((t: any) => ({ value: t.id, label: taskLabel(t) }))]} />
        {(() => { const t = p?.tasks?.find((x: any) => x.id === r.taskId); if (!t || t.estimated_minutes == null) return null; const left = taskLeft(t)!; const over = (r.minutes ?? 0) > left;
          return <span className={cx("mt-1 block text-[12.5px]", over ? "font-semibold text-[#b4441f]" : "text-[var(--muted)]")}>{over ? `This task has only ${formatMinutes(left)} left of its ${formatMinutes(t.estimated_minutes)}. Ask your PM for more hours.` : `${formatMinutes(left)} left on this task (of ${formatMinutes(t.estimated_minutes)})`}</span>; })()}
      </div>

      {hourly && (
        <div className="grid gap-2 rounded-xl border border-[var(--line)] bg-[var(--card)] p-3">
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--muted)]"><Radar className="size-3.5" />Tracking ID<span className="text-[#b4441f]" aria-hidden>*</span></span>
          <label className="block"><span className="sr-only">Tracking ID</span>
            <Choose aria-label="Tracking ID" value={r.trackerId} disabled={locked} placeholder="Pick the tracking ID"
              onChange={(v) => set({ trackerId: v, source: "Upwork", offline: false, offlineReason: "" })}
              options={trackers.map((t: any) => [t.id, t.external_id ? `${t.label} · ${t.external_id}` : t.label] as const)} />
          </label>
          {r.offline && <p className="text-[12.5px] text-[var(--muted)]">Logged earlier as not tracked{r.offlineReason.trim() ? `: ${r.offlineReason.trim()}` : ""}. Pick a tracking ID to change it.</p>}
        </div>
      )}

      {/* 4 — what you did (the narration your TL reads) */}
      <label className="block"><Label icon={<FileText />} required>What you did</Label>
        <Textarea rows={5} placeholder="What you did, e.g. built the checkout validation and fixed two layout bugs" value={r.description} disabled={locked} onChange={(e) => set({ description: e.target.value })} className="min-h-[130px]" />
      </label>
    </div>
  );
}

/**
 * Time not on a project: what it was (activity chips from the company's list), the project it was about if any (e.g. the
 * one you were waiting on), the time and a note. Its kind of work comes from the activity: no work or in-house.
 */
function NonProjectFields({ r, locked, set, np, projects, onSubmit, maxEntry }: { r: Row; locked: boolean; set: (patch: Partial<Row>) => void; np: { activities: any[] }; projects: any[]; onSubmit?: () => void; maxEntry?: number }) {
  const act = np.activities.find((a) => a.id === r.nonprojectActivityId);
  return (
    <div className="flex flex-1 flex-col gap-3.5">
      <div><Label icon={<Tag />} required>Activity</Label>
        <div role="radiogroup" aria-label="Activity" className="flex flex-wrap gap-1.5">
          {np.activities.map((a) => {
            const on = a.id === r.nonprojectActivityId;
            return <button key={a.id} type="button" role="radio" aria-checked={on} disabled={locked} title={a.category === "no_work" ? "Counts as no work" : "Counts as in-house work"} onClick={() => set({ nonprojectActivityId: a.id })}
              className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] ring-1 transition", on ? "bg-brand-gradient font-semibold text-white ring-transparent" : "bg-[var(--card)] text-[var(--text)] ring-[var(--line)] hover:ring-[var(--brand-2)]/50")}>
              {on && <Check className="size-3.5" />}{a.name}</button>;
          })}
          {!np.activities.length && <span className="text-[13px] text-[var(--muted)]">No activities yet. An admin adds them under Masters → Non-project activities.</span>}
        </div>
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_200px]">
        <div className="min-w-0"><Label icon={<Link2 />}>Related project <span className="font-normal">· optional</span></Label>
          <Combobox aria-label="Related project" value={r.relatedProjectId} disabled={locked || !projects.length} searchPlaceholder="Search projects"
            placeholder={projects.length ? (act?.category === "no_work" ? "Which project were you waiting on?" : "Which project was it for?") : "You're not on any project"}
            onChange={(v) => set({ relatedProjectId: v })} options={projects.map((x) => ({ value: x.id, label: x.name }))} />
        </div>
        <TimeField r={r} locked={locked} set={set} max={maxEntry} />
      </div>
      <label className="flex flex-1 flex-col"><Label icon={<FileText />} required>Note</Label>
        <Textarea plain rows={5} placeholder="e.g. weekly sync, researching payment APIs" value={r.description} disabled={locked} onChange={(e) => set({ description: e.target.value })} className="min-h-[140px] flex-1"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) { e.preventDefault(); onSubmit(); } }} />
        <span className="mt-1 block text-[12px] text-[var(--muted)]">Ctrl + Enter (⌘ + Enter on a Mac) adds the entry.</span>
      </label>
    </div>
  );
}

/** A saved entry folded to one line: project, task, kind of work, time and the start of the narration. Click to edit. */
function EntrySummary({ r, p, cat, task, activity, onEdit }: { r: Row; p: any; cat: { label: string; color: string }; task?: string; activity?: string; onEdit?: () => void }) {
  const Tag = onEdit ? "button" : "div";
  const title = r.kind === "nonproject" ? activity ?? "Non-project time" : p?.name ?? "Pick a project";
  const sub = r.kind === "nonproject" ? task : task;
  return (
    <Tag type={onEdit ? "button" : undefined} onClick={onEdit} title={onEdit ? "Edit this entry" : undefined}
      className={cx("flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1 text-left", onEdit && "cursor-pointer hover:bg-[var(--bg)]/70")}>
      <i className="h-9 w-1 shrink-0 rounded-full" style={{ background: cat.color }} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13.5px] font-semibold">{title}</span>
          {sub && <span className="truncate text-[13px] text-[var(--muted)]">· {sub}</span>}
          <span className="shrink-0 text-[12px] text-[var(--muted)]">{r.kind === "nonproject" ? cat.label : activity ?? cat.label}</span>
          {r.offline && <Pill status="amber">Offline</Pill>}
        </div>
        <p className={cx("truncate text-[13px]", r.description.trim() ? "text-[var(--muted)]" : "italic text-[#9c3a19]")}>{r.description.trim() ? plainText(r.description) : "Add what you did"}</p>
        {r.review && <div className="mt-1"><ReviewBadge e={r} /></div>}
      </div>
      <span className="shrink-0 font-display text-[13.5px] font-bold tabnum">{r.minutes ? formatMinutes(r.minutes) : "—"}</span>
    </Tag>
  );
}

/** Where the day's sheet is: Draft → Submitted → Approved (or Sent back). */
function SheetSteps({ status }: { status: string }) {
  const steps = [{ id: "draft", label: "Draft" }, { id: "submitted", label: "Submitted" }, { id: "approved", label: status === "rejected" ? "Sent back" : "Approved" }];
  const at = status === "approved" || status === "rejected" ? 2 : status === "submitted" ? 1 : status === "draft" ? 0 : -1;
  return (
    <ol className="flex items-center gap-1.5 text-[12px] font-semibold" aria-label="Sheet status">
      {steps.map((st, i) => (
        <li key={st.id} className="flex items-center gap-1.5">
          {i > 0 && <span className={cx("h-px w-4", i <= at ? "bg-[var(--brand-2)]" : "bg-[var(--line)]")} />}
          <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1",
            i === at ? (status === "rejected" ? "bg-[#fbe5dc] text-[#9c3a19]" : status === "approved" ? "bg-[#e2f3ea] text-[#17623f]" : "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white") : i < at ? "text-[var(--text)]" : "text-[var(--muted)]")}>
            <i className={cx("size-1.5 rounded-full", i <= at ? "bg-current" : "bg-[var(--line)]")} />{st.label}
          </span>
        </li>
      ))}
    </ol>
  );
}
function Notice({ tone, icon, children }: { tone: "brand" | "late"; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className={cx("mb-4 flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0",
      tone === "late" ? "bg-[#fbe5dc] text-[#7a2b10] dark:bg-[#9c3a19]/25 dark:text-[#f3a98c]" : "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white")}>{icon}<span>{children}</span></p>
  );
}

/** The company's timesheet rules, with the hours from its own settings. */
function SheetRules() {
  const { me } = useSession();
  const pol = me!.settings.policies as any;
  const day = formatClock(pol.dailyMinimumMinutes ?? 510), wfh = formatClock(pol.wfhFullDayMinutes ?? 600);
  // Custom notes set under Settings → Work policies take over; otherwise the built-in defaults (which use the hours above).
  const custom: string[] = (pol.timesheetNotes ?? []).filter((x: string) => x.trim());
  const notes = custom.length ? custom.map((t, i) => <RichText key={i} text={t} />) : [
    <span key="d"><b>If total working hours are less than {day} hours</b>, the remaining hours will be counted as <b>No-Work</b>.</span>,
    <span key="w"><b>If you have taken Work From Home</b>, you must complete <b>{wfh} hours</b>. Any hours less than {wfh} will be considered as <b>No-Work</b>.</span>,
    <span key="e"><b>If you attend any event or function during working hours</b>, mention the <b>event/function hours under “No Work”</b> with a proper reason.</span>,
  ];
  return (
    <Card title={<span className="flex items-center gap-2"><Info className="size-4 text-[var(--muted)]" />Notes</span>}>
      <ul className="grid gap-2.5 text-[13px] leading-relaxed">
        {notes.map((n, i) => <li key={i} className="flex gap-2.5"><i className="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--brand-2)]" />{n}</li>)}
      </ul>
    </Card>
  );
}
/** 510 → "8:30". */
const formatClock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

/** Shared and personal notes (from Notes) beside the sheet, pinned first, so company notices are seen while filling the day. */
function SheetNotes() {
  const q = useQuery({ queryKey: ["notes", "sheet-side"], queryFn: () => get<any[]>("/notes"), retry: false });
  const list = (q.data ?? []).slice(0, 5);
  if (!list.length) return null;
  return (
    <Card title={<span className="flex items-center gap-2"><StickyNote className="size-4 text-[var(--muted)]" />Notes</span>} actions={<Link to="/notes" className="text-[13px] font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]">All notes</Link>}>
      <ul className="grid gap-2.5">
        {list.map((n: any) => (
          <li key={n.id} className="rounded-xl border border-[var(--line)] bg-[var(--bg)]/50 p-3">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold">{n.pinned && <Pin className="size-3.5 text-[var(--accent)]" />}<span className="min-w-0 truncate">{n.title}</span>{n.visibility === "everyone" && <span className="ml-auto shrink-0 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand)] dark:text-white">Everyone</span>}</div>
            {n.body && <RichText className="mt-1 line-clamp-4 text-[13px] text-[var(--muted)]" text={n.body} />}
            <div className="mt-1.5 text-[11.5px] text-[var(--muted)]">{n.author}</div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Hours a task has left (its given hours minus what's logged on other sheets); null when it has no limit. */
const taskLeft = (t: any) => (t.estimated_minutes == null ? null : Math.max(0, t.estimated_minutes - (t.logged_minutes ?? 0)));
const taskLabel = (t: any) => { const l = taskLeft(t); return l == null ? t.title : l === 0 ? `${t.title} (no hours left)` : `${t.title} (${formatMinutes(l)} left)`; };
