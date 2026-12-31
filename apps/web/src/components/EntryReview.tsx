import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, X } from "lucide-react";
import { post } from "../lib/api";
import { cx, useConfirm, useToast } from "./ui";

/** An entry's own decision: approved (with who), or rejected with the reason (and who). Shown to approvers and to the employee. */
export function ReviewBadge({ e }: { e: { review?: string | null; review_note?: string | null; reviewed_by_name?: string | null } }) {
  if (e.review === "approved") {
    return <span className="inline-flex items-center gap-1 rounded-md bg-[#e7f6ee] px-1.5 py-0.5 text-[12px] font-semibold text-[#17663f] dark:bg-[#17663f]/25 dark:text-[#7ee2b0]">
      <Check className="size-3.5" />Approved{e.reviewed_by_name ? <span className="font-normal opacity-80"> · by {e.reviewed_by_name}</span> : null}</span>;
  }
  if (e.review === "rejected") {
    return <span className="inline-flex max-w-full items-start gap-1 rounded-md bg-[#fdecea] px-1.5 py-0.5 text-[12px] font-semibold text-[#b42318] dark:bg-[#b42318]/25 dark:text-[#ffb4ab]">
      <X className="mt-px size-3.5 shrink-0" /><span className="min-w-0">Rejected{e.review_note ? `: ${e.review_note}` : ""}{e.reviewed_by_name ? <span className="font-normal opacity-80"> · by {e.reviewed_by_name}</span> : null}</span></span>;
  }
  return null;
}

const approveBtn = (onClick: () => void, busy: boolean | undefined, active: boolean) => (
  <button type="button" disabled={busy} onClick={onClick} title="Approve this entry" aria-label="Approve this entry"
    className={cx("grid size-8 place-items-center rounded-lg border transition disabled:cursor-default",
      active ? "border-[#22a06b] bg-[#22a06b] text-white" : "border-[var(--line)] text-[#17663f] hover:border-[#22a06b] hover:bg-[#e7f6ee] dark:text-[#7ee2b0] dark:hover:bg-[#17663f]/25")}><Check className="size-4" /></button>
);
const rejectBtn = (onClick: () => void, busy: boolean | undefined, active: boolean) => (
  <button type="button" disabled={busy} onClick={onClick} title="Reject this entry" aria-label="Reject this entry"
    className={cx("grid size-8 place-items-center rounded-lg border transition",
      active ? "border-[#d4483b] bg-[#d4483b] text-white" : "border-[var(--line)] text-[#b42318] hover:border-[#d4483b] hover:bg-[#fdecea] dark:text-[#ffb4ab] dark:hover:bg-[#b42318]/25")}><X className="size-4" /></button>
);

/**
 * One entry's review control:
 *  - pending (no decision): approve ✓ and reject ✗
 *  - decided (and not re-editing): just a pencil to change it — the Approved/Rejected badge sits beside the entry
 *  - re-editing: the opposite action (reject for an approved entry, approve for a rejected one) plus Cancel
 */
export function EntryReviewButtons({ e, onReview, busy }: { e: { id: string; review?: string | null }; onReview: (ids: string[], a: "approve" | "reject") => Promise<void> | void; busy?: boolean }) {
  const [editing, setEditing] = useState(false);
  const act = async (a: "approve" | "reject") => { await onReview([e.id], a); setEditing(false); };
  if (!e.review) return <span className="inline-flex gap-1">{approveBtn(() => act("approve"), busy, false)}{rejectBtn(() => act("reject"), busy, false)}</span>;
  if (!editing) {
    return (
      <button type="button" disabled={busy} onClick={() => setEditing(true)} title="Change this decision" aria-label="Change this decision"
        className="grid size-8 place-items-center rounded-lg border border-[var(--line)] text-[var(--muted)] transition hover:border-[var(--brand-2)] hover:text-[var(--text)]"><Pencil className="size-4" /></button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      {e.review === "approved" ? rejectBtn(() => act("reject"), busy, false) : approveBtn(() => act("approve"), busy, false)}
      <button type="button" onClick={() => setEditing(false)} title="Keep the current decision" aria-label="Close without changing"
        className="h-8 rounded-lg border border-[var(--line)] px-2.5 text-[12.5px] font-semibold text-[var(--muted)] transition hover:text-[var(--text)]">Cancel</button>
    </span>
  );
}

/**
 * Approve or reject entries. Rejecting asks why (the employee sees it). When every entry of a day has a decision the
 * day settles: all approved -> approved; any rejected -> sent back.
 */
export function useEntryReview() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const review = async (ids: string[], action: "approve" | "reject") => {
    let note = "";
    if (action === "reject") {
      const r = await confirm({ title: ids.length === 1 ? "Reject this entry?" : `Reject ${ids.length} entries?`, danger: true, confirm: "Reject",
        body: "The employee sees the reason next to the entry. Once every entry of the day has a decision, the day goes back to them to fix.",
        reason: "Why?" });
      if (r === false) return;
      note = r;
    }
    setBusy(true);
    try {
      const r: any = await post("/approvals/entries/review", { ids, action, note });
      const settled = (r.days ?? []).filter((d: any) => d.result !== "pending");
      toast(settled.some((d: any) => d.result === "rejected") ? "Day sent back with the rejected entries"
        : settled.length ? "Every entry approved: day approved" : action === "approve" ? "Entry approved" : "Entry rejected");
      ["approvals", "approvals-count", "rep-master", "dashboard", "person-report"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    } catch (e: any) {
      toast(e?.message ?? "Couldn't save that", "err");
    } finally { setBusy(false); }
  };
  return { review, busy };
}
