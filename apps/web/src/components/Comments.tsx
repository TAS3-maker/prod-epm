import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SmilePlus } from "lucide-react";
import { get, post } from "../lib/api";
import { useSession } from "../lib/session";
import { Avatar } from "./Avatar";
import { cx } from "./ui";

export type Mentionable = { id: string; name: string; has_photo?: boolean; designation?: string | null; on_project?: boolean };

/** People who can be tagged: on a project its team comes first; on a client or lead, everyone active. */
export const useMentionable = (projectId?: string | null) =>
  useQuery({ queryKey: ["mentionable", projectId ?? "all"], queryFn: () => get<Mentionable[]>(projectId ? `/projects/${projectId}/mentionable` : "/mentionable"), staleTime: 300_000 });

/**
 * A comment box where typing @ opens a list of people, like ClickUp. Picking someone writes "@Full Name" into the text
 * and remembers who it was, so they're tagged even if two people share a first name.
 */
export function MentionBox({ projectId, value, onChange, onMention, onSubmit, placeholder, className, autoFocus }: {
  projectId?: string | null; value: string; onChange: (v: string) => void; onMention: (id: string) => void; onSubmit?: () => void;
  placeholder?: string; className?: string; autoFocus?: boolean;
}) {
  const people = useMentionable(projectId);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [q, setQ] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);

  const hits = useMemo(() => {
    if (q === null) return [];
    const t = q.toLowerCase();
    return (people.data ?? []).filter((p) => !t || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(t)) || p.name.toLowerCase().startsWith(t)).slice(0, 8);
  }, [q, people.data]);

  // Look at the text just before the caret: "@" then up to two words opens the list.
  const look = () => {
    const el = ref.current; if (!el) return;
    const before = el.value.slice(0, el.selectionStart ?? el.value.length);
    const m = /(^|\s)@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/.exec(before);
    if (m) {
      setQ(m[2]); setAt(0);
      const r = el.getBoundingClientRect();
      setPos({ left: r.left, top: r.top, width: Math.min(320, r.width) });
    } else setQ(null);
  };
  const pick = (p: Mentionable) => {
    const el = ref.current!; const caret = el.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/, `@${p.name} `);
    const next = before + value.slice(caret);
    onChange(next); onMention(p.id); setQ(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (q !== null && hits.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => (i + 1) % hits.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i - 1 + hits.length) % hits.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(hits[at]); return; }
      if (e.key === "Escape") { e.preventDefault(); setQ(null); return; }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit?.(); }
  };
  return (
    <>
      <textarea ref={ref} value={value} placeholder={placeholder} rows={2} aria-label="Comment"
        onChange={(e) => { onChange(e.target.value); requestAnimationFrame(look); }} onKeyDown={onKey} onClick={look} onBlur={() => setTimeout(() => setQ(null), 150)}
        className={cx("w-full resize-none bg-transparent text-[13.5px] leading-relaxed outline-none placeholder:text-[var(--muted)]", className)} />
      {q !== null && pos && createPortal(
        <div role="listbox" className="fixed z-[70] overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] py-1 shadow-[0_18px_50px_-12px_rgba(16,24,40,.35)]"
          style={{ left: pos.left, bottom: window.innerHeight - pos.top + 6, width: pos.width }}>
          <div className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-[.05em] text-[var(--muted)]">Mention someone</div>
          {!hits.length ? <p className="px-3 py-2 text-[13px] text-[var(--muted)]">{people.isLoading ? "Loading…" : "No one by that name"}</p> : hits.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setAt(i)}
              className={cx("flex w-full items-center gap-2.5 px-3 py-1.5 text-left", i === at && "bg-[var(--bg)]")}>
              <Avatar id={p.id} name={p.name} hasPhoto={p.has_photo} size={24} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{p.name}</span>{p.designation && <span className="block truncate text-[11.5px] text-[var(--muted)]">{p.designation}</span>}</span>
              {p.on_project && <span className="shrink-0 rounded bg-[var(--brand-soft)] px-1.5 text-[10.5px] font-bold text-[var(--brand)] dark:text-white">On project</span>}
            </button>
          ))}
        </div>, document.body)}
    </>
  );
}

const QUICK = ["👍", "❤️", "😂", "🎉", "👀", "🙏", "✅", "🔥"];

/** Emoji reactions under a comment: tap one to add yours, tap again to take it back. */
export function Reactions({ commentId, list, onChange }: { commentId: string; list: { emoji: string; user_id: string; name: string }[]; onChange: () => void }) {
  const { me } = useSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState(list);
  useEffect(() => setLocal(list), [list]);
  const mine = me!.user.id;
  const groups = useMemo(() => {
    const g = new Map<string, { emoji: string; names: string[]; me: boolean }>();
    for (const r of local) { const x = g.get(r.emoji) ?? { emoji: r.emoji, names: [], me: false }; x.names.push(r.user_id === mine ? "You" : r.name); x.me ||= r.user_id === mine; g.set(r.emoji, x); }
    return [...g.values()];
  }, [local, mine]);
  const toggle = async (emoji: string) => {
    setOpen(false);
    // Show it straight away; the server answer follows.
    setLocal((l) => (l.some((r) => r.emoji === emoji && r.user_id === mine) ? l.filter((r) => !(r.emoji === emoji && r.user_id === mine)) : [...l, { emoji, user_id: mine, name: me!.user.name }]));
    try { await post(`/comments/${commentId}/reactions`, { emoji }); } finally { onChange(); qc.invalidateQueries({ queryKey: ["inbox"] }); }
  };
  return (
    <div className="relative mt-1.5 flex flex-wrap items-center gap-1">
      {groups.map((g) => (
        <button key={g.emoji} type="button" onClick={() => toggle(g.emoji)} title={g.names.join(", ")}
          className={cx("inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[12px] font-semibold tabnum transition", g.me ? "border-[var(--brand)]/50 bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white" : "border-[var(--line)] bg-[var(--card)] hover:border-[var(--brand)]/40")}>
          <span className="text-[13px] leading-none">{g.emoji}</span>{g.names.length}
        </button>
      ))}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label="Add reaction" title="React"
        className="grid h-6 w-7 place-items-center rounded-full text-[var(--muted)] transition hover:bg-[var(--bg)] hover:text-[var(--text)]"><SmilePlus className="size-3.5" /></button>
      {open && (
        <>
          <div className="fixed inset-0 z-[40]" onClick={() => setOpen(false)} />
          <div className="absolute bottom-full left-0 z-[41] mb-1 flex gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--card)] p-1 shadow-lg">
            {QUICK.map((e) => <button key={e} type="button" onClick={() => toggle(e)} className="grid size-8 place-items-center rounded-lg text-[17px] transition hover:scale-110 hover:bg-[var(--bg)]">{e}</button>)}
          </div>
        </>
      )}
    </div>
  );
}
