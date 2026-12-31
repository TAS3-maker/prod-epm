import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { DeactivatedTag } from "./Deactivated";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "./magic";
import { Check, CheckCheck, ChevronDown, ChevronRight, Download, Pencil, Undo2 } from "lucide-react";
import { Avatar } from "./Avatar";
import { CATS } from "./Charts";
import { Button, Card, Field, HoursInput, Modal, Pill, Textarea, cx, fmtDate, hrs, plainText, useConfirm, useToast } from "./ui";
import { ClampText } from "./RichEditor";
import { EntryReviewButtons, ReviewBadge, useEntryReview } from "./EntryReview";

/**
 * Timesheets shown the same way everywhere: one row per person per day (a sheet), collapsed by default, that opens to
 * the day's entries. Waiting days can be approved or sent back one by one, picked with checkboxes, or all at once.
 */

export type SheetEntry = {
  id: string; project_id: string; project_name: string; client_name?: string | null; category?: string | null; activity?: string | null;
  task?: string | null; description?: string | null; minutes: number; invoice_state?: string | null; offline?: boolean; offline_reason?: string | null;
  review?: string | null; review_note?: string | null; reviewed_by_name?: string | null;
};
export type SheetDay = {
  id: string; date: string; status?: string | null; minutes: number; entries: SheetEntry[]; entryCount?: number;
  user_id?: string; user_name?: string; team_name?: string | null; decided_by_name?: string | null; wfh?: string | null;
};

export const KIND_CHIP: Record<string, string> = {
  billable: "bg-[#e7f6ee] text-[#17663f] dark:bg-[#17663f]/25 dark:text-[#7ee2b0]",
  inhouse: "bg-[var(--brand-soft)] text-[var(--brand)] dark:text-[#d6a8ff]",
  no_work: "bg-[#fdf1e1] text-[#94540c] dark:bg-[#94540c]/25 dark:text-[#ffd08a]",
};
const STATUS_DOT: Record<string, string> = { approved: "bg-[#22a06b]", submitted: "bg-[#e5a020]", rejected: "bg-[#d4483b]", draft: "bg-[#9aa1ac]" };
const INVOICE_PILL: Record<string, [string, string]> = { invoiced: ["paid", "Invoiced"], not_invoiced: ["draft", "Not invoiced"], refunded: ["refunded", "Refunded"], cancelled: ["cancelled", "Cancelled"] };
const kindLabel = (k?: string | null) => CATS.find((c) => c.key === (k ?? "billable"))?.label ?? k ?? "";
/** "In-House" and "In-house" (or "No Work" and "no_work") name the same thing: don't show both. */
const norm = (v: string) => v.toLowerCase().replace(/[^a-z]/g, "");

export function dayStatus(x: { status?: string | null; decided_by_name?: string | null }) {
  if (x.status === "approved") return x.decided_by_name ? `Approved by ${x.decided_by_name}` : "Approved";
  if (x.status === "rejected") return x.decided_by_name ? `Sent back by ${x.decided_by_name}` : "Sent back";
  if (x.status === "submitted") return "Waiting for approval";
  return "Draft, not submitted";
}

/** Flat entries (each with sheet_id, date, status and the person) grouped into days, newest first. */
export function daysFromEntries(rows: any[]): SheetDay[] {
  const m = new Map<string, SheetDay>();
  for (const r of rows) {
    const k = r.sheet_id ?? `${r.user_id ?? ""}:${r.date}`;
    let d = m.get(k);
    if (!d) {
      d = { id: k, date: r.date, status: r.status, minutes: 0, entries: [], user_id: r.user_id, user_name: r.user_name, team_name: r.team_name, decided_by_name: r.decided_by_name };
      m.set(k, d);
    }
    d.minutes += r.minutes;
    d.entries.push(r);
  }
  return [...m.values()].sort((a, b) => (a.date === b.date ? (a.user_name ?? "").localeCompare(b.user_name ?? "") : a.date < b.date ? 1 : -1));
}

export function SheetDays({ days, showPerson = true, totalLabel, onDecide, busy, extra, empty = "No sheets in these dates.", exportName, footer, loading }: {
  days: SheetDay[];
  showPerson?: boolean;
  /** Shown on the right of the bar above the list, e.g. "827 days · 2,517 entries". */
  totalLabel?: ReactNode;
  /** When given, waiting days get Approve / Send back, checkboxes and "Approve all". */
  onDecide?: (ids: string[], action: "approve" | "reject", note?: string) => Promise<unknown> | void;
  busy?: boolean;
  /** Extra buttons on a day's row (e.g. Reopen). */
  extra?: (d: SheetDay) => ReactNode;
  empty?: string;
  exportName?: string;
  footer?: ReactNode;
  loading?: boolean;
}) {
  const confirm = useConfirm();
  const er = useEntryReview();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string>>(new Set());
  const waiting = onDecide ? days.filter((d) => d.status === "submitted") : [];
  const allOpen = days.length > 0 && days.every((x) => open.has(x.id));
  const toggle = (id: string) => setOpen((o) => { const m = new Set(o); m.has(id) ? m.delete(id) : m.add(id); return m; });
  const pick = (ids: string[], on: boolean) => setSel((x) => { const n = new Set(x); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; });
  const picked = waiting.filter((d) => sel.has(d.id));
  const [editing, setEditing] = useState<{ e: SheetEntry; approved: boolean } | null>(null);
  const run = async (ids: string[], action: "approve" | "reject", approved = false) => {
    if (!onDecide || !ids.length) return;
    let note = "";
    if (action === "reject") {
      const r = await confirm({
        title: `Send ${ids.length === 1 ? "this sheet" : `${ids.length} sheets`} back?`,
        body: approved ? "It's approved already. Its hours come out of the approved totals and billing until it's approved again. They'll fix the entries and submit again." : "They'll be able to change the entries and submit again.",
        confirm: "Send back", reason: approved ? "Why? (they'll see this)" : undefined,
      });
      if (r === false) return;
      note = r;
    }
    await onDecide(ids, action, note);
    pick(ids, false);
  };
  const download = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Date", ...(showPerson ? ["Employee"] : []), "Project", "Kind", "Work type", "Task", "Notes", "Hours", "Sheet"];
    const lines = [head.join(",")];
    for (const d of days) for (const e of d.entries)
      lines.push([d.date, ...(showPerson ? [d.user_name] : []), e.project_name, kindLabel(e.category), e.activity, e.task, plainText(e.description ?? ""), (e.minutes / 60).toFixed(2), dayStatus(d)].map(esc).join(","));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `${exportName}.csv`;
    a.click();
  };

  if (!days.length) return <Card><p className="py-8 text-center text-[13.5px] text-[var(--muted)]">{empty}</p></Card>;
  return (
    <div className={cx("transition-opacity", loading && "opacity-60")}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[13px] text-[var(--muted)]">
        <span className="inline-flex items-center gap-2.5">
          {waiting.length > 0 && (
            <input type="checkbox" className="size-4 accent-[var(--brand)]" aria-label="Pick every waiting sheet shown"
              checked={waiting.every((d) => sel.has(d.id))} onChange={(e) => pick(waiting.map((d) => d.id), e.target.checked)} />
          )}
          {totalLabel ?? `${days.length} ${days.length === 1 ? "day" : "days"}`}
        </span>
        <span className="inline-flex flex-wrap items-center gap-3">
          <button type="button" className="font-semibold text-[var(--brand)] hover:underline" onClick={() => setOpen(allOpen ? new Set() : new Set(days.map((x) => x.id)))}>
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
          {exportName && <button type="button" className="inline-flex items-center gap-1 font-semibold hover:text-[var(--text)]" onClick={download}><Download className="size-3.5" />CSV</button>}
          {waiting.length > 0 && (
            <Button size="sm" busy={busy} onClick={() => run((picked.length ? picked : waiting).map((d) => d.id), "approve")}>
              <CheckCheck />{picked.length ? `Approve ${picked.length} picked` : `Approve all ${waiting.length} waiting`}
            </Button>
          )}
          {picked.length > 0 && <Button size="sm" variant="secondary" busy={busy} onClick={() => run(picked.map((d) => d.id), "reject")}><Undo2 />Send {picked.length} back</Button>}
        </span>
      </div>
      <div className="space-y-2">
        {days.map((x) => {
          const isOpen = open.has(x.id);
          const byKind = new Map<string, number>();
          for (const r of x.entries) byKind.set(r.category ?? "billable", (byKind.get(r.category ?? "billable") ?? 0) + r.minutes);
          const count = x.entryCount ?? x.entries.length;
          const canAct = !!onDecide && x.status === "submitted";
          return (
            <section key={x.id} className={cx("overflow-hidden rounded-2xl border bg-[var(--card)] shadow-[0_1px_2px_rgba(16,24,40,.05)]", sel.has(x.id) ? "border-[var(--brand-2)] ring-2 ring-[var(--brand-2)]/20" : "border-[var(--line)]")}>
              <header role="button" tabIndex={0} aria-expanded={isOpen} onClick={() => toggle(x.id)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(x.id); } }}
                className={cx("flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 hover:bg-black/[.02] dark:hover:bg-white/[.04]", isOpen && "border-b border-[var(--line)] bg-black/[.015] dark:bg-white/[.03]")}>
                {canAct
                  ? <input type="checkbox" className="size-4 shrink-0 accent-[var(--brand)]" checked={sel.has(x.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => pick([x.id], e.target.checked)} aria-label={`Pick ${x.user_name ?? ""} ${x.date}`} />
                  : onDecide && waiting.length > 0 ? <span className="size-4 shrink-0" /> : null}
                {isOpen ? <ChevronDown className="size-4 shrink-0 text-[var(--muted)]" /> : <ChevronRight className="size-4 shrink-0 text-[var(--muted)]" />}
                {showPerson && x.user_id
                  ? (
                    // Only the name opens the person; the rest of the row opens and closes the day.
                    <span className="flex w-[220px] min-w-0 shrink-0 items-center gap-2.5">
                      <Avatar id={x.user_id} name={x.user_name ?? ""} size={30} />
                      <span className="min-w-0">
                        <Link to={`/people/${x.user_id}?tab=timesheet`} onClick={(e) => e.stopPropagation()} className="inline-block max-w-full truncate align-top text-[13.5px] font-semibold hover:text-[var(--brand)] hover:underline">{x.user_name}</Link><DeactivatedTag id={x.user_id} />
                        {x.team_name && <span className="block truncate text-[12.5px] text-[var(--muted)]">{x.team_name}</span>}
                      </span>
                    </span>
                  )
                  : <span className="w-[150px] shrink-0 text-[13px] font-semibold">{fmtDate(x.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>}
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--muted)]">
                  <span>{count} {count === 1 ? "entry" : "entries"}</span>
                  {canAct && x.entries.some((e) => e.review) && (
                    <span className="font-semibold">· {x.entries.filter((e) => e.review === "approved").length} approved{x.entries.some((e) => e.review === "rejected") ? `, ${x.entries.filter((e) => e.review === "rejected").length} rejected` : ""}</span>
                  )}
                  {[...byKind].map(([k, m]) => <span key={k} className={cx("rounded-md px-1.5 py-0.5 font-semibold", KIND_CHIP[k] ?? KIND_CHIP.billable)}>{kindLabel(k)} {hrs(m)}</span>)}
                  {x.wfh && <Pill status="wfh">WFH</Pill>}
                </span>
                {showPerson && <span className="whitespace-nowrap text-[13px] font-semibold">{fmtDate(x.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>}
                <span className="inline-flex items-center gap-2 whitespace-nowrap text-[13px] text-[var(--muted)]"><span className={cx("size-2 rounded-full", STATUS_DOT[x.status ?? "draft"] ?? STATUS_DOT.draft)} />{dayStatus(x)}</span>
                <span className="whitespace-nowrap text-[14px] font-bold tabnum">{hrs(x.minutes)}</span>
                {(canAct || extra || (onDecide && x.status === "approved")) && (
                  <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
                    {extra?.(x)}
                    {onDecide && x.status === "approved" && (
                      <Button size="sm" variant="secondary" disabled={busy} title="Send the approved day back to be fixed" onClick={() => run([x.id], "reject", true)}><Undo2 className="size-4" />Send back</Button>
                    )}
                    {canAct && <>
                      <Button size="sm" variant="secondary" disabled={busy} title="Send the day back to fix" onClick={() => run([x.id], "reject")}><Undo2 className="size-4" />Send back</Button>
                      <Button size="sm" disabled={busy} title="Approve the day" onClick={() => run([x.id], "approve")}><Check className="size-4" />Approve</Button>
                    </>}
                  </span>
                )}
              </header>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.ul initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} transition={{ duration: 0.18 }} className="divide-y divide-[var(--line)] overflow-hidden">
                    {x.entries.map((r) => {
                      const [ist, ilabel] = INVOICE_PILL[r.invoice_state ?? "not_invoiced"] ?? INVOICE_PILL.not_invoiced;
                      return (
                        <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1.05fr)_minmax(0,1.6fr)_auto]">
                          {/* Project + kind */}
                          <div className="min-w-0">
                            <Link to={`/projects/${r.project_id}`} className="block truncate text-[13.5px] font-semibold hover:underline">{r.project_name}</Link>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px]">
                              <span className={cx("rounded-md px-1.5 py-0.5 font-semibold", KIND_CHIP[r.category ?? "billable"] ?? KIND_CHIP.billable)}>{kindLabel(r.category)}</span>
                              {r.activity && norm(r.activity) !== norm(kindLabel(r.category)) && <span className="text-[var(--muted)]">{r.activity}</span>}
                              {r.offline && <Pill status="amber">{r.offline_reason ? `Offline: ${r.offline_reason}` : "Offline"}</Pill>}
                            </div>
                          </div>
                          {/* Hours + actions + invoice state. On phones this sits top-right of the first row; on wide screens it's the last column. */}
                          <div className="col-start-2 row-start-1 flex flex-col items-end gap-1.5 sm:col-start-3 sm:row-auto">
                            <span className="inline-flex items-center gap-2.5">
                              <b className="whitespace-nowrap text-[13.5px] tabnum">{hrs(r.minutes)}</b>
                              {canAct && <EntryReviewButtons e={r} busy={er.busy} onReview={er.review} />}
                              {/* Fix hours/notes: for undecided entries while reviewing, or on an already-approved sheet. A decided entry's own pencil (change decision) already shows, so don't add a second one. */}
                              {onDecide && (x.status === "approved" || (x.status === "submitted" && !r.review)) && (
                                <button type="button" title="Change hours or notes" aria-label="Edit entry" className="rounded-md p-1 text-[var(--muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]" onClick={() => setEditing({ e: r, approved: x.status === "approved" })}><Pencil className="size-3.5" /></button>
                              )}
                            </span>
                            {r.invoice_state !== undefined && <Pill status={ist}>{ilabel}</Pill>}
                          </div>
                          {/* Notes — full width under the project on phones, middle column on wide screens. */}
                          <div className="col-span-2 min-w-0 break-words text-[13px] sm:col-span-1 sm:col-start-2 sm:row-start-1">
                            {r.description?.trim() ? <ClampText text={r.description} /> : <p className="italic text-[var(--muted)]">No notes</p>}
                            {r.task && <p className="mt-0.5 truncate text-[12.5px] text-[var(--muted)]">Task: {r.task}</p>}
                            {x.status !== "approved" && <div className="mt-1"><ReviewBadge e={r} /></div>}
                          </div>
                        </li>
                      );
                    })}
                  </motion.ul>
                )}
              </AnimatePresence>
            </section>
          );
        })}
      </div>
      {footer}
      {editing && <EditEntry entry={editing.e} approved={editing.approved} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** The approver changes the hours or notes of an entry on a waiting or approved sheet. */
function EditEntry({ entry, approved, onClose }: { entry: SheetEntry; approved: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [minutes, setMinutes] = useState<number | null>(entry.minutes);
  const [notes, setNotes] = useState(plainText(entry.description ?? ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    if (!minutes || minutes < 1) { setErr("Enter the hours, e.g. 2:30"); return; }
    setBusy(true); setErr("");
    try {
      await api(`/approvals/entries/${entry.id}`, { method: "PATCH", body: { minutes, ...(notes !== plainText(entry.description ?? "") ? { description: notes } : {}) } });
      ["rep-master", "approvals", "approvals-count", "dashboard", "rep-util"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast("Entry changed");
      onClose();
    } catch (e: any) { setErr(e?.message ?? "Couldn't save"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Edit entry: ${entry.project_name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={save}>Save</Button></>}>
      {approved && <p className="mb-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-[12.5px] text-[var(--muted)]">This sheet is approved. The change counts straight away, and the employee is told.</p>}
      <Field label="Hours"><HoursInput value={minutes} onChange={setMinutes} autoFocus /></Field>
      <Field label="Notes" className="mt-3"><Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      {err && <p className="mt-3 text-[13px] text-[#b4441f]">{err}</p>}
    </Modal>
  );
}
