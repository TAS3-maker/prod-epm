import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Banknote, Briefcase, Building2, Target, Users } from "lucide-react";
import { formatMinutes } from "@eszy/shared";
import { get, qs } from "../lib/api";
import { useSession } from "../lib/session";
import { Card, ListSkeleton, cx, fmtDate } from "./ui";

/**
 * Business widgets on the dashboard: revenue, projects, clients, leads and employees.
 * The API only sends the blocks the person's role allows (Roles › Dashboard widgets), so each card shows itself only when its data comes back.
 */
export function DashboardWidgets({ from, to, period }: { from: string; to: string; period: string }) {
  const { can } = useSession();
  const any = ["dashboard.revenue", "dashboard.projects", "dashboard.clients", "dashboard.leads", "dashboard.people"].some((p) => can(p as any));
  const q = useQuery({ queryKey: ["dashboard", "widgets", from, to], queryFn: () => get<any>(`/dashboard/widgets${qs({ from, to })}`), enabled: any, placeholderData: (p: any) => p });
  if (!any) return null;
  if (q.isLoading) return <div className="mb-6 grid gap-5 lg:grid-cols-2">{[0, 1].map((i) => <Card key={i}><ListSkeleton rows={4} /></Card>)}</div>;
  const d = q.data ?? {};
  const cards = [
    d.revenue && <Revenue key="rev" r={d.revenue} period={period} />,
    d.projects && <Projects key="proj" p={d.projects} period={period} />,
    d.clients && <Clients key="cli" c={d.clients} period={period} />,
    d.leads && <Leads key="leads" l={d.leads} period={period} />,
    d.people && <People key="people" p={d.people} period={period} />,
  ].filter(Boolean) as ReactNode[];
  if (!cards.length) return null;
  return (
    <div className={cx("mb-6 grid gap-5 lg:grid-cols-2", q.isFetching && q.isPlaceholderData && "opacity-60 transition-opacity")}>
      {cards.map((c, i) => (cards.length % 2 && i === cards.length - 1 ? <div key={`w${i}`} className="lg:col-span-2">{c}</div> : c))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ building blocks
function Widget({ icon, title, sub, to, cta, children }: { icon: ReactNode; title: string; sub?: string; to: string; cta: string; children: ReactNode }) {
  return (
    <Card>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white [&>svg]:size-[18px]">{icon}</span>
          <div className="min-w-0"><h3 className="truncate text-[14px] font-bold">{title}</h3>{sub && <p className="truncate text-[12.5px] text-[var(--muted)]">{sub}</p>}</div>
        </div>
        <Link to={to} className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-[var(--brand)] hover:underline dark:text-white">{cta}<ArrowRight className="size-3.5" /></Link>
      </div>
      {children}
    </Card>
  );
}
function Figures({ items, wide = false }: { items: [string, ReactNode, string?][]; wide?: boolean }) {
  return (
    <dl className={cx("mb-4 grid gap-x-3 gap-y-3", wide ? "grid-cols-2" : items.length >= 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
      {items.map(([l, v, tone]) => (
        <div key={l} className="min-w-0 rounded-xl border border-[var(--line)] px-3 py-2.5">
          <dt className="truncate text-[12px] text-[var(--muted)]">{l}</dt>
          <dd className={cx("mt-0.5 truncate font-display text-[17.5px] font-bold tabnum", tone)}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Bars({ title, rows, empty }: { title: string; rows: { label: ReactNode; value: number; text: string; to?: string }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-[12.5px] font-semibold uppercase tracking-[.06em] text-[var(--muted)]">{title}</h4>
      {!rows.length ? <p className="text-[13px] text-[var(--muted)]">{empty}</p> : (
        <ul className="grid gap-2.5">
          {rows.slice(0, TOP).map((r, i) => (
            <li key={i} className="text-[13px]">
              <div className="mb-1 flex items-baseline justify-between gap-3">
                {r.to ? <Link to={r.to} className="truncate font-medium hover:underline">{r.label}</Link> : <span className="truncate font-medium">{r.label}</span>}
                <span className="shrink-0 font-semibold tabnum">{r.text}</span>
              </div>
              <div className="h-1.5 rounded-full bg-black/5 dark:bg-white/10"><div className="h-1.5 rounded-full bg-brand-gradient" style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function List({ title, rows, empty }: { title: string; rows: { key: string; label: ReactNode; sub?: ReactNode; right?: ReactNode; to: string }[]; empty: string }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-[12.5px] font-semibold uppercase tracking-[.06em] text-[var(--muted)]">{title}</h4>
      {!rows.length ? <p className="text-[13px] text-[var(--muted)]">{empty}</p> : (
        <ul className="-my-1 divide-y divide-[var(--line)]">
          {rows.slice(0, TOP).map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-3 py-2 text-[13px]">
              <span className="min-w-0"><Link to={r.to} className="block truncate font-semibold hover:underline">{r.label}</Link>{r.sub && <span className="block truncate text-[12px] text-[var(--muted)]">{r.sub}</span>}</span>
              {r.right && <span className="shrink-0 text-[12px] text-[var(--muted)]">{r.right}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
const n = (v: number) => Number(v ?? 0).toLocaleString();
/** Lists on the cards show the top three, so the cards stay short and line up. */
const TOP = 3;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

// ------------------------------------------------------------------------------------------------ widgets
function Revenue({ r, period }: { r: any; period: string }) {
  const { money } = useSession();
  const inv = Number(r.invoiced), prev = Number(r.previous);
  const change = prev > 0 ? Math.round(((inv - prev) / prev) * 100) : null;
  return (
    <Widget icon={<Banknote />} title="Revenue" sub={`${cap(period)} · before tax`} to="/reports?tab=revenue" cta="Revenue report">
      <Figures wide items={[
        ["Invoiced", <span className="inline-flex items-baseline gap-1.5">{money(inv)}{change !== null && <span className={cx("inline-flex items-center text-[12px] font-semibold", change >= 0 ? "text-[#1c7a4f]" : "text-[#b4441f]")}>{change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}{Math.abs(change)}%</span>}</span>],
        ["Collected", money(Number(r.collected)), "text-[#1c7a4f]"],
        ["Owed, with tax", money(Number(r.owed)), Number(r.owed) ? "text-[#b26a00]" : undefined],
        ["Invoices", n(r.invoices)],
      ]} />
      <Bars title="Top clients by revenue" empty="No invoices in these dates." rows={r.topClients.map((c: any) => ({ label: c.name, value: Number(c.amount), text: money(Number(c.amount)), to: `/clients/${c.id}` }))} />
      {change !== null && <p className="mt-3 text-[12px] text-[var(--muted)]">{change >= 0 ? "Up" : "Down"} {Math.abs(change)}% on the same number of days before ({money(prev)}).{Number(r.discounts) > 0 && ` Discounts given: ${money(Number(r.discounts))}.`}</p>}
    </Widget>
  );
}
function Projects({ p, period }: { p: any; period: string }) {
  return (
    <Widget icon={<Briefcase />} title="Projects" sub={cap(period)} to="/projects?status=active" cta="All projects">
      <Figures items={[["Active", n(p.active)], ["New", n(p.new), p.new ? "text-[var(--brand)] dark:text-white" : undefined], ["Awaiting payment", n(p.awaiting_payment)], ["Paused", n(p.paused)]]} />
      <div className="grid gap-5 sm:grid-cols-2">
        <List title="Newest projects" empty="No new projects in these dates." rows={p.latest.map((x: any) => ({ key: x.id, label: x.name, sub: x.client_name, right: fmtDate(String(x.created_at).slice(0, 10), { day: "numeric", month: "short" }), to: `/projects/${x.id}` }))} />
        <Bars title="Active by stage" empty="No active projects." rows={p.stages.map((s: any) => ({ label: s.name, value: s.n, text: n(s.n) }))} />
      </div>
      {p.ended > 0 && <p className="mt-3 text-[12px] text-[var(--muted)]">{n(p.ended)} ended in total.</p>}
    </Widget>
  );
}
function Clients({ c, period }: { c: any; period: string }) {
  return (
    <Widget icon={<Building2 />} title="Clients" sub={cap(period)} to="/clients" cta="All clients">
      <Figures items={[["All clients", n(c.total)], ["New", n(c.new), c.new ? "text-[var(--brand)] dark:text-white" : undefined], ["With active work", n(c.with_active)]]} />
      <div className="grid gap-5 sm:grid-cols-2">
        <List title="New clients" empty="No new clients in these dates." rows={c.latest.map((x: any) => ({ key: x.id, label: x.name, sub: `${x.projects} ${x.projects === 1 ? "project" : "projects"}${x.country ? ` · ${x.country}` : ""}`, right: fmtDate(String(x.created_at).slice(0, 10), { day: "numeric", month: "short" }), to: `/clients/${x.id}` }))} />
        <Bars title="Most hours logged" empty="No hours logged in these dates." rows={c.busiest.map((x: any) => ({ label: x.name, value: x.minutes, text: formatMinutes(x.minutes), to: `/clients/${x.id}` }))} />
      </div>
    </Widget>
  );
}
function Leads({ l, period }: { l: any; period: string }) {
  const decided = l.converted + l.lost;
  const rate = decided ? Math.round((l.converted / decided) * 100) : null;
  return (
    <Widget icon={<Target />} title="Leads" sub={cap(period)} to="/leads" cta="Open leads">
      <Figures items={[["New", n(l.new)], ["Converted", n(l.converted), l.converted ? "text-[#1c7a4f]" : undefined], ["Lost", n(l.lost), l.lost ? "text-[#b4441f]" : undefined], ["Win rate", rate === null ? "—" : `${rate}%`]]} />
      {l.sources.length > 0 && <Bars title="Where new leads came from" empty="" rows={l.sources.map((s: any) => ({ label: s.name, value: s.n, text: `${n(s.n)}${s.won ? ` · ${s.won} won` : ""}` }))} />}
      {l.new || l.open || l.pending || l.sources.length ? (
        <p className={cx("text-[12.5px] text-[var(--muted)]", l.sources.length > 0 && "mt-3")}>{n(l.open)} open in the pipeline{l.pending ? `, ${n(l.pending)} waiting for approval` : ""}.</p>
      ) : (
        <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-[var(--line)] px-4 py-7 text-center">
          <Target className="size-6 text-[var(--muted)]" />
          <p className="text-[13.5px] font-semibold">No leads yet</p>
          <p className="max-w-xs text-[12.5px] text-[var(--muted)]">New, converted and lost leads and where they came from show here once leads are added.</p>
          <Link to="/leads" className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--brand)] hover:underline dark:text-white">Go to Leads<ArrowRight className="size-3.5" /></Link>
        </div>
      )}
    </Widget>
  );
}
function People({ p, period }: { p: any; period: string }) {
  return (
    <Widget icon={<Users />} title="Employees" sub={cap(period)} to="/people" cta="All people">
      <Figures items={[["Headcount", n(p.headcount)], ["Joined", n(p.joined), p.joined ? "text-[#1c7a4f]" : undefined], ["Left", n(p.left), p.left ? "text-[#b4441f]" : undefined], ["On notice", n(p.on_notice)]]} />
      <div className="grid gap-5 sm:grid-cols-2">
        <List title="New joiners" empty="Nobody joined in these dates." rows={p.joiners.map((x: any) => ({ key: x.id, label: x.name, sub: x.designation || undefined, right: fmtDate(x.joined_on, { day: "numeric", month: "short" }), to: `/people/${x.id}` }))} />
        <Bars title="By department" empty="No departments yet." rows={p.departments.map((x: any) => ({ label: x.name, value: x.n, text: n(x.n) }))} />
      </div>
    </Widget>
  );
}
