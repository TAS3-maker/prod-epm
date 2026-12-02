/**
 * Everything eszy notifies people about, grouped for the Notifications settings page. Each event can go in the app
 * (the bell) and by email; the company picks which. `email` is the default before anyone changes it.
 * A notification's kind matches an event exactly, or by its start ("leave.approved" → "leave.decided").
 */
export interface NotificationEvent { key: string; label: string; who: string; group: string; email: boolean; kinds: string[] }

export const NOTIFICATION_EVENTS: NotificationEvent[] = [
  // Timesheets
  { key: "sheet.submitted", group: "Timesheets", label: "A sheet is submitted for approval", who: "The person's Team Lead", email: false, kinds: ["sheet.submitted"] },
  { key: "sheet.decided", group: "Timesheets", label: "A sheet is approved or sent back", who: "The person", email: false, kinds: ["sheet.approved", "sheet.rejected", "sheet.reopened"] },
  { key: "sheet.missing", group: "Timesheets", label: "Yesterday's sheet wasn't submitted", who: "The person", email: true, kinds: ["sheet.missing"] },
  { key: "sheet.pending", group: "Timesheets", label: "Sheets are waiting for approval", who: "Team Leads", email: true, kinds: ["sheet.pending"] },
  { key: "sheet_request", group: "Timesheets", label: "A request to fill an old sheet, and its answer", who: "The approver, then the person", email: false, kinds: ["sheet_request"] },
  // Leave and WFH
  { key: "leave.requested", group: "Leave and WFH", label: "Leave or WFH is requested", who: "The person's Team Lead", email: true, kinds: ["leave.requested", "wfh.requested"] },
  { key: "leave.decided", group: "Leave and WFH", label: "Leave or WFH is approved or rejected", who: "The person", email: true, kinds: ["leave.approved", "leave.rejected", "leave.cancelled", "wfh.approved", "wfh.rejected"] },
  // Projects and tasks
  { key: "task.assigned", group: "Projects and tasks", label: "A task is assigned to someone", who: "The assignee", email: false, kinds: ["task.assigned"] },
  { key: "project.member", group: "Projects and tasks", label: "Someone is added to a project", who: "The person added", email: true, kinds: ["project.member"] },
  { key: "project.handover", group: "Projects and tasks", label: "Work is handed over", who: "The new owner and the team", email: true, kinds: ["project.handover", "handover"] },
  { key: "project.hours", group: "Projects and tasks", label: "A project is running out of hours", who: "The PM", email: true, kinds: ["project.hours"] },
  { key: "standup.blocker", group: "Projects and tasks", label: "Someone is blocked in their standup", who: "Their Team Lead", email: false, kinds: ["standup.blocker"] },
  // Comments
  { key: "comment.mention", group: "Comments", label: "Someone is @mentioned", who: "The person mentioned", email: true, kinds: ["comment.mention", "mention"] },
  { key: "comment.reply", group: "Comments", label: "Someone replies in a thread", who: "The others in the thread", email: false, kinds: ["comment.reply"] },
  // Sales
  { key: "lead.pending", group: "Sales", label: "A new lead needs approval", who: "Sales TLs", email: true, kinds: ["lead.pending"] },
  { key: "lead.decided", group: "Sales", label: "A lead is approved or rejected", who: "The person who brought it", email: false, kinds: ["lead.approved", "lead.rejected"] },
  { key: "lead.assigned", group: "Sales", label: "A lead is assigned to a caller", who: "The caller", email: true, kinds: ["lead.assigned"] },
  { key: "lead.enquiry", group: "Sales", label: "A known contact enquires again", who: "The bringer and caller", email: true, kinds: ["lead.enquiry"] },
  { key: "lead.converted", group: "Sales", label: "A lead is won", who: "Sales and billing", email: true, kinds: ["lead.converted", "lead.project_needed"] },
  // Billing
  { key: "invoice.created", group: "Billing", label: "An invoice is created", who: "Billing Managers and the PM", email: false, kinds: ["invoice.created", "invoice"] },
  { key: "invoice.due_soon", group: "Billing", label: "An invoice is due soon", who: "Billing Managers", email: true, kinds: ["invoice.due_soon"] },
  { key: "invoice.overdue", group: "Billing", label: "An invoice is overdue", who: "Billing Managers and the PM", email: true, kinds: ["invoice.overdue"] },
  { key: "payment", group: "Billing", label: "A payment is recorded", who: "Billing Managers and the PM", email: false, kinds: ["payment"] },
  // People
  { key: "asset", group: "People", label: "Accessory requests and hand-outs", who: "HR, then the person", email: false, kinds: ["asset.request", "asset.assigned"] },
];

/** The event a notification belongs to, by its kind; null for kinds that aren't in the list (always in-app only). */
export function notificationEvent(kind: string): NotificationEvent | null {
  return NOTIFICATION_EVENTS.find((e) => e.kinds.includes(kind))
    ?? NOTIFICATION_EVENTS.find((e) => e.kinds.some((k) => kind.startsWith(`${k}.`)))
    ?? null;
}
