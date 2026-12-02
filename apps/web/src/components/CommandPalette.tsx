import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, Building2, CornerDownLeft, FileText, Search, User } from "lucide-react";
import { get } from "../lib/api";
import { useSession } from "../lib/session";
import { useClients, useUsers } from "../lib/hooks";
import { Avatar } from "./Avatar";
import { cx } from "./ui";

type Kind = "all" | "projects" | "clients" | "people" | "pages";
type Hit = { key: string; kind: Exclude<Kind, "all">; label: string; sub?: string; to: string; icon: ReactNode };

/**
 * "Search or jump to", like ClickUp's command bar: Ctrl+K / ⌘K anywhere. Finds projects, clients, people and pages
 * the person can open; arrows move, Enter opens.
 */
export function CommandPalette({ open, onClose, pages }: { open: boolean; onClose: () => void; pages: { to: string; label: string; icon: ReactNode }[] }) {
  const nav = useNavigate();
  const { can } = useSession();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const projects = useQuery({ queryKey: ["projects", "all"], queryFn: () => get<any[]>("/projects"), enabled: open, staleTime: 60_000 });
  const clients = useClients(open && can("clients.view"));
  const users = useUsers(open);
  useEffect(() => { if (open) { setQ(""); setAt(0); setKind("all"); setTimeout(() => input.current?.focus(), 10); } }, [open]);

  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    const has = (...xs: (string | null | undefined)[]) => !t || xs.some((x) => (x ?? "").toLowerCase().includes(t));
    const out: Hit[] = [];
    if (kind === "all" || kind === "pages") for (const p of pages) if (has(p.label)) out.push({ key: `pg${p.to}`, kind: "pages", label: p.label, sub: "Page", to: p.to, icon: p.icon });
    if (kind === "all" || kind === "projects") for (const p of projects.data ?? []) if (has(p.name, p.code, p.client_name)) out.push({ key: `p${p.id}`, kind: "projects", label: p.name, sub: [p.client_name, p.pm_name && `PM ${p.pm_name}`].filter(Boolean).join(" · "), to: `/projects/${p.id}`, icon: <Briefcase /> });
    if (kind === "all" || kind === "clients") for (const c of clients.data ?? []) if (has(c.name, c.company, c.email)) out.push({ key: `c${c.id}`, kind: "clients", label: c.company || c.name, sub: c.company && c.name !== c.company ? c.name : c.country ?? "Client", to: `/clients/${c.id}`, icon: <Building2 /> });
    if (kind === "all" || kind === "people") for (const u of users.data ?? []) if (u.status !== "disabled" && has(u.name, u.email, u.employee_code)) out.push({ key: `u${u.id}`, kind: "people", label: u.name, sub: [u.designation, u.team_name].filter(Boolean).join(" · ") || "Person", to: `/people/${u.id}`, icon: <Avatar id={u.id} name={u.name} hasPhoto={u.has_photo} size={22} /> });
    // Without a search, show a short mix; with one, the best matches first (name starts with the search).
    const starts = (h: Hit) => (t && h.label.toLowerCase().startsWith(t) ? 0 : 1);
    return out.sort((a, b) => starts(a) - starts(b)).slice(0, t ? 60 : 30);
  }, [q, kind, pages, projects.data, clients.data, users.data]);

  useEffect(() => { setAt(0); }, [q, kind]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);
  if (!open) return null;
  const go = (h?: Hit) => { if (!h) return; onClose(); nav(h.to); };
  const TABS: [Kind, string, ReactNode][] = [["all", "All", null], ["projects", "Projects", <Briefcase key="p" />], ["clients", "Clients", <Building2 key="c" />], ["people", "People", <User key="u" />], ["pages", "Pages", <FileText key="f" />]];
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 p-4 pt-[10vh] backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label="Search" className="flex max-h-[75vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_30px_80px_-20px_rgba(16,24,40,.45)]">
        <div className="flex items-center gap-3 border-b border-[var(--line)] px-5 py-4">
          <Search className="size-5 text-[var(--muted)]" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects, clients, people or pages…" aria-label="Search"
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(hits.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); go(hits[at]); }
            }}
            className="min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-[var(--muted)]" />
          <kbd className="rounded-md border border-[var(--line)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]">Esc</kbd>
        </div>
        <div className="flex gap-1 border-b border-[var(--line)] px-3 py-2">
          {TABS.map(([k, l, i]) => (
            <button key={k} type="button" onClick={() => { setKind(k); input.current?.focus(); }}
              className={cx("inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold [&>svg]:size-3.5", kind === k ? "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white" : "text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]")}>{i}{l}</button>
          ))}
        </div>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-2">
          {!hits.length ? <p className="px-3 py-8 text-center text-[13px] text-[var(--muted)]">{projects.isLoading ? "Loading…" : "Nothing matches."}</p> : hits.map((h, i) => (
            <button key={h.key} data-i={i} type="button" onMouseEnter={() => setAt(i)} onClick={() => go(h)}
              className={cx("flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left", i === at && "bg-[var(--bg)]")}>
              <span className="grid size-7 shrink-0 place-items-center text-[var(--muted)] [&>svg]:size-4">{h.icon}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium">{h.label}</span>{h.sub && <span className="block truncate text-[12px] text-[var(--muted)]">{h.sub}</span>}</span>
              <span className="shrink-0 text-[11.5px] capitalize text-[var(--muted)]">{h.kind === "pages" ? "page" : h.kind.replace(/s$/, "")}</span>
              {i === at && <CornerDownLeft className="size-4 shrink-0 text-[var(--brand)]" />}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 border-t border-[var(--line)] px-4 py-2 text-[12px] text-[var(--muted)]">
          <span><kbd className="rounded border border-[var(--line)] px-1">↑</kbd> <kbd className="rounded border border-[var(--line)] px-1">↓</kbd> move</span>
          <span><kbd className="rounded border border-[var(--line)] px-1">Enter</kbd> open</span>
          <span className="ml-auto">Ctrl+K / ⌘K opens this from anywhere</span>
        </div>
      </div>
    </div>
  );
}
