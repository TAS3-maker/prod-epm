/** Every lead status, in pipeline order, with the label people see. */
export const LEAD_STATUS_LABEL: Record<string, string> = {
  pending_approval: "Pending approval",
  new: "New",
  contacted: "Contacted",
  follow_up: "Follow-up",
  qualified: "Qualified",
  proposal_sent: "Proposal sent",
  negotiation: "Negotiation",
  converted: "Converted",
  onboarded: "Onboarded",
  lost: "Lost",
  rejected: "Rejected",
};
/** Stages someone can set by hand on an approved, open lead. Calls also move a lead to Contacted, Follow-up and Converted. */
export const LEAD_MANUAL_STAGES = ["new", "contacted", "follow_up", "qualified", "proposal_sent", "negotiation"] as const;
/** Stages a call can move a lead out of. Later stages (Qualified onwards) keep their stage when a call is logged. */
export const LEAD_EARLY_STAGES = ["new", "contacted", "follow_up"];
/** The lead is waiting for, or failed, approval: nobody works on it. */
export const LEAD_UNREVIEWED = ["pending_approval", "rejected"];
/** Won, lost, onboarded or rejected: no more calls or stage changes. */
export const LEAD_CLOSED = ["converted", "onboarded", "lost", "rejected"];

export const CONTRACT_STATUS_LABEL: Record<string, string> = { not_needed: "Not needed", to_send: "To be sent", sent: "Sent, awaiting signature", signed: "Signed" };

/**
 * A project's onboarding checklist. "Contracts" and "Team" are worked out from the project itself (NDA/MSA status and
 * the people on it); the others are ticked by hand. The first three must be done before the work really starts.
 */
export const ONBOARDING_ITEMS: { key: string; label: string; must?: boolean; auto?: boolean }[] = [
  { key: "contracts", label: "Contracts signed (NDA, MSA)", must: true, auto: true },
  { key: "payment", label: "Advance or first payment received", must: true },
  { key: "team", label: "Team assigned", must: true, auto: true },
  { key: "kickoff", label: "Kickoff meeting held" },
  { key: "intake", label: "Intake form completed" },
  { key: "access", label: "Access shared" },
];
export const ONBOARDING_KEYS = ONBOARDING_ITEMS.filter((i) => !i.auto).map((i) => i.key);

/** Which checklist items are done for a project, including the ones worked out automatically. */
export function onboardingState(p: { nda_status?: string; msa_status?: string; onboarding?: Record<string, boolean> | null }, hasTeam: boolean) {
  const ok = (s?: string) => !s || s === "signed" || s === "not_needed";
  const done: Record<string, boolean> = { ...(p.onboarding ?? {}), contracts: ok(p.nda_status) && ok(p.msa_status), team: hasTeam };
  const items = ONBOARDING_ITEMS.map((i) => ({ ...i, done: !!done[i.key] }));
  return { items, done: items.filter((i) => i.done).length, total: items.length, mustLeft: items.filter((i) => i.must && !i.done).length };
}

/** Free email providers: a shared domain on these says nothing about the company. */
export const FREE_EMAIL_DOMAINS = ["gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com", "live.com", "msn.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "zoho.com", "gmx.com", "mail.com", "yandex.com", "rediffmail.com"];
