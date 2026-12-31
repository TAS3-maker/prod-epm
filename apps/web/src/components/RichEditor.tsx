import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Bold, Code, Eye, Heading2, Italic, Link2, List, ListOrdered, Pencil, Quote, Strikethrough } from "lucide-react";
import { useMentionable, useMentionPicker } from "./Mentions";

/**
 * Text areas with a small formatting bar: bold, italic, strike, heading, bullet and numbered lists, quote, code and links,
 * plus a Preview. Text is kept as light markdown (**bold**, _italic_, - lists…), so it stays readable anywhere
 * (emails, exports, Astra) and shows formatted wherever eszy displays it (see RichText).
 */
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  inputClassName?: string;
  /** Typing @ offers people to mention: true for everyone, or a project id to list its team first. The server must put them in the Inbox (saveMentions). */
  mention?: boolean | string;
};

export const RichEditor = forwardRef<HTMLTextAreaElement, Props>(function RichEditor({ className, inputClassName, value, onChange, disabled, rows, mention, ...p }, ref) {
  const ta = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ta.current!);
  const [preview, setPreview] = useState(false);
  const text = String(value ?? "");
  const emit = (next: string, selStart: number, selEnd = selStart) => {
    onChange?.({ target: { value: next }, currentTarget: { value: next } } as any);
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(selStart, selEnd); } });
  };
  const tag = useMentionPicker(ta, { projectId: typeof mention === "string" ? mention : null, enabled: !!mention && !disabled, onText: (v) => onChange?.({ target: { value: v }, currentTarget: { value: v } } as any) });
  /** Wrap the selection, e.g. **bold**; with nothing selected, insert the markers around a placeholder. */
  const wrap = (before: string, after = before, placeholder = "text") => {
    const el = ta.current; if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const sel = text.slice(s, e) || placeholder;
    emit(text.slice(0, s) + before + sel + after + text.slice(e), s + before.length, s + before.length + sel.length);
  };
  /** Prefix each selected line, e.g. "- " for bullets or "1. " for a numbered list. */
  const lines = (prefix: (i: number) => string) => {
    const el = ta.current; if (!el) return;
    const s = text.lastIndexOf("\n", el.selectionStart - 1) + 1;
    const eIdx = text.indexOf("\n", el.selectionEnd);
    const e = eIdx === -1 ? text.length : eIdx;
    const block = text.slice(s, e).split("\n").map((l, i) => prefix(i) + l.replace(/^(\s*([-*]|\d+\.)\s+|>\s?|#{1,3}\s)/, "")).join("\n");
    emit(text.slice(0, s) + block + text.slice(e), s + block.length);
  };
  const link = () => {
    const el = ta.current; if (!el) return;
    const url = window.prompt("Link address", "https://");
    if (!url) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const label = text.slice(s, e) || "link";
    const md = `[${label}](${url})`;
    emit(text.slice(0, s) + md + text.slice(e), s + md.length);
  };
  // Continue lists when pressing Enter inside one; keyboard shortcuts for bold, italic and link.
  const onKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && tag.onKey(ev)) return;
    p.onKeyDown?.(ev);
    if (ev.defaultPrevented) return;
    const mod = ev.metaKey || ev.ctrlKey;
    if (mod && ev.key.toLowerCase() === "b") { ev.preventDefault(); wrap("**"); return; }
    if (mod && ev.key.toLowerCase() === "i") { ev.preventDefault(); wrap("_"); return; }
    if (mod && ev.key.toLowerCase() === "k") { ev.preventDefault(); link(); return; }
    if (ev.key === "Enter" && !ev.shiftKey) {
      const el = ev.currentTarget; const pos = el.selectionStart;
      const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
      const line = text.slice(lineStart, pos);
      const m = /^(\s*)([-*]|(\d+)\.)\s+(.*)$/.exec(line);
      if (m) {
        ev.preventDefault();
        if (!m[4].trim()) { emit(text.slice(0, lineStart) + text.slice(pos), lineStart); return; }
        const next = m[3] ? `${m[1]}${Number(m[3]) + 1}. ` : `${m[1]}${m[2]} `;
        emit(text.slice(0, pos) + "\n" + next + text.slice(pos), pos + 1 + next.length);
      }
    }
  };
  const tools: [ReactNode, string, () => void][] = [
    [<Bold key="b" />, "Bold (Ctrl+B)", () => wrap("**")], [<Italic key="i" />, "Italic (Ctrl+I)", () => wrap("_")], [<Strikethrough key="s" />, "Strikethrough", () => wrap("~~")],
    [<Heading2 key="h" />, "Heading", () => lines(() => "## ")], [<List key="ul" />, "Bullet list", () => lines(() => "- ")], [<ListOrdered key="ol" />, "Numbered list", () => lines((i) => `${i + 1}. `)],
    [<Quote key="q" />, "Quote", () => lines(() => "> ")], [<Code key="c" />, "Code", () => wrap("`")], [<Link2 key="l" />, "Link (Ctrl+K)", link],
  ];
  return (
    <div className={cx("rich-editor w-full min-w-0 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] transition focus-within:border-[var(--brand-2)] focus-within:ring-[3px] focus-within:ring-[var(--brand-2)]/20", disabled && "opacity-70", className)}>
      {!disabled && (
        <div className="flex items-center gap-0.5 border-b border-[var(--line)] bg-[var(--bg)]/60 px-1.5 py-1">
          {!preview && tools.map(([icon, label, fn], i) => (
            <button key={i} type="button" tabIndex={-1} title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={fn}
              className="grid size-7 place-items-center rounded-md text-[var(--muted)] transition hover:bg-[var(--card)] hover:text-[var(--text)] [&_svg]:size-[15px]">{icon}</button>
          ))}
          <button type="button" onClick={() => setPreview((x) => !x)} className="ml-auto flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-semibold text-[var(--muted)] hover:bg-[var(--card)] hover:text-[var(--text)]">
            {preview ? <><Pencil className="size-3.5" />Write</> : <><Eye className="size-3.5" />Preview</>}
          </button>
        </div>
      )}
      {preview ? (
        <div className="min-h-24 px-3 py-2 text-[13.5px]">{text.trim() ? <RichText text={text} /> : <p className="text-[var(--muted)]">Nothing to preview yet.</p>}</div>
      ) : (
        <textarea ref={ta} value={value} disabled={disabled} rows={rows ?? 4} {...p} onKeyDown={onKeyDown}
          onChange={(e) => { onChange?.(e); if (mention) requestAnimationFrame(tag.look); }}
          onClick={(e) => { p.onClick?.(e); if (mention) tag.look(); }} onBlur={(e) => { p.onBlur?.(e); if (mention) tag.close(); }}
          className={cx("block w-full resize-y bg-transparent px-3 py-2 text-[13.5px] leading-relaxed outline-none placeholder:text-[var(--muted)]/70", inputClassName)} />
      )}
      {tag.popup}
    </div>
  );
});

// ------------------------------------------------------------------------------------------------ showing it
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function inline(s: string) {
  let h = esc(s);
  h = h.replace(/`([^`]+)`/g, '<code class="rounded bg-black/5 px-1 py-px text-[0.92em] dark:bg-white/10">$1</code>');
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer" class="font-semibold text-[var(--brand)] underline dark:text-[var(--accent)]">$1</a>');
  h = h.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noreferrer" class="font-semibold text-[var(--brand)] underline break-all dark:text-[var(--accent)]">$2</a>');
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^\w])_([^_]+)_(?!\w)/g, "$1<em>$2</em>").replace(/~~([^~]+)~~/g, "<s>$1</s>");
  return h;
}
/** Text from the old system (and some pastes) is HTML: turn it into the editor's light markdown. Plain text comes back as is. */
export const looksLikeHtml = (t: string) => /<\/?(p|br|div|ul|ol|li|strong|b|em|i|u|a|h[1-6]|span|blockquote)\b[^>]*>/i.test(t);
export function htmlToMd(t: string | null | undefined): string {
  const text = String(t ?? "");
  if (!looksLikeHtml(text) || typeof DOMParser === "undefined") return text;
  const doc = new DOMParser().parseFromString(text, "text/html");
  const walk = (n: Node, listKind?: "ul" | "ol", idx = { i: 0 }): string => {
    if (n.nodeType === 3) return (n.textContent ?? "").replace(/\s+/g, " ");
    if (n.nodeType !== 1) return "";
    const el = n as HTMLElement, tag = el.tagName.toLowerCase();
    const kids = (k?: "ul" | "ol") => { const c = { i: 0 }; return [...el.childNodes].map((x) => walk(x, k, c)).join(""); };
    switch (tag) {
      case "br": return "\n";
      case "strong": case "b": { const v = kids().trim(); return v ? `**${v}**` : ""; }
      case "em": case "i": { const v = kids().trim(); return v ? `_${v}_` : ""; }
      case "s": case "strike": case "del": { const v = kids().trim(); return v ? `~~${v}~~` : ""; }
      case "code": return `\`${kids()}\``;
      case "a": { const href = el.getAttribute("href") ?? "", v = kids().trim(); return /^https?:/i.test(href) && v && v !== href ? `[${v}](${href})` : href || v; }
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": return `\n## ${kids().trim()}\n`;
      case "blockquote": return `\n${kids().trim().split("\n").map((l) => `> ${l}`).join("\n")}\n`;
      case "ul": case "ol": return `\n${kids(tag)}\n`;
      case "li": { idx.i += 1; return `${listKind === "ol" ? `${idx.i}.` : "-"} ${kids().trim()}\n`; }
      case "p": case "div": return `\n${kids().trim()}\n`;
      default: return kids(listKind);
    }
  };
  return walk(doc.body).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Shows text written with the editor: headings, lists, quotes, bold, italic, code and links. Safe: everything else is escaped. */
export function RichText({ text, className, mentions }: { text: string; className?: string; mentions?: string[] }) {
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of htmlToMd(text).split("\n")) {
    const line = raw.trimEnd();
    const ul = /^\s*[-*]\s+(.*)$/.exec(line), ol = /^\s*\d+\.\s+(.*)$/.exec(line), q = /^>\s?(.*)$/.exec(line), hd = /^(#{1,3})\s+(.*)$/.exec(line);
    if (ul || ol) {
      const want = ul ? "ul" : "ol";
      if (list !== want) { close(); out.push(want === "ul" ? '<ul class="my-1 list-disc pl-5">' : '<ol class="my-1 list-decimal pl-5">'); list = want; }
      out.push(`<li>${inline((ul ?? ol)![1])}</li>`);
      continue;
    }
    close();
    if (hd) out.push(`<p class="mt-2 font-bold ${hd[1].length === 1 ? "text-[14.5px]" : "text-[13.5px]"}">${inline(hd[2])}</p>`);
    else if (q) out.push(`<blockquote class="my-1 border-l-2 border-[var(--brand-2)]/50 pl-3 text-[var(--muted)]">${inline(q[1])}</blockquote>`);
    else if (!line.trim()) out.push('<div class="h-2"></div>');
    else out.push(`<p>${inline(line)}</p>`);
  }
  close();
  let html = out.join("");
  // @mentions of real people show as a coloured tag. Names are escaped the same way the text was.
  for (const n of [...(mentions ?? [])].filter(Boolean).sort((a, b) => b.length - a.length)) {
    const e = esc(n);
    html = html.split(`@${e}`).join(`<span class="mention">@${e}</span>`);
  }
  return <div className={cx("rich-text break-words leading-relaxed", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
/** Text that can tag people, with their names shown as coloured tags. */
export function TaggedText({ text, className, projectId }: { text: string; className?: string; projectId?: string | null }) {
  const people = useMentionable(projectId, text.includes("@"));
  return <RichText text={text} className={className} mentions={(people.data ?? []).map((x) => x.name)} />;
}
/** The same text without formatting marks, for one-line places (table cells, notifications). */
export const plainText = (s: string | null | undefined) =>
  String(s ?? "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/(\*\*|~~|`)/g, "").replace(/(^|[^\w])_([^_]+)_(?!\w)/g, "$1$2").replace(/^\s*([-*]|\d+\.|>|#{1,3})\s+/gm, "").replace(/\n+/g, " · ").trim();

/**
 * Long notes collapsed to a few lines with "Show more" / "Show less". The toggle only appears when the text is actually
 * cut off.
 */
export function ClampText({ text, lines = 2, className }: { text: string; lines?: 2 | 3 | 4; className?: string }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  const clamp = lines === 2 ? "line-clamp-2" : lines === 3 ? "line-clamp-3" : "line-clamp-4";
  return (
    <div className={className}>
      <div ref={box} className={cx("break-words", open ? "max-h-72 overflow-y-auto pr-1" : clamp)}><RichText text={text} /></div>
      {(cut || open) && (
        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((x) => !x); }} className="mt-0.5 text-[12.5px] font-semibold text-[var(--brand)] hover:underline">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
