import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../lib/api";
import { Avatar } from "./Avatar";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export type Mentionable = { id: string; name: string; has_photo?: boolean; designation?: string | null; on_project?: boolean };

/** People who can be tagged: on a project its team comes first; on a client or lead, everyone active. */
export const useMentionable = (projectId?: string | null, enabled = true) =>
  useQuery({ queryKey: ["mentionable", projectId ?? "all"], queryFn: () => get<Mentionable[]>(projectId ? `/projects/${projectId}/mentionable` : "/mentionable"), staleTime: 300_000, enabled });

/**
 * Typing @ in a text box opens a list of people, like ClickUp; picking someone writes "@Full Name". Used by comments and
 * by every text area that takes mentions. Call look() after typing or clicking, and give onKey the key presses first: it
 * returns true when it used the key.
 */
export function useMentionPicker(ref: RefObject<HTMLTextAreaElement | null>, { projectId, enabled = true, onText, onMention }: { projectId?: string | null; enabled?: boolean; onText: (v: string) => void; onMention?: (id: string) => void }) {
  const people = useMentionable(projectId, enabled);
  const [q, setQ] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const hits = useMemo(() => {
    if (q === null) return [];
    const t = q.toLowerCase();
    return (people.data ?? []).filter((p) => !t || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(t)) || p.name.toLowerCase().startsWith(t)).slice(0, 8);
  }, [q, people.data]);

  // Look at the text just before the caret: "@" then up to two words opens the list.
  const look = () => {
    const el = ref.current; if (!el || !enabled) return;
    const before = el.value.slice(0, el.selectionStart ?? el.value.length);
    const m = /(^|\s)@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/.exec(before);
    if (m) {
      setQ(m[2]); setAt(0);
      const r = el.getBoundingClientRect();
      const box = { left: r.left, width: Math.min(320, r.width) };
      // Above the text box, or over its lower part when there's no room above (a field at the top of a dialog).
      setPos(r.top > 380 ? { ...box, bottom: window.innerHeight - r.top + 6 } : { ...box, top: Math.min(r.top + 44, window.innerHeight - 380) });
    } else setQ(null);
  };
  const pick = (p: Mentionable) => {
    const el = ref.current!, value = el.value, caret = el.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/, `@${p.name} `);
    onText(before + value.slice(caret)); onMention?.(p.id); setQ(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (q === null || !hits.length) return false;
    if (e.key === "ArrowDown") setAt((i) => (i + 1) % hits.length);
    else if (e.key === "ArrowUp") setAt((i) => (i - 1 + hits.length) % hits.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(hits[at]);
    else if (e.key === "Escape") { e.stopPropagation(); setQ(null); }
    else return false;
    e.preventDefault();
    return true;
  };
  // Inside a dialog the list has to be in that dialog: the browser draws an open one above everything else on the page.
  const popup: ReactNode = q !== null && pos && createPortal(
    <div role="listbox" className="fixed z-[70] overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] py-1 shadow-[0_18px_50px_-12px_rgba(16,24,40,.35)]" style={pos}>
      <div className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-[.05em] text-[var(--muted)]">Mention someone</div>
      {!hits.length ? <p className="px-3 py-2 text-[13px] text-[var(--muted)]">{people.isLoading ? "Loading…" : "No one by that name"}</p> : hits.map((p, i) => (
        <button key={p.id} type="button" role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setAt(i)}
          className={cx("flex w-full items-center gap-2.5 px-3 py-1.5 text-left", i === at && "bg-[var(--bg)]")}>
          <Avatar id={p.id} name={p.name} hasPhoto={p.has_photo} size={24} />
          <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{p.name}</span>{p.designation && <span className="block truncate text-[11.5px] text-[var(--muted)]">{p.designation}</span>}</span>
          {p.on_project && <span className="shrink-0 rounded bg-[var(--brand-soft)] px-1.5 text-[10.5px] font-bold text-[var(--brand)] dark:text-white">On project</span>}
        </button>
      ))}
    </div>, ref.current?.closest("dialog") ?? document.body);
  return { look, onKey, popup, close: () => setTimeout(() => setQ(null), 150) };
}

/** A comment box that takes mentions, and remembers who was picked, so they're tagged even if two people share a name. */
export function MentionBox({ projectId, value, onChange, onMention, onSubmit, placeholder, className, autoFocus }: {
  projectId?: string | null; value: string; onChange: (v: string) => void; onMention: (id: string) => void; onSubmit?: () => void;
  placeholder?: string; className?: string; autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const m = useMentionPicker(ref, { projectId, onText: onChange, onMention });
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  return (
    <>
      <textarea ref={ref} value={value} placeholder={placeholder} rows={2} aria-label="Comment"
        onChange={(e) => { onChange(e.target.value); requestAnimationFrame(m.look); }} onClick={m.look} onBlur={m.close}
        onKeyDown={(e) => { if (!m.onKey(e) && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit?.(); } }}
        className={cx("w-full resize-none bg-transparent text-[13.5px] leading-relaxed outline-none placeholder:text-[var(--muted)]", className)} />
      {m.popup}
    </>
  );
}
