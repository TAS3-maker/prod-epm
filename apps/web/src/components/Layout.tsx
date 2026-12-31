import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { createPortal } from "react-dom";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "./magic";
import { useReducedMotion } from "motion/react";
import { AstraButton, AstraPanel } from "./Astra";
import { ThemeChoices, ThemeToggle } from "./ThemeToggle";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell, BarChart3, CalendarDays, Laptop, MessageSquare, Briefcase, CalendarCheck, CheckSquare, ClipboardList, Gauge, Home, LogOut, Menu, PhoneCall,
  Receipt, Settings, Users, Wallet, X, Building2, Percent, Network, StickyNote, ChevronsUpDown, CalendarRange, Activity, Sheet, PanelLeftClose, PanelLeftOpen, Workflow, ListTree, KeyRound, UserRound, History, Columns3,
  ArrowLeftRight, FileClock, CalendarX2, ReceiptText, HandCoins, TrendingUp, Clock3, SlidersHorizontal, FileText,
  Coffee, Factory, Package, ThumbsDown,
  FolderOpen, MessageCircle, ChevronDown, Inbox,
  Database,
} from "lucide-react";
import type { Feature, Permission } from "@eszy/shared";
import { useSession } from "../lib/session";
import { get, post } from "../lib/api";
import { HeaderSlot, Spinner, cx, fmtDateTime } from "./ui";
import { Avatar } from "./Avatar";
import { CommandPalette } from "./CommandPalette";
import { Search } from "lucide-react";

interface Item { to: string; label: string; icon: ReactNode; perms?: Permission[]; feature?: Feature; badge?: "approvals" | "inbox" }
/** The coloured rail down the left, like ClickUp's: each section opens its own list in the panel beside it. */
/**
 * eszy's own sidebar: a dark rail of sections, each with its own colour, and a panel listing the section's pages.
 * The colour carries through: the rail tile, the panel heading and the page you're on all use it.
 */
const SECTIONS: { id: string; label: string; icon: ReactNode; tone: string; blurb: string }[] = [
  { id: "home", label: "Home", icon: <Home />, tone: "#8b5cf6", blurb: "Your day and own work" },
  { id: "sheets", label: "Sheets", icon: <ClipboardList />, tone: "#14b8a6", blurb: "Approvals and timesheets" },
  { id: "projects", label: "Projects", icon: <Briefcase />, tone: "#3b82f6", blurb: "Work, teams, handovers" },
  { id: "sales", label: "Sales", icon: <PhoneCall />, tone: "#ec4899", blurb: "Leads and clients" },
  { id: "billing", label: "Billing", icon: <Receipt />, tone: "#22c55e", blurb: "Invoices and money" },
  { id: "people", label: "People", icon: <Users />, tone: "#f97316", blurb: "Employees and teams" },
  { id: "reports", label: "Reports", icon: <BarChart3 />, tone: "#6366f1", blurb: "How teams are doing" },
  { id: "masters", label: "Masters", icon: <Database />, tone: "#eab308", blurb: "Lists other pages use" },
  { id: "admin", label: "Admin", icon: <Settings />, tone: "#94a3b8", blurb: "Roles, settings, log" },
];
const NAV: { group: string; section: string; foldable?: boolean; foldedByDefault?: boolean; items: Item[] }[] = [
  { group: "", section: "home", items: [{ to: "/", label: "Dashboard", icon: <Home /> }, { to: "/inbox", label: "Inbox", icon: <Inbox />, badge: "inbox" }] },
  {
    group: "My work", section: "home",
    items: [
      { to: "/sheet", label: "My timesheet", icon: <ClipboardList />, perms: ["time.own"], feature: "people_time" },
      { to: "/leave", label: "Leave and WFH", icon: <CalendarCheck />, perms: ["leave.request", "leave.manage"], feature: "people_time" },
      { to: "/calendar", label: "Calendar", icon: <CalendarDays /> },
      { to: "/notes", label: "Notes", icon: <StickyNote /> },
    ],
  },
  {
    // The team's timesheets in one place: the ones waiting on you, requests for old days, gaps and the full list.
    group: "Timesheets", section: "sheets",
    items: [
      { to: "/approvals?tab=submitted", label: "Pending for approval", icon: <CheckSquare />, perms: ["time.approve_team", "time.approve_all"], feature: "people_time", badge: "approvals" },
      { to: "/approvals?tab=requests", label: "Old sheet requests", icon: <FileClock />, perms: ["time.approve_team", "time.approve_all"], feature: "people_time" },
      { to: "/reports?tab=unfilled", label: "Unfilled sheets", icon: <CalendarX2 />, perms: ["reports.view", "time.approve_team", "time.approve_all"] },
      { to: "/reports?tab=timesheets", label: "All timesheets", icon: <Sheet />, perms: ["reports.view", "time.approve_team", "time.approve_all"] },
    ],
  },
  {
    group: "Projects", section: "projects",
    items: [
      { to: "/projects", label: "Projects", icon: <Briefcase />, perms: ["projects.view_all", "projects.manage", "projects.assign", "time.approve_team", "time.approve_all", "time.own"] },
      { to: "/assignments", label: "Project assignments", icon: <Network />, perms: ["projects.assign", "projects.manage", "time.approve_team", "projects.view_all"] },
    ],
  },
  {
    group: "Sales", section: "sales",
    items: [
      { to: "/leads", label: "Leads", icon: <PhoneCall />, feature: "sales_crm", perms: ["leads.create", "leads.view_all", "leads.assign", "leads.manage"] },
      { to: "/clients", label: "Clients", icon: <Building2 />, perms: ["clients.view", "projects.view_all", "invoices.view"] },
    ],
  },
  {
    // Money in one place: what's ready to bill, the invoices, what's owed, the reports, and how invoices are set up.
    group: "Billing", section: "billing",
    items: [
      { to: "/billing/ready", label: "Ready to invoice", icon: <ReceiptText />, perms: ["invoices.view"], feature: "projects_billing" },
      { to: "/invoices", label: "Invoices", icon: <Receipt />, perms: ["invoices.view"], feature: "projects_billing" },
      { to: "/payments", label: "Pending payments", icon: <Wallet />, perms: ["payments.record"], feature: "projects_billing" },
      { to: "/reports?tab=receivables", label: "Money owed", icon: <HandCoins />, perms: ["money.view"], feature: "projects_billing" },
      { to: "/reports?tab=rates", label: "Rates and profit", icon: <Percent />, perms: ["money.view"], feature: "performance_rates" },
      { to: "/settings/billing", label: "Invoice settings", icon: <SlidersHorizontal />, perms: ["settings.manage"], feature: "projects_billing" },
      { to: "/settings/invoice-design", label: "Invoice design", icon: <FileText />, perms: ["settings.manage"], feature: "projects_billing" },
    ],
  },
  {
    group: "People", section: "people",
    items: [
      { to: "/people", label: "Employees and teams", icon: <Users />, perms: ["users.view"] },
      { to: "/handover", label: "Handover", icon: <ArrowLeftRight />, perms: ["projects.assign"] },
      { to: "/org", label: "Org chart", icon: <Workflow /> },
      { to: "/performance", label: "Performance", icon: <Gauge />, perms: ["performance.view", "performance.view_team"], feature: "performance_rates" },
      { to: "/accessories", label: "Accessories", icon: <Laptop /> },
    ],
  },
  {
    group: "Reports", section: "reports",
    items: [
      { to: "/reports?tab=teams", label: "Team reporting", icon: <BarChart3 />, perms: ["reports.view", "money.view", "time.approve_team", "time.approve_all"] },
      { to: "/reports?tab=sheets", label: "Sheet reporting", icon: <Activity />, perms: ["reports.view", "time.approve_team", "time.approve_all"] },
      { to: "/reports?tab=leave", label: "Leave reporting", icon: <CalendarRange />, perms: ["reports.view", "leave.manage", "leave.approve_team", "time.approve_team", "time.approve_all"] },
    ],
  },
  {
    group: "Admin", section: "admin",
    items: [
      { to: "/roles", label: "Roles and permissions", icon: <KeyRound />, perms: ["roles.view", "roles.manage"] },
      { to: "/settings", label: "Settings", icon: <Settings />, perms: ["settings.manage", "subscription.manage", "leave.manage", "import_export", "audit.view"] },
      { to: "/activity", label: "Activity log", icon: <History />, perms: ["audit.view"] },
    ],
  },
  {
    // The lists other screens pick from, in their own section of the rail.
    group: "Masters", section: "masters",
    items: [
      { to: "/masters/project-sources", label: "Onboarding sources", icon: <FolderOpen />, perms: ["masters.manage"] },
      { to: "/masters/project-accounts", label: "Source accounts", icon: <Briefcase />, perms: ["masters.manage"] },
      { to: "/masters/communication-types", label: "Communication types", icon: <MessageCircle />, perms: ["masters.manage"] },
      { to: "/masters/industries", label: "Industries", icon: <Factory />, perms: ["masters.manage"] },
      { to: "/masters/services", label: "Services", icon: <Package />, perms: ["masters.manage"] },
      { to: "/masters/lost-reasons", label: "Lost reasons", icon: <ThumbsDown />, perms: ["masters.manage"] },
      { to: "/masters/project-stages", label: "Project stages", icon: <Columns3 />, perms: ["masters.manage"] },
      { to: "/masters/activity-types", label: "Work types", icon: <ListTree />, perms: ["masters.manage"] },
      { to: "/masters/nonproject-activities", label: "Non-project activities", icon: <Coffee />, perms: ["masters.manage"] },
    ],
  },
];

/**
 * The sidebar as plain data (no icons) for the Roles & Permissions "Menu" panel: each heading with its items,
 * keyed by route. Headings with no label (Dashboard/Inbox) are shown as "Home". Items without a permission are
 * always available unless a role hides them here.
 */
export const MENU_CATALOG: { key: string; label: string; items: { to: string; label: string }[] }[] = [
  ...NAV.map((g) => ({
    key: g.group,
    label: g.group || "Home",
    items: [
      ...g.items.map((i) => ({ to: i.to, label: i.label })),
      // Reporting tabs that live only inside the Reporting page (no sidebar link) but are still hideable per role.
      ...(g.section === "reports" ? [{ to: "/reports?tab=attendance", label: "Attendance" }, { to: "/reports?tab=exports", label: "Exports" }] : []),
    ],
  })),
  // Settings tabs live inside the Settings page (no sidebar link each) but are hideable per role too.
  {
    key: "settings", label: "Settings tabs",
    items: [
      { to: "/settings/general", label: "Company and brand" },
      { to: "/settings/appearance", label: "Appearance" },
      { to: "/settings/policies", label: "Work policies" },
      { to: "/settings/billing", label: "Tax and invoices" },
      { to: "/settings/invoice-design", label: "Invoice design" },
      { to: "/settings/signin", label: "Sign-in and security" },
      { to: "/settings/assistant", label: "Assistant" },
      { to: "/settings/notifications", label: "Notifications and email" },
      { to: "/settings/email", label: "Email sending" },
      { to: "/settings/alerts", label: "Alerts" },
      { to: "/settings/leave", label: "Leave types" },
      { to: "/settings/data", label: "Import and export" },
      { to: "/settings/backups", label: "Backups" },
      { to: "/settings/audit", label: "Change history" },
      { to: "/settings/subscription", label: "Subscription" },
    ],
  },
];

/**
 * Is a sidebar route visible to this user — permission + feature + the role's menu hide list? Pages with their own
 * tabs (e.g. Reporting) use this so a tab mirrors its sidebar item instead of a separate hardcoded rule. A route
 * that isn't in the menu returns true (the page's own gating decides).
 */
export function navRouteVisible(to: string, can: (...p: Permission[]) => boolean, has: (f: Feature) => boolean, hidden: Set<string>): boolean {
  const item = NAV.flatMap((g) => g.items).find((i) => i.to === to);
  // A route with no sidebar item (e.g. the Attendance/Exports report tabs) is visible unless the role hides it;
  // the page still applies its own permission check on top.
  if (!item) return !hidden.has(to);
  return (!item.perms || can(...item.perms)) && (!item.feature || has(item.feature)) && !hidden.has(to);
}

/** The tab a page opens on when the address has none. */
const DEFAULT_TAB: Record<string, string> = { "/reports": "teams", "/approvals": "submitted" };
/**
 * A link with a ?tab= is active only on that tab (a page with no tab counts as its first). A tab with no link of its own
 * lights up the page's first link, so you always see where you are.
 */
function itemActive(to: string, pathActive: boolean, loc: { pathname: string; search: string }) {
  const [path, query] = to.split("?");
  // A plain link (e.g. /settings) steps aside when a more specific link in the menu (e.g. /settings/billing) matches.
  if (!query) return pathActive && !NAV.some((g) => g.items.some((i) => i.to !== to && i.to.startsWith(`${to}/`) && (loc.pathname === i.to || loc.pathname.startsWith(`${i.to}/`))));
  if (loc.pathname !== path) return false;
  const want = new URLSearchParams(query).get("tab");
  let have = new URLSearchParams(loc.search).get("tab") ?? DEFAULT_TAB[path] ?? "";
  if (have === "master") have = "timesheets";
  if (want === have) return true;
  const links = NAV.flatMap((g) => g.items).filter((i) => i.to.startsWith(`${path}?tab=`));
  return !links.some((i) => i.to === `${path}?tab=${have}`) && links[0]?.to === to;
}

const COLLAPSE_KEY = "eszy.sidebar.collapsed";
const readCollapsed = () => { try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; } };

export function Layout() {
  const { can, has, me } = useSession();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [astra, setAstra] = useState(false);
  const [palette, setPalette] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Ctrl+K / ⌘K opens search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Sections folded with their arrow (Masters), remembered on this browser. A folded section still opens while you're on one of its pages.
  const [folded, setFolded] = useState<Set<string>>(() => {
    const byDefault = NAV.filter((g) => g.foldedByDefault).map((g) => g.group);
    try { const saved = localStorage.getItem("eszy:nav-folded2"); return new Set(saved ? JSON.parse(saved) : byDefault); } catch { return new Set(byDefault); }
  });
  const toggleFold = (g: string) => setFolded((f) => { const n = new Set(f); if (n.has(g)) n.delete(g); else n.add(g); try { localStorage.setItem("eszy:nav-folded2", JSON.stringify([...n])); } catch { /* private mode */ } return n; });
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1"); } catch { /* private mode */ } return !c; });
  // Items a role hides from its menu (set per role in Roles & Permissions). A heading with no items left drops out.
  const hidden = new Set(me?.menuHidden ?? []);
  // Company-wide custom names for headings and items (Roles & Permissions → Menu). Empty = keep the default.
  const labels = me?.settings.navLabels ?? {};
  const visible = NAV.map((g) => ({
    ...g,
    group: labels[`group:${g.group}`] || g.group,
    items: g.items.filter((i) => (!i.perms || can(...i.perms)) && (!i.feature || has(i.feature)) && !hidden.has(i.to)).map((i) => ({ ...i, label: labels[i.to] || i.label })),
  })).filter((g) => g.items.length);
  const approvals = useQuery({ queryKey: ["approvals-count"], queryFn: () => get<any[]>("/approvals/sheets?status=submitted&summary=1"), enabled: can("time.approve_team", "time.approve_all"), refetchInterval: 120_000 });
  const badgeCount = (b?: string) => (b === "approvals" ? approvals.data?.length ?? 0 : 0);
  const info = useQuery({ queryKey: ["assistant-info"], queryFn: () => get<any>("/assistant/info"), staleTime: 300_000 });
  const loc = useLocation();
  // A page opened by its address (a bookmark, an old link) that the menu doesn't offer this person: say so instead of an empty page.
  const listed = NAV.flatMap((g) => g.items).filter((i) => i.to.split("?")[0] === loc.pathname);
  const blocked = listed.length > 0 && !listed.some((i) => (!i.perms || can(...i.perms)) && (!i.feature || has(i.feature)));
  const reduce = useReducedMotion();

  const inbox = useQuery({ queryKey: ["inbox", "count"], queryFn: () => get<{ unread: number; mentions: number }>("/inbox/count"), refetchInterval: 60_000 });
  const count = (b?: string) => (b === "inbox" ? inbox.data?.unread ?? 0 : badgeCount(b));
  const sections = SECTIONS.map((x) => ({ ...x, groups: visible.filter((g) => g.section === x.id) })).filter((x) => x.groups.length);
  // The section of the page you're on; clicking the rail shows another section's list without leaving the page.
  const here = sections.find((x) => x.groups.some((g) => g.items.some((i) => itemActive(i.to, loc.pathname === i.to.split("?")[0] || (i.to !== "/" && loc.pathname.startsWith(`${i.to.split("?")[0]}/`)), loc))))?.id ?? "home";
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => setPeek(null), [loc.pathname, loc.search]);
  const shown = sections.find((x) => x.id === (peek ?? here)) ?? sections[0];
  const navTo = useNavigate();

  const rail = (mobile = false) => (
    <div className="flex h-full w-[72px] shrink-0 flex-col items-center border-r border-white/[.06] bg-[var(--side)] py-3 text-[var(--side-text)]">
      <div className="mb-4"><Brand mini /></div>
      <div className="scrollbar-none flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
        {sections.map((x) => {
          const on = x.id === shown.id;
          const dot = x.groups.some((g) => g.items.some((i) => count(i.badge) > 0));
          return (
            <button key={x.id} type="button" title={x.blurb} aria-current={x.id === here ? "page" : undefined}
              onClick={() => { if (collapsed && !mobile) { navTo(x.groups[0].items[0].to); return; } setPeek(x.id === here ? null : x.id); }}
              className="group relative flex w-full flex-col items-center gap-1 px-1.5 py-1 text-[10px] font-semibold">
              {/* The section's colour marks where you are: a bar on the edge and a lit tile. */}
              <span className={cx("absolute left-0 top-1.5 h-8 w-[3px] rounded-r-full transition-all", on ? "opacity-100" : "opacity-0 group-hover:opacity-40")} style={{ background: x.tone }} />
              <span className={cx("relative grid size-10 place-items-center rounded-2xl transition-all [&>svg]:size-[19px]", on ? "text-white" : "text-[var(--side-muted)] group-hover:bg-white/[.06] group-hover:text-white")}
                style={on ? { background: `linear-gradient(145deg, ${x.tone}, ${x.tone}b3)`, boxShadow: `0 8px 22px -8px ${x.tone}, inset 0 1px 0 rgba(255,255,255,.25)` } : undefined}>
                {x.icon}
                {dot && <span className="absolute right-1 top-1 size-2 rounded-full bg-[#f472b6] shadow-[0_0_8px_#f472b6] ring-2 ring-[var(--side)]" />}
              </span>
              <span className={cx("w-full truncate text-center leading-none tracking-[.01em]", on ? "text-white" : "text-[var(--side-muted)] group-hover:text-white")}>{x.label}</span>
            </button>
          );
        })}
      </div>
      {!mobile && <button onClick={toggle} aria-label={collapsed ? "Show the menu panel" : "Hide the menu panel"} title={collapsed ? "Show panel" : "Hide panel"} className="mb-1 mt-2 grid size-9 place-items-center rounded-xl text-[var(--side-muted)] hover:bg-white/[.06] hover:text-white">{collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}</button>}
      <UserMenu mini />
    </div>
  );

  const panel = (mobile = false) => (
    <nav aria-label="Main" className="flex h-full min-w-0 flex-1 flex-col border-r border-[var(--line)] bg-[var(--card)]">
      <div className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl [&>svg]:size-[18px]" style={{ background: `${shown.tone}1f`, color: shown.tone }}>{shown.icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-bold leading-tight tracking-[-0.01em]">{shown.label}</h2>
          <p className="truncate text-[11.5px] text-[var(--muted)]">{shown.blurb}</p>
        </div>
        {mobile && <button onClick={() => setOpen(false)} aria-label="Close menu" className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-black/5"><X className="size-4" /></button>}
      </div>
      <div className="mx-4 mb-3 h-px" style={{ background: `linear-gradient(90deg, ${shown.tone}66, transparent)` }} />
      <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {shown.groups.map((g) => (
          <div key={g.group || "main"}>
            {g.group && g.group !== shown.label && (g.foldable
              ? <button type="button" onClick={() => toggleFold(g.group)} aria-expanded={!folded.has(g.group)} className="mb-1.5 flex w-full items-center justify-between px-2 text-[10.5px] font-bold uppercase tracking-[.09em] text-[var(--muted)] hover:text-[var(--text)]">
                  {g.group}<ChevronDown className={cx("size-3.5 transition-transform", folded.has(g.group) && "-rotate-90")} />
                </button>
              : <div className="mb-1.5 px-2 text-[10.5px] font-bold uppercase tracking-[.09em] text-[var(--muted)]">{g.group}</div>)}
            {!(g.foldable && folded.has(g.group) && !g.items.some((i) => loc.pathname.startsWith(i.to))) && <ul className="grid gap-0.5">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink to={i.to} end={i.to === "/"} onClick={() => setOpen(false)}
                    className={({ isActive: pathActive }) => cx("relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] transition-colors [&_svg]:size-4 [&_svg]:shrink-0",
                      itemActive(i.to, pathActive, loc) ? "font-semibold text-[var(--text)]" : "text-[var(--text)]/75 hover:bg-[var(--panel-hover)] hover:text-[var(--text)] [&_svg]:text-[var(--muted)]")}
                    style={({ isActive: pathActive }) => (itemActive(i.to, pathActive, loc) ? { background: `${shown.tone}17`, color: undefined } : undefined)}>
                    {({ isActive: pathActive }) => {
                      const on = itemActive(i.to, pathActive, loc);
                      return <>
                        {on && <span className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r-full" style={{ background: shown.tone }} />}
                        <span className="contents" style={on ? { color: shown.tone } : undefined}>{i.icon}</span>
                        <span className="flex-1 truncate">{i.label}</span>
                        {count(i.badge) > 0 && <span title={i.badge === "inbox" ? "Unread" : undefined} className="min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold leading-5 text-white tabnum" style={{ background: shown.tone }}>{count(i.badge)}</span>}
                      </>;
                    }}
                  </NavLink>
                </li>
              ))}
            </ul>}
          </div>
        ))}
      </div>
      <CompanyCard tone={shown.tone} />
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <motion.aside initial={false} animate={{ width: collapsed ? 72 : 304 }} transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 38 }}
        className="sticky top-0 hidden h-screen shrink-0 overflow-hidden lg:flex">{rail()}{!collapsed && panel()}</motion.aside>
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <motion.div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.div className="absolute inset-y-0 left-0 flex w-[304px]" initial={{ x: -304 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ type: "spring", stiffness: 400, damping: 40 }}>{rail(true)}{panel(true)}</motion.div>
          </div>
        )}
      </AnimatePresence>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-[var(--line)] bg-[var(--card)]/80 px-4 backdrop-blur-xl lg:px-8">
          <button className="rounded-lg p-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu /></button>
          <div ref={setSlot} className="flex min-w-0 flex-1 items-center gap-3" />
          <StatusBanner />
          <button type="button" onClick={() => setPalette(true)} aria-label="Search (Ctrl+K)"
            className="hidden h-9 w-72 items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-[13px] text-[var(--muted)] hover:border-[var(--brand)]/40 md:flex">
            <Search className="size-4" /><span className="flex-1 text-left">Search…</span>
            <kbd className="rounded border border-[var(--line)] bg-[var(--card)] px-1.5 text-[11px]">{/Mac|iPhone/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setPalette(true)} aria-label="Search" className="rounded-lg p-2 md:hidden"><Search className="size-5" /></button>
            {info.data?.enabled && <AstraButton info={info.data} onClick={() => setAstra(true)} />}
            <ThemeToggle />
            <Notifications />
          </div>
        </header>
        <LoadingBar />
        <CommandPalette open={palette} onClose={() => setPalette(false)} pages={visible.flatMap((g) => g.items)} />
        {/* A plain CSS fade, not an exit animation: waiting for the old page to finish leaving could lose the new one when moving quickly, showing an empty page. */}
        <main key={loc.pathname} className="mx-auto max-w-[1380px] px-4 py-5 motion-safe:animate-[page-in_.22s_cubic-bezier(.2,.7,.2,1)] has-[[data-board]]:max-w-none lg:px-8">
          {/* A page's code loads on first visit: keep the sidebar and show the page's skeleton meanwhile. */}
          <HeaderSlot.Provider value={slot}><PageErrorBoundary key={loc.pathname}><Suspense fallback={<Spinner page />}>{blocked ? (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 text-center">
              <p className="text-[15px] font-bold">You don't have access to this page</p>
              <p className="mt-1.5 text-[13px] text-[var(--muted)]">Ask an Admin if you need it.</p>
              <NavLink to="/" className="mt-4 inline-flex h-9 items-center rounded-lg bg-[var(--brand)] px-4 text-[13px] font-semibold text-white">Go to Dashboard</NavLink>
            </div>
          ) : <Outlet />}</Suspense></PageErrorBoundary></HeaderSlot.Provider>
        </main>
      </div>
      {info.data?.enabled && <AstraPanel open={astra} onClose={() => setAstra(false)} info={info.data} />}
    </div>
  );
}

/**
 * The foot of the panel: which company you're in and who you're signed in as, on a card tinted with the section's
 * colour. Owners and admins get a shortcut to the company settings.
 */
function CompanyCard({ tone }: { tone: string }) {
  const { me, can } = useSession();
  const b = me!.settings.branding;
  const company = b.displayName || me!.tenant.name;
  const role = me!.user.isOwner ? "Owner" : (me!.user.roles[0] ?? "member").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  const inner = (
    <>
      {b.logoUrl ? <img src={b.logoUrl} alt="" className="size-9 shrink-0 rounded-lg bg-white object-contain p-0.5" /> : (
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg text-[14px] font-bold text-white" style={{ background: `linear-gradient(145deg, ${tone}, #7c3aed)` }}>
          {company.split(/\s+/).slice(0, 2).map((w: string) => w[0]).join("").toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-bold">{company}</span>
        <span className="flex items-center gap-1.5 truncate text-[11.5px] text-[var(--muted)]"><span className="size-1.5 shrink-0 rounded-full bg-[#22c55e]" />{me!.user.name.split(" ")[0]} · {role}</span>
      </span>
      {can("settings.manage") && <Settings className="size-4 shrink-0 text-[var(--muted)] transition group-hover:rotate-45 group-hover:text-[var(--text)]" />}
    </>
  );
  const cls = "group flex items-center gap-2.5 rounded-xl border border-[var(--line)] p-2.5 transition";
  return (
    <div className="p-3">
      {can("settings.manage")
        ? <NavLink to="/settings" title="Company settings" className={cx(cls, "hover:border-transparent")} style={{ background: `linear-gradient(135deg, ${tone}12, transparent 70%)` }}>{inner}</NavLink>
        : <div className={cls} style={{ background: `linear-gradient(135deg, ${tone}12, transparent 70%)` }}>{inner}</div>}
    </div>
  );
}

function Brand({ mini }: { mini?: boolean }) {
  const { me } = useSession();
  const b = me!.settings.branding;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {b.logoUrl ? <img src={b.logoUrl} alt="" className="size-8 rounded-lg object-contain" /> : (
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-gradient shadow-[0_0_18px_-2px_rgb(168_85_247/.8)]"><span className="h-3.5 w-3 rounded-[2px] bg-[linear-gradient(180deg,#fff_0_28%,transparent_28%_36%,#fff_36%_64%,transparent_64%_72%,#fff_72%)]" /></span>
      )}
      {!mini && <span className="truncate font-display text-[13.5px] font-bold tracking-[-0.02em] text-[var(--text)]">{b.displayName || me!.tenant.name}</span>}
    </div>
  );
}

function UserMenu({ mini }: { mini?: boolean }) {
  const { me, signOut } = useSession();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number; width: number } | null>(null);
  // The sidebar clips anything wider than itself, so the menu is placed on the page, beside or above the button.
  const place = () => { const r = btn.current!.getBoundingClientRect(); setPos(mini ? { left: r.right + 10, bottom: window.innerHeight - r.bottom, width: 270 } : { left: r.left, bottom: window.innerHeight - r.top + 6, width: r.width }); };
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k); window.addEventListener("resize", place);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); window.removeEventListener("resize", place); };
  }, [open, mini]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cx("relative", mini ? "p-1.5" : "border-t border-[var(--side-line)] p-3")}>
      <button ref={btn} onClick={() => { place(); setOpen((o) => !o); }} aria-expanded={open} title={mini ? me!.user.name : undefined} className={cx("flex w-full items-center gap-2.5 rounded-xl py-1.5 text-left hover:bg-white/10", mini ? "justify-center px-0" : "px-2")}>
        <span className={cx("rounded-full", mini && "ring-2 ring-white/70")}><Avatar id={me!.user.id} name={me!.user.name} hasPhoto={(me!.user as any).has_photo} size={mini ? 34 : 32} /></span>
        {!mini && <><span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-white">{me!.user.name}</span><span className="block truncate text-[12px] text-[var(--side-muted)]">{me!.user.email}</span></span>
        <ChevronsUpDown className="size-4 text-[var(--side-muted)]" /></>}
      </button>
      {createPortal(<AnimatePresence>
        {open && pos && (
          <motion.div ref={menu} initial={{ opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.98 }} transition={{ duration: 0.15 }}
            style={{ left: pos.left, bottom: pos.bottom, width: pos.width }}
            className="fixed z-50 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] text-[var(--text)] shadow-[0_24px_60px_-20px_rgb(20_10_40/.5)]">
            <div className="flex items-center gap-2.5 border-b border-[var(--line)] px-3.5 py-3">
              <Avatar id={me!.user.id} name={me!.user.name} hasPhoto={(me!.user as any).has_photo} size={34} />
              <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{me!.user.name}</span><span className="block truncate text-[12px] text-[var(--muted)]">{me!.user.email}</span></span>
            </div>
            <div className="border-b border-[var(--line)] px-2.5 py-2.5"><p className="mb-1.5 px-1 text-[12px] font-semibold text-[var(--muted)]">Theme</p><ThemeChoices compact /></div>
            <NavLink to="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3.5 py-2.5 text-[13.5px] hover:bg-[var(--bg)]"><UserRound className="size-4 text-[var(--muted)]" />My profile</NavLink>
            <button onClick={signOut} className="flex w-full items-center gap-2.5 border-t border-[var(--line)] px-3.5 py-2.5 text-left text-[13.5px] hover:bg-[var(--bg)]"><LogOut className="size-4 text-[var(--muted)]" />Sign out</button>
          </motion.div>
        )}
      </AnimatePresence>, document.body)}
    </div>
  );
}

function StatusBanner() {
  const { me, can } = useSession();
  const st = me!.tenant.status;
  const sub = me!.subscription;
  let msg: string | null = null;
  if (st === "trial" && sub?.trial_ends_at) msg = `Free trial until ${new Date(sub.trial_ends_at).toLocaleDateString()}.`;
  if (st === "past_due") msg = "The eszy plan payment didn't go through. Renew soon to keep full access.";
  if (st === "read_only") msg = "This company is read-only until the eszy plan is renewed.";
  if (!msg) return null;
  return (
    <div className={cx("min-w-0 truncate rounded-lg px-3 py-1.5 text-[13px] font-semibold", st === "trial" ? "bg-[#e5eefb] text-[#24529a]" : "bg-[#fbe5dc] text-[#7a2b10]")}>
      {msg} {can("subscription.manage") && <NavLink to="/settings/subscription" className="underline">Manage plan</NavLink>}
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const qc = useQueryClient();
  const { me } = useSession();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => get<any[]>("/notifications"), refetchInterval: 60_000 });
  const unread = q.data?.filter((n) => !n.read_at).length ?? me?.unreadNotifications ?? 0;
  useEffect(() => {
    const h = () => { qc.invalidateQueries({ queryKey: ["notifications"] }); qc.invalidateQueries({ queryKey: ["inbox"] }); };
    window.addEventListener("eszy:mentioned", h);
    return () => window.removeEventListener("eszy:mentioned", h);
  }, [qc]);
  const markAll = async () => { await post("/notifications/read"); qc.invalidateQueries({ queryKey: ["notifications"] }); };
  // Close on a click anywhere outside, or Esc. (A full-screen backdrop can't do it here: the blurred header traps
  // "fixed" elements inside itself, so the backdrop only covered the header.)
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="relative" ref={box}>
      <button onClick={() => { if (!open) q.refetch(); setOpen((o) => !o); }} aria-label={`Notifications, ${unread} unread`} className="relative grid size-9 place-items-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10">
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-[#b4441f] px-1 text-center text-[10.5px] font-bold leading-[18px] text-white tabnum">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <>
          <div className="absolute right-0 top-11 z-40 w-[min(400px,92vw)] overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3"><strong className="text-[13.5px]">Notifications</strong>{unread > 0 && <button className="text-[13px] font-semibold text-[var(--brand)] dark:text-[var(--accent)]" onClick={markAll}>Mark all as read</button>}</div>
            <ul className="max-h-[65vh] overflow-y-auto">
              {(q.data ?? []).slice(0, 50).map((n) => (
                <li key={n.id}>
                  <button onClick={() => { setOpen(false); post("/notifications/read", { ids: [n.id] }).then(() => qc.invalidateQueries({ queryKey: ["notifications"] })); if (n.link) nav(n.link); }}
                    className={cx("flex w-full gap-3 border-b border-[var(--line)] px-4 py-3 text-left hover:bg-[var(--bg)]", !n.read_at && "bg-[var(--brand-soft)]/50")}>
                    <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-[var(--brand)]")} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold">{n.title}</span>
                      {n.body && <span className="block text-[12.5px] text-[var(--muted)]">{n.body}</span>}
                      <span className="mt-0.5 block text-[12px] text-[var(--muted)]">{fmtDateTime(n.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {!q.data?.length && <li className="p-8 text-center text-[13px] text-[var(--muted)]">You're all caught up.</li>}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * A thin bar along the top of the page while data is loading (a filter changed, a page of results, a save), so it's
 * always clear something is on its way. Background refreshes of badges don't show it. It waits a moment before
 * showing, so instant loads don't flicker.
 */
function LoadingBar() {
  const busy = useIsFetching({ predicate: (q) => !["approvals-count", "notifications"].includes(String(q.queryKey[0])) && !(q.queryKey[0] === "leads" && q.queryKey[1] === "pending-count") }) > 0;
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!busy) { setShow(false); return; }
    const t = setTimeout(() => setShow(true), 150);
    return () => clearTimeout(t);
  }, [busy]);
  return (
    <div aria-hidden className={cx("pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px] overflow-hidden transition-opacity duration-200", show ? "opacity-100" : "opacity-0")}>
      <div className="loading-bar h-full w-1/3 rounded-full bg-gradient-to-r from-[var(--brand-2)] via-[var(--brand)] to-[var(--neon,var(--brand-2))]" />
    </div>
  );
}
