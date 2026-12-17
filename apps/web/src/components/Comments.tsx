import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, FolderKanban, ListTodo, Reply, Search, SmilePlus } from "lucide-react";
import { post } from "../lib/api";
import { useSession } from "../lib/session";
import { Avatar } from "./Avatar";
import { cx } from "./ui";

export { MentionBox, useMentionable } from "./Mentions";

const QUICK = ["👍", "❤️", "😂", "🎉", "👀", "🙏", "✅", "🔥"];

/**
 * Emoji reactions on any feed item (a comment, a submitted sheet, an approval, a change), plus the hover toolbar:
 * three quick emojis, more, and Reply. The parent sets `relative group/item` so the toolbar appears on hover.
 */
export function Reactions({ commentId, target, list, onChange, onReply }: {
  commentId?: string; target?: string; list: { emoji: string; user_id: string; name: string }[]; onChange: () => void; onReply?: () => void;
}) {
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
    try { await (commentId ? post(`/comments/${commentId}/reactions`, { emoji }) : post("/activity-reactions", { target, emoji })); } finally { onChange(); qc.invalidateQueries({ queryKey: ["inbox"] }); }
  };
  return (
    <>
      {/* Hover toolbar, top right of the item. */}
      <div className={cx("absolute -top-6 right-2 z-[5] flex items-center gap-0.5 rounded-lg border border-[var(--line)] bg-[var(--card)] p-0.5 shadow-md transition", open ? "opacity-100" : "pointer-events-none opacity-0 group-hover/item:pointer-events-auto group-hover/item:opacity-100 group-focus-within/item:pointer-events-auto group-focus-within/item:opacity-100")}>
        {QUICK.slice(0, 3).map((e) => <button key={e} type="button" onClick={() => toggle(e)} title={`React ${e}`} className="grid size-7 place-items-center rounded-md text-[14px] transition hover:scale-110 hover:bg-[var(--bg)]">{e}</button>)}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-label="More reactions" title="More reactions" className="grid size-7 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]"><SmilePlus className="size-4" /></button>
        {onReply && <button type="button" onClick={onReply} title="Reply" className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-semibold text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--brand)]"><Reply className="size-3.5" />Reply</button>}
        {open && (
          <div className="absolute right-0 top-full z-[6] mt-1 flex gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--card)] p-1 shadow-lg">
            {QUICK.map((e) => <button key={e} type="button" onClick={() => toggle(e)} className="grid size-8 place-items-center rounded-lg text-[17px] transition hover:scale-110 hover:bg-[var(--bg)]">{e}</button>)}
          </div>
        )}
      </div>
      {groups.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {groups.map((g) => (
            <button key={g.emoji} type="button" onClick={() => toggle(g.emoji)} title={g.names.join(", ")}
              className={cx("inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[12px] font-semibold tabnum transition", g.me ? "border-[var(--brand)]/50 bg-[var(--brand-soft)] text-[var(--brand)] dark:text-white" : "border-[var(--line)] bg-[var(--card)] hover:border-[var(--brand)]/40")}>
              <span className="text-[13px] leading-none">{g.emoji}</span>{g.names.length}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * What a comment is about: the project, or one of its tasks. A small pill that opens a searchable list above it,
 * instead of the browser's own dropdown (which looks out of place, especially in dark mode).
 */
export function AboutPicker({ value, onChange, tasks }: { value: string; onChange: (v: string) => void; tasks: { id: string; title: string }[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const current = tasks.find((t) => t.id === value);
  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect();
    setPos({ left: Math.min(r.left, window.innerWidth - 330), bottom: window.innerHeight - r.top + 6 });
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const list = tasks.filter((t) => !q || t.title.toLowerCase().includes(q.toLowerCase()));
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(""); };
  const Row = ({ v, icon, label }: { v: string; icon: React.ReactNode; label: string }) => (
    <button type="button" onClick={() => pick(v)} className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition hover:bg-[var(--bg)]", value === v && "bg-[var(--brand-soft)] font-semibold text-[var(--brand)] dark:text-white")}>
      <span className="shrink-0 text-[var(--muted)] [&>svg]:size-3.5">{icon}</span><span className="min-w-0 flex-1 truncate">{label}</span>{value === v && <Check className="size-3.5 shrink-0" />}
    </button>
  );
  return (
    <>
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} title="What the comment is about"
        className="inline-flex h-8 min-w-0 max-w-[210px] items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--card)] px-3 text-[12.5px] font-medium transition hover:border-[var(--brand-2)]/50 hover:bg-[var(--brand-soft)]">
        {current ? <ListTodo className="size-3.5 shrink-0 text-[var(--brand)]" /> : <FolderKanban className="size-3.5 shrink-0 text-[var(--brand)]" />}
        <span className="min-w-0 truncate">{current ? current.title : "About the project"}</span>
        <ChevronDown className={cx("size-3.5 shrink-0 text-[var(--muted)] transition", open && "rotate-180")} />
      </button>
      {open && pos && createPortal(
        <div ref={pop} role="listbox" style={{ left: pos.left, bottom: pos.bottom }}
          className="fixed z-[70] w-[320px] overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-[0_18px_50px_-12px_rgba(16,24,40,.45)]">
          {tasks.length > 5 && (
            <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
              <Search className="size-3.5 text-[var(--muted)]" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--muted)]" />
            </div>
          )}
          <div className="max-h-72 overflow-y-auto p-1.5 scrollbar-thin">
            <Row v="" icon={<FolderKanban />} label="About the project" />
            {list.length > 0 && <div className="px-2.5 pb-1 pt-2 text-[10.5px] font-bold uppercase tracking-[.07em] text-[var(--muted)]">Tasks</div>}
            {list.map((t) => <Row key={t.id} v={t.id} icon={<ListTodo />} label={t.title} />)}
            {q && !list.length && <p className="px-2.5 py-3 text-[12.5px] text-[var(--muted)]">No task matches.</p>}
          </div>
        </div>, document.body)}
    </>
  );
}
