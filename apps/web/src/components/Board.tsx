import { Fragment, useState, type ReactNode } from "react";
import { ChevronsLeft } from "lucide-react";
import { cx } from "./ui";

/** Column colours in stage order, like ClickUp's status colours. */
export const STAGE_TONES = ["#0f9d8a", "#ea580c", "#7c3aed", "#0d9488", "#dc2626", "#2563eb", "#ca8a04", "#db2777", "#16a34a", "#64748b"];

export interface BoardColumn { id: string; name: string; tone: string }

/**
 * The board used by Projects and by the lead pipeline: a coloured heading per column, columns that fold to a strip,
 * and cards that are dragged to another column. With `ordered`, a card can also be dropped at a position in a column.
 */
export function Board<T extends { id: string }>({ columns, itemsIn, canMove, onMove, onOpen, card, empty, footer, foldKey, ordered = false, compact = false }: {
  columns: BoardColumn[];
  /** The cards of a column, in order. */
  itemsIn: (columnId: string) => T[];
  canMove: (item: T) => boolean;
  onMove: (id: string, columnId: string, index: number) => void;
  onOpen: (item: T) => void;
  card: (item: T, columnId: string) => ReactNode;
  empty: string;
  footer?: (columnId: string) => ReactNode;
  /** Where this browser remembers the folded columns. */
  foldKey: string;
  ordered?: boolean;
  /** All columns share the screen's width, without sideways scrolling (a phone still scrolls). */
  compact?: boolean;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<{ col: string; index: number } | null>(null);
  // Big companies have thousands of cards in a column: draw 40 and add more on request.
  const [shown, setShown] = useState<Record<string, number>>({});
  const [folded, setFolded] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(foldKey) ?? "{}"); } catch { return {}; } });
  const toggle = (id: string) => setFolded((f) => { const n = { ...f, [id]: !f[id] }; try { localStorage.setItem(foldKey, JSON.stringify(n)); } catch { /* storage off */ } return n; });
  const drop = (col: string, index: number) => {
    const id = dragId;
    setDragId(null); setOver(null);
    if (id) onMove(id, col, index);
  };
  const line = (col: string, index: number, tone: string) => ordered && dragId && over?.col === col && over.index === index && <div className="h-1 rounded" style={{ background: tone }} />;
  return (
    <div data-board className="-mx-1 -mt-1 overflow-x-auto pb-3 pt-1">
      <div className={cx("flex min-w-full items-start px-1", compact ? "gap-2 xl:gap-3" : "gap-3")}>
        {columns.map((c) => {
          const all = itemsIn(c.id);
          const limit = shown[c.id] ?? 40;
          const list = all.slice(0, limit);
          if (folded[c.id]) {
            // Folded column: a thin strip with the name running down it, like ClickUp.
            return (
              <button key={c.id} type="button" onClick={() => toggle(c.id)} title={`Show ${c.name}`}
                onDragOver={(e) => { if (dragId) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); drop(c.id, all.length); }}
                className="mx-1 flex min-h-[260px] w-11 shrink-0 flex-col items-center gap-2 self-stretch rounded-xl bg-black/[.03] py-2.5 hover:bg-black/[.06] dark:bg-white/[.04] dark:hover:bg-white/[.08]">
                <span className="rounded-md px-1 py-2 text-[11.5px] font-bold uppercase tracking-[.04em] text-white [writing-mode:vertical-rl]" style={{ background: c.tone }}>{c.name}</span>
                <span className="text-[12px] font-bold tabnum [writing-mode:vertical-rl]" style={{ color: c.tone }}>{all.length.toLocaleString()}</span>
              </button>
            );
          }
          return (
            <section key={c.id} aria-label={c.name} className={cx("flex max-w-[340px] flex-1 basis-0 flex-col rounded-xl", compact ? "min-w-[154px] lg:min-w-0" : all.length ? "min-w-[216px]" : "min-w-[188px]", over?.col === c.id && "bg-[var(--brand)]/[.06] ring-2 ring-[var(--brand)]/30")}
              onDragOver={(e) => { if (!dragId) return; e.preventDefault(); if (!list.length || over?.col !== c.id) setOver({ col: c.id, index: list.length }); }}
              onDrop={(e) => { e.preventDefault(); drop(c.id, over?.col === c.id ? over.index : list.length); }}>
              <header className={cx("group relative flex items-center px-1.5 pb-2.5 pt-1", compact ? "gap-1.5" : "gap-2")}>
                <span className={cx("inline-flex min-w-0 items-center rounded-md py-1 font-bold uppercase text-white", compact ? "gap-1 px-1.5 text-[11px]" : "max-w-[calc(100%-3.25rem)] gap-1.5 px-2 text-[12px] tracking-[.03em]")} style={{ background: c.tone }}>
                  <span className={cx("size-2.5 shrink-0 rounded-full border-2 border-white/90", compact && "max-[1400px]:hidden")} /><span className="truncate" title={c.name}>{c.name}</span>
                </span>
                <span className="shrink-0 text-[13px] font-bold tabnum" style={{ color: c.tone }}>{all.length.toLocaleString()}</span>
                <button type="button" onClick={() => toggle(c.id)} aria-label={`Fold ${c.name}`} title="Fold column"
                  className="absolute right-1 top-0.5 grid size-7 place-items-center rounded-md bg-[var(--bg)] text-[var(--muted)] opacity-0 transition hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100"><ChevronsLeft className="size-4" /></button>
              </header>
              <div className="grid max-h-[calc(100vh-300px)] grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto px-0.5 pb-2">
                {list.map((x, i) => {
                  const movable = canMove(x);
                  return (
                    <Fragment key={x.id}>
                      {dragId !== x.id && line(c.id, i, c.tone)}
                      <article draggable={movable} onDragStart={(e) => { setDragId(x.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDragId(null); setOver(null); }}
                        onDragOver={(e) => { if (!dragId) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setOver({ col: c.id, index: e.clientY < r.top + r.height / 2 ? i : i + 1 }); }}
                        onClick={() => onOpen(x)}
                        className={cx("min-w-0 cursor-pointer rounded-lg border border-[var(--line)] bg-[var(--card)] px-2.5 py-2 shadow-[0_1px_2px_rgba(16,24,40,.05)] transition hover:border-[var(--brand)]/40 hover:shadow-[0_4px_12px_-4px_rgba(16,24,40,.16)]", movable && "active:cursor-grabbing", dragId === x.id && "opacity-40")}>
                        {card(x, c.id)}
                      </article>
                    </Fragment>
                  );
                })}
                {line(c.id, list.length, c.tone)}
                {all.length > limit && (
                  <button type="button" onClick={() => setShown((m) => ({ ...m, [c.id]: limit + 40 }))}
                    className="rounded-lg py-2 text-[12.5px] font-semibold text-[var(--muted)] hover:bg-black/[.04] hover:text-[var(--text)] dark:hover:bg-white/5">
                    Show 40 more · {(all.length - limit).toLocaleString()} left
                  </button>
                )}
                {!list.length && <p className="rounded-lg border border-dashed border-[var(--line)] px-3 py-5 text-center text-[12.5px] text-[var(--muted)]">{empty}</p>}
                {footer?.(c.id)}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
