import { getSettings } from "../lib/settings.ts";
import { Router } from "express";
import { z } from "zod";
import {
  FREE_EMAIL_DOMAINS, LEAD_CLOSED, gstState, LEAD_EARLY_STAGES, LEAD_MANUAL_STAGES, clientInputSchema, leadCallSchema, leadCreateSchema,
  leadEnquirySchema, leadInputSchema, leadLostSchema,
} from "../../../../packages/shared/src/index.ts";
import { can, h, userId } from "../lib/context.ts";
import { requirePerm } from "../lib/auth.ts";
import { requireFeature } from "../lib/tenant.ts";
import { badRequest, check, forbidden, notFound } from "../lib/errors.ts";
import { validateCall, validateClient, validateLead } from "../../../../packages/shared/src/index.ts";
import { audit, notify, usersWithPermission, usersWithRole } from "../lib/audit.ts";
import { keepNewAccount, newAccountId } from "../lib/accounts.ts";
import { PROJECT_RATES_SQL } from "../services/rates.ts";
import { accountManagerPerProject, billingPeople, checkBillingPerson, clientManager, managerFromLead, setClientManager, tellManager } from "../services/clientManager.ts";
import { masked, seesContact, withoutContact } from "../lib/contacts.ts";
import { saveMentions } from "../services/mentions.ts";
import { asInvited, commentRows, saveComment, withItemReactions } from "../services/comments.ts";

export const salesRouter = Router();
const uuid = z.string().uuid();

// ---------- leads ----------
// A lead keeps the person who brought it (locked) and the person who converted it (the deal winner, picked when it is won).
// A new lead starts in New and can be worked on straight away. (Rejected is only on old leads, from when new leads were approved.)
// The bringer assigns a caller; the Sales TL can step in. A caller only sees leads assigned to them.
const leadScope = (req: any) => (can(req, "leads.view_all") ? "TRUE" : "(l.bringer_id = $U OR l.caller_id = $U)");
/** Company names and phone numbers compared without spaces, dots or capitals. */
const NORM = (col: string) => `lower(regexp_replace(${col}, '[^a-zA-Z0-9]', '', 'g'))`;
const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
const digits = (v: string) => v.replace(/\D/g, "");
const emailDomain = (email: string) => {
  const d = (email.split("@")[1] ?? "").toLowerCase().trim();
  return d && !FREE_EMAIL_DOMAINS.includes(d) ? d : "";
};
const LEAD_COLS = `l.*, b.name AS bringer_name, c.name AS caller_name, v.name AS converter_name, am.name AS account_manager_name, rv.name AS reviewer_name,
  coalesce(src.name, nullif(l.source, '')) AS source_name, ind.name AS industry_name, lr.name AS lost_reason_name,
  coalesce((SELECT array_agg(sv.name ORDER BY sv.name) FROM services sv WHERE sv.id = ANY(l.service_ids)), '{}') AS service_names`;
const LEAD_JOINS = `FROM leads l JOIN users b ON b.id = l.bringer_id LEFT JOIN users c ON c.id = l.caller_id LEFT JOIN users v ON v.id = l.converter_id LEFT JOIN users am ON am.id = l.account_manager_id
  LEFT JOIN users rv ON rv.id = l.reviewed_by LEFT JOIN project_sources src ON src.id = l.source_id
  LEFT JOIN industries ind ON ind.id = l.industry_id LEFT JOIN lost_reasons lr ON lr.id = l.lost_reason_id`;

salesRouter.get("/leads", requireFeature("sales_crm"), h(async (req, db) => {
  const q = z.object({ status: z.string().optional(), mine: z.string().optional(), search: z.string().optional() }).parse(req.query);
  const uid = userId(req);
  const scope = leadScope(req).replaceAll("$U", "$1");
  const rows = (await db.query(
    `SELECT ${LEAD_COLS},
       (SELECT name FROM clients cl WHERE cl.id = l.client_id) AS client_name, (SELECT name FROM projects pr WHERE pr.id = l.project_id) AS project_name,
       (SELECT count(*)::int FROM lead_calls lc WHERE lc.lead_id = l.id) AS call_count,
       (SELECT max(called_at) FROM lead_calls lc WHERE lc.lead_id = l.id) AS last_call_at
     ${LEAD_JOINS}
     WHERE ${scope} AND ($2::text IS NULL OR l.status = $2) AND ($3::text IS NULL OR l.bringer_id = $1 OR l.caller_id = $1)
       AND ($4::text IS NULL OR l.title ILIKE '%'||$4||'%' OR l.company ILIKE '%'||$4||'%' OR l.contact_name ILIKE '%'||$4||'%' OR (($5 OR $1 IN (l.bringer_id, l.caller_id)) AND l.email ILIKE '%'||$4||'%'))
     ORDER BY l.updated_at DESC LIMIT 500`,
    [uid, q.status || null, q.mine || null, q.search || null, can(req, "leads.contacts")],
  )).rows;
  return rows.map((l) => (seesContact(req, l) ? l : withoutContact(l)));
}));

/**
 * Leads and clients that look like the same person or company: same email, phone, company name or (for company
 * emails) the same domain. Shown before a new lead is saved, so the enquiry is added to what exists instead.
 */
async function findDuplicates(db: any, b: { email?: string; phone?: string; company?: string; contactName?: string }, excludeId?: string) {
  const email = (b.email ?? "").trim().toLowerCase(), ph = digits(b.phone ?? ""), co = norm(b.company ?? ""), dom = emailDomain(email);
  if (!email && ph.length < 7 && !co) return { leads: [], clients: [] };
  const why = (col: { email: string; phone: string; company: string }) => `CASE
      WHEN $1 <> '' AND lower(${col.email}) = $1 THEN 'same email'
      WHEN length($2) >= 7 AND right(regexp_replace(${col.phone}, '\\D', '', 'g'), 9) = right($2, 9) THEN 'same phone'
      WHEN $3 <> '' AND ${NORM(col.company)} = $3 THEN 'same company'
      WHEN $4 <> '' AND lower(split_part(${col.email}, '@', 2)) = $4 THEN 'same email domain' END`;
  const leads = (await db.query(
    `SELECT * FROM (SELECT l.id, l.title, l.company, l.contact_name, l.status, b.name AS bringer_name, ${why({ email: "l.email", phone: "l.phone", company: "l.company" })} AS why
       FROM leads l JOIN users b ON b.id = l.bringer_id WHERE l.id IS DISTINCT FROM $5::uuid) x WHERE why IS NOT NULL ORDER BY why = 'same email domain', title LIMIT 5`,
    [email, ph, co, dom, excludeId ?? null])).rows;
  const clients = (await db.query(
    `SELECT * FROM (SELECT c.id, c.name, c.company, ${why({ email: "c.email", phone: "c.phone", company: "c.company" }).replace(`WHEN $3 <> '' AND ${NORM("c.company")} = $3 THEN 'same company'`, `WHEN $3 <> '' AND (${NORM("c.company")} = $3 OR ${NORM("c.name")} = $3) THEN 'same company'`)} AS why
       FROM clients c WHERE NOT c.is_system) x WHERE why IS NOT NULL ORDER BY why = 'same email domain', name LIMIT 5`,
    [email, ph, co, dom])).rows;
  return { leads, clients };
}

salesRouter.get("/leads/duplicates", requireFeature("sales_crm"), requirePerm("leads.create"), h(async (req, db) => {
  const q = z.object({ email: z.string().optional(), phone: z.string().optional(), company: z.string().optional(), exclude: uuid.optional() }).parse(req.query);
  return findDuplicates(db, q, q.exclude);
}));

async function loadLead(req: any, db: any, id: string) {
  const l = (await db.query("SELECT * FROM leads WHERE id = $1", [id])).rows[0];
  if (!l) throw notFound("Lead not found");
  const uid = userId(req);
  if (!can(req, "leads.view_all") && l.bringer_id !== uid && l.caller_id !== uid) throw notFound("Lead not found");
  return l;
}
const notRejected = (l: any) => {
  if (l.status === "rejected") throw badRequest("This lead was rejected and can't be worked on");
};

/** A client that is probably the same company as the lead: same name, or the same company email domain. */
async function suggestClient(db: any, l: any) {
  const co = norm(l.company || ""), dom = emailDomain(l.email || "");
  if (!co && !dom) return null;
  return (await db.query(
    `SELECT c.id, c.name, c.company, CASE WHEN $1 <> '' AND (${NORM("c.company")} = $1 OR ${NORM("c.name")} = $1) THEN 'company name' ELSE 'email domain' END AS why
     FROM clients c
     WHERE NOT c.is_system AND (($1 <> '' AND (${NORM("c.company")} = $1 OR ${NORM("c.name")} = $1))
        OR ($2 <> '' AND (lower(split_part(c.email, '@', 2)) = $2 OR EXISTS (SELECT 1 FROM leads x WHERE x.client_id = c.id AND lower(split_part(x.email, '@', 2)) = $2))))
     ORDER BY 4, c.name LIMIT 1`, [co, dom])).rows[0] ?? null;
}

salesRouter.get("/leads/:id", requireFeature("sales_crm"), h(async (req, db) => {
  const base = await loadLead(req, db, uuid.parse(req.params.id));
  const l = (await db.query(`SELECT ${LEAD_COLS} ${LEAD_JOINS} WHERE l.id = $1`, [base.id])).rows[0];
  const calls = (await db.query("SELECT lc.*, u.name AS caller_name FROM lead_calls lc JOIN users u ON u.id = lc.caller_id WHERE lc.lead_id = $1 ORDER BY lc.called_at DESC", [l.id])).rows;
  const people = (await db.query("SELECT id, name FROM users WHERE id = ANY($1)", [[l.bringer_id, l.caller_id, l.converter_id].filter(Boolean)])).rows;
  const client = l.client_id ? (await db.query("SELECT id, name, company FROM clients WHERE id = $1", [l.client_id])).rows[0] ?? null : null;
  const projects = (await db.query(
    `SELECT p.id, p.name, p.status, p.nda_status, p.msa_status, p.onboarding,
       EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.role IN ('tl','member')) AS has_team
     FROM projects p WHERE p.lead_id = $1 OR p.id = $2 OR ($3::uuid IS NOT NULL AND p.client_id = $3) ORDER BY p.created_at DESC LIMIT 20`,
    // An existing client's older projects didn't come from this lead.
    [l.id, l.project_id, l.existing_client ? null : l.client_id])).rows;
  const suggestedClient = !l.client_id && ["converted", "onboarded"].includes(l.status) ? await suggestClient(db, l) : null;
  // Who bills this client now: the won form starts with them.
  const client_manager_id = l.client_id ? (await clientManager(db, l.client_id))?.id ?? null : null;
  return { ...(seesContact(req, l) ? { ...l, calls } : { ...withoutContact(l), calls: masked(calls) }), people, client, projects, suggestedClient, client_manager_id };
}));

/** Resolves the lead's source: a picked list item (its name is kept as text too) or old free text matched to the list. */
async function resolveSource(db: any, sourceId: string | null | undefined, source: string | undefined) {
  if (sourceId) {
    const s = (await db.query("SELECT id, name FROM project_sources WHERE id = $1", [sourceId])).rows[0];
    if (!s) throw badRequest("That source isn't in the list");
    return { sourceId: s.id as string, source: s.name as string };
  }
  const text = (source ?? "").trim();
  const match = text ? (await db.query("SELECT id, name FROM project_sources WHERE lower(name) = lower($1)", [text])).rows[0] : null;
  return { sourceId: (match?.id ?? null) as string | null, source: match?.name ?? text };
}
/** The existing client picked for a lead: one this person can see. */
async function pickedClient(req: any, db: any, id: string) {
  const c = can(req, "clients.view") || can(req, "projects.view_all") || can(req, "clients.manage")
    ? (await db.query("SELECT id, name FROM clients WHERE id = $1 AND NOT is_system", [id])).rows[0] : null;
  if (!c) throw badRequest("Pick a client from the list");
  return c;
}
async function leadTitle(db: any, b: { title?: string; company?: string; contactName?: string; serviceIds?: string[] }) {
  if (b.title?.trim()) return b.title.trim();
  const svc = b.serviceIds?.length ? (await db.query("SELECT name FROM services WHERE id = ANY($1) ORDER BY name LIMIT 1", [b.serviceIds])).rows[0]?.name : null;
  const who = b.company?.trim() || b.contactName?.trim() || "New lead";
  return svc ? `${who} · ${svc}` : who;
}

salesRouter.post("/leads", requireFeature("sales_crm"), requirePerm("leads.create"), h(async (req, db) => {
  const b = leadCreateSchema.parse(req.body);
  check(validateLead(b, { isNew: true }));
  const uid = userId(req);
  if (b.clientId) await pickedClient(req, db, b.clientId);
  const src = await resolveSource(db, b.sourceId, b.source);
  const title = await leadTitle(db, b);
  const l = (await db.query(
    `INSERT INTO leads (tenant_id, title, contact_name, email, phone, company, country, source, notes, estimated_value_minor, bringer_id, caller_id, next_follow_up_at,
       status, direction, source_id, source_detail, external_ref, website, industry_id, service_ids, budget_currency, priority, consent, client_id, existing_client, consent_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'new',$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24, $24::uuid IS NOT NULL, CASE WHEN $23 THEN now() END) RETURNING *`,
    [req.tenant!.id, title, b.contactName, b.email, b.phone, b.company, (b.country.length === 2 ? b.country.toUpperCase() : b.country), src.source, b.notes, b.estimatedValueMinor ?? null, uid, b.callerId ?? null, b.nextFollowUpAt ?? null,
      b.direction, src.sourceId, b.sourceDetail, b.externalRef, b.website, b.industryId ?? null, b.serviceIds, b.budgetCurrency.toUpperCase(), b.priority, b.consent, b.clientId ?? null],
  )).rows[0];
  if (l.caller_id && l.caller_id !== uid) await notify(db, [l.caller_id], { kind: "lead.assigned", title: `New lead to call: ${title}`, link: `/leads/${l.id}`, email: true });
  const tls = (await usersWithRole(db, ["sales_tl"])).filter((x) => x !== uid && x !== l.caller_id);
  await notify(db, tls, { kind: "lead.created", title: `New lead: ${title}`, body: `Added by ${req.user!.name ?? "a salesperson"}.`, link: `/leads/${l.id}` });
  await saveMentions(req, db, { lead_id: l.id }, "notes", b.notes);
  await audit(db, req, "lead.create", "lead", l.id, { title });
  return l;
}));

/** A duplicate enquiry goes onto the lead it matches: a dated note on the lead, and the bringer and caller are told. */
salesRouter.post("/leads/:id/enquiry", requireFeature("sales_crm"), requirePerm("leads.create"), h(async (req, db) => {
  const l = (await db.query("SELECT * FROM leads WHERE id = $1", [uuid.parse(req.params.id)])).rows[0];
  if (!l) throw notFound("Lead not found");
  const b = leadEnquirySchema.parse(req.body);
  const who = [b.contactName, b.company, b.email, b.phone].filter(Boolean).join(" · ");
  const note = `**New enquiry** (${new Date().toISOString().slice(0, 10)}, added by ${req.user!.name ?? "a colleague"}): ${who || "same contact"}${b.notes ? `\n\n${b.notes}` : ""}`;
  await db.query("UPDATE leads SET notes = CASE WHEN notes = '' THEN $2 ELSE notes || E'\\n\\n' || $2 END, updated_at = now() WHERE id = $1", [l.id, note]);
  await notify(db, [l.bringer_id, l.caller_id].filter((x) => x && x !== userId(req)), { kind: "lead.enquiry", title: `New enquiry on ${l.title}`, body: who, link: `/leads/${l.id}` });
  await saveMentions(req, db, { lead_id: l.id }, "notes", b.notes);
  await audit(db, req, "lead.enquiry", "lead", l.id, { who });
  return { ok: true, id: l.id, title: l.title };
}));

salesRouter.put("/leads/:id", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  const uid = userId(req);
  if (l.bringer_id !== uid && !can(req, "leads.manage")) throw forbidden("Only the person who brought this lead or the Sales TL can edit it");
  if (l.status === "rejected") throw badRequest("A rejected lead can't be changed");
  const raw = { ...(req.body ?? {}) };
  // Someone who doesn't see the phone and email can't change them, nor save the notes with the hidden parts in them.
  if (!seesContact(req, l)) { delete raw.email; delete raw.phone; if (typeof raw.notes === "string" && raw.notes.includes("[hidden]")) delete raw.notes; }
  if (raw.status === "lost") throw badRequest("Use Mark as lost and pick a reason");
  const b = leadInputSchema.partial().extend({ status: z.enum(LEAD_MANUAL_STAGES).optional() }).parse(raw);
  // The lead as it would be after this change, checked only on the fields being changed.
  check(validateLead({
    contactName: b.contactName ?? l.contact_name, company: b.company ?? l.company, email: b.email ?? l.email, phone: b.phone ?? l.phone, website: b.website ?? l.website,
    title: b.title ?? l.title, clientId: b.clientId !== undefined ? b.clientId : l.client_id, estimatedValueMinor: b.estimatedValueMinor !== undefined ? b.estimatedValueMinor : l.estimated_value_minor,
    budgetCurrency: (b.budgetCurrency ?? l.budget_currency) || (await getSettings(db)).locale.currency,
  }, { isNew: false }), Object.keys(raw).concat(raw.email !== undefined || raw.phone !== undefined ? ["email"] : []));
  if (b.status && b.status !== l.status) {
    // A lost lead can be picked up again; a won one stays won.
    if (LEAD_CLOSED.includes(l.status) && l.status !== "lost") throw badRequest("This lead is closed. Its stage can't be changed.");
  }
  const sets: string[] = [], vals: unknown[] = [l.id];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  const cols: [keyof typeof b, string][] = [["contactName", "contact_name"], ["email", "email"], ["phone", "phone"], ["company", "company"], ["notes", "notes"],
    ["sourceDetail", "source_detail"], ["direction", "direction"], ["externalRef", "external_ref"], ["website", "website"], ["serviceIds", "service_ids"], ["priority", "priority"], ["status", "status"]];
  for (const [k, col] of cols) if (k in raw && b[k] !== undefined) set(col, b[k]);
  if ("clientId" in raw && (b.clientId ?? null) !== l.client_id) {
    if (["converted", "onboarded"].includes(l.status)) throw badRequest("This lead is already won. Its client can't be changed here.");
    if (b.clientId) await pickedClient(req, db, b.clientId);
    set("client_id", b.clientId ?? null); set("existing_client", !!b.clientId);
  }
  if ("title" in raw && b.title?.trim()) set("title", b.title.trim());
  if ("country" in raw && b.country !== undefined) set("country", b.country.length === 2 ? b.country.toUpperCase() : b.country);
  if ("budgetCurrency" in raw && b.budgetCurrency !== undefined) set("budget_currency", b.budgetCurrency.toUpperCase());
  if ("industryId" in raw) set("industry_id", b.industryId ?? null);
  if ("estimatedValueMinor" in raw) set("estimated_value_minor", b.estimatedValueMinor ?? null);
  if ("nextFollowUpAt" in raw) set("next_follow_up_at", b.nextFollowUpAt ?? null);
  if ("consent" in raw && b.consent !== undefined) { set("consent", b.consent); if (b.consent && !l.consent) sets.push("consent_at = now()"); if (!b.consent) sets.push("consent_at = NULL"); }
  if ("sourceId" in raw || "source" in raw) { const src = await resolveSource(db, b.sourceId, b.source ?? (b.sourceId === null ? "" : l.source)); set("source_id", src.sourceId); set("source", src.source); }
  if (b.status && l.status === "lost") sets.push("lost_at = NULL", "lost_note = ''", "lost_reason_id = NULL");
  if (sets.length) await db.query(`UPDATE leads SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`, vals);
  if ("notes" in raw) await saveMentions(req, db, { lead_id: l.id }, "notes", b.notes, l.notes);
  if (b.status && b.status !== l.status) await audit(db, req, "lead.stage", "lead", l.id, { from: l.status, to: b.status });
  return { ok: true };
}));

/** Who can be a lead's caller: people whose role works with leads (Salesperson, Sales TL, Admin…), not every employee. */
const CALLER = `u.status <> 'disabled' AND (u.is_owner OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id
  AND r.permissions && ARRAY['leads.create','leads.view_all','leads.assign','leads.manage']))`;
async function checkCaller(db: any, id: string) {
  if (!(await db.query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${CALLER}`, [id])).rowCount) throw badRequest("Pick a caller from the sales team");
}
salesRouter.get("/lead-callers", requireFeature("sales_crm"), h(async (_req, db) => (await db.query(
  `SELECT u.id, u.name, u.email, (SELECT string_agg(r.name, ', ' ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS roles
     FROM users u WHERE ${CALLER} ORDER BY u.name`)).rows));

/** The bringer assigns the caller. The Sales TL (leads.assign) can step in when needed. */
salesRouter.post("/leads/:id/assign", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  const { callerId } = z.object({ callerId: uuid.nullable() }).parse(req.body);
  if (l.bringer_id !== userId(req) && !can(req, "leads.assign")) throw forbidden("Only the person who brought this lead or the Sales TL can assign its caller");
  if (["converted", "onboarded"].includes(l.status)) throw badRequest("This lead is already converted");
  if (l.status === "rejected") throw badRequest("This lead was rejected");
  if (callerId && callerId !== l.caller_id) await checkCaller(db, callerId);
  await db.query("UPDATE leads SET caller_id = $2, updated_at = now() WHERE id = $1", [l.id, callerId]);
  if (callerId) await notify(db, [callerId], { kind: "lead.assigned", title: `Lead to call: ${l.title}`, link: `/leads/${l.id}`, email: true });
  await audit(db, req, "lead.assign", "lead", l.id, { callerId });
  return { ok: true };
}));

/**
 * Logs a call. A "converted" outcome wins the lead: it saves the deal winner (whoever logged it, unless someone else is
 * picked) and who does the client's billing. On a lead still in New, Contacted or
 * Follow-up the outcome sets the stage as before; from Qualified on, the lead keeps its stage unless it's won or lost.
 */
salesRouter.post("/leads/:id/calls", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  const b = leadCallSchema.parse(req.body);
  check(validateCall(b));
  const uid = userId(req);
  if (l.caller_id !== uid && l.bringer_id !== uid && !can(req, "leads.manage")) throw forbidden("Only the assigned caller or the bringer can log calls");
  notRejected(l);
  if (["converted", "onboarded"].includes(l.status)) throw badRequest("This lead is already converted");
  // Whoever logs a call picks who makes the next one; that person then sees the lead. A won or lost lead has no next call.
  const ends = b.outcome === "converted" || b.outcome === "not_interested";
  const next: string | null = ends || b.callerId === undefined ? l.caller_id : b.callerId;
  if (next && next !== l.caller_id) await checkCaller(db, next);
  const won = b.outcome === "converted";
  const winner = won && b.winnerId ? b.winnerId : uid;
  if (winner !== uid && !(await db.query("SELECT 1 FROM users WHERE id = $1 AND status <> 'disabled'", [winner])).rowCount) throw badRequest("Pick a deal winner who still works here");
  if (won && b.accountManagerId) await checkBillingPerson(db, b.accountManagerId);
  await db.query("INSERT INTO lead_calls (tenant_id, lead_id, caller_id, outcome, notes, next_follow_up_at, next_caller_id) VALUES ($1,$2,$3,$4,$5,$6,$7)", [
    req.tenant!.id, l.id, uid, b.outcome, b.notes, b.nextFollowUpAt ?? null, !ends && (b.nextFollowUpAt || next !== l.caller_id) ? next : null,
  ]);
  await saveMentions(req, db, { lead_id: l.id }, won ? "won note" : "call notes", b.notes);
  const early = LEAD_EARLY_STAGES.includes(l.status) || l.status === "lost";
  const status = b.outcome === "converted" ? "converted" : b.outcome === "not_interested" ? "lost"
    : !early ? l.status : b.outcome === "follow_up" ? "follow_up" : "contacted";
  await db.query(
    `UPDATE leads SET status = $2, next_follow_up_at = $3, caller_id = $6, updated_at = now(),
       converter_id = CASE WHEN $2 = 'converted' THEN $4::uuid ELSE converter_id END,
       converted_at = CASE WHEN $2 = 'converted' THEN now() ELSE converted_at END,
       lost_at = CASE WHEN $2 = 'lost' AND status <> 'lost' THEN now() WHEN $2 <> 'lost' THEN NULL ELSE lost_at END,
       lost_note = CASE WHEN $2 = 'lost' AND status <> 'lost' THEN $5 WHEN $2 <> 'lost' THEN '' ELSE lost_note END,
       lost_reason_id = CASE WHEN $2 = 'lost' THEN lost_reason_id ELSE NULL END WHERE id = $1`,
    [l.id, status, b.nextFollowUpAt ?? null, winner, b.notes, next],
  );
  if (!ends && next && next !== uid && (next !== l.caller_id || b.nextFollowUpAt)) {
    const tz = (await getSettings(db)).locale.timezone;
    const when = b.nextFollowUpAt ? new Date(b.nextFollowUpAt).toLocaleString("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }) : null;
    await notify(db, [next], { kind: "lead.assigned", title: `Lead to call: ${l.title}`, body: when ? `Follow up on ${when}.` : "", link: `/leads/${l.id}`, email: true });
  }
  if (won) {
    if (b.estimatedValueMinor !== undefined) await db.query("UPDATE leads SET estimated_value_minor = $2, budget_currency = coalesce($3, budget_currency) WHERE id = $1", [l.id, b.estimatedValueMinor, b.budgetCurrency ?? null]);
    if (b.accountManagerId) {
      await db.query("UPDATE leads SET account_manager_id = $2 WHERE id = $1", [l.id, b.accountManagerId]);
      // A new client gets its account manager when it's created from the lead — unless managers are per project, where the
      // chosen one is carried onto the project (prefilled from the lead) when it's set up.
      if (l.client_id && !(await accountManagerPerProject(db))) { await setClientManager(db, req, l.client_id, b.accountManagerId); await tellManager(db, req, b.accountManagerId, l.title, l.client_id); }
    }
    const tls = await usersWithRole(db, ["sales_tl"]);
    await notify(db, [l.bringer_id, ...tls].filter((x) => x !== uid), { kind: "lead.converted", title: `Lead converted: ${l.title}`, body: l.existing_client ? "From an existing client: ready to set up the project." : "Ready to onboard as a client and project.", link: `/leads/${l.id}` });
  }
  // Handed to someone else, the lead is no longer on this person's list (unless they brought it or see every lead).
  return { ok: true, status, stillYours: can(req, "leads.view_all") || l.bringer_id === uid || next === uid };
}));

/** Lost, with a reason from the company's list (for reports) and an optional note. */
salesRouter.post("/leads/:id/lost", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  if (l.bringer_id !== userId(req) && l.caller_id !== userId(req) && !can(req, "leads.manage")) throw forbidden("Only the bringer, the caller or the Sales TL can mark this lead lost");
  notRejected(l);
  if (["converted", "onboarded"].includes(l.status)) throw badRequest("This lead is already converted");
  const b = leadLostSchema.parse(req.body);
  const r = (await db.query("SELECT id, name FROM lost_reasons WHERE id = $1", [b.lostReasonId])).rows[0];
  if (!r) throw badRequest("Pick a reason from the list");
  await db.query("UPDATE leads SET status = 'lost', lost_reason_id = $2, lost_note = $3, lost_at = now(), updated_at = now() WHERE id = $1", [l.id, r.id, b.note]);
  await saveMentions(req, db, { lead_id: l.id }, "lost note", b.note);
  await audit(db, req, "lead.lost", "lead", l.id, { reason: r.name, note: b.note });
  return { ok: true };
}));

salesRouter.delete("/leads/:id", requireFeature("sales_crm"), requirePerm("leads.manage"), h(async (req, db) => {
  await db.query("DELETE FROM leads WHERE id = $1 AND status NOT IN ('onboarded')", [uuid.parse(req.params.id)]);
  return { ok: true };
}));

/**
 * What a new project from this lead starts with: a name, the source, services, notes and the people who sold it.
 * Open to anyone who sets up projects, even if they can't see the lead itself.
 */
salesRouter.get("/leads/:id/prefill", requireFeature("sales_crm"), requirePerm("projects.manage", "projects.billing"), h(async (req, db) => {
  const l = (await db.query(`SELECT ${LEAD_COLS} ${LEAD_JOINS} WHERE l.id = $1`, [uuid.parse(req.params.id)])).rows[0];
  if (!l) throw notFound("Lead not found");
  const who = l.company || l.contact_name || l.title;
  return {
    id: l.id, title: l.title, client_id: l.client_id, name: l.service_names[0] ? `${who} · ${l.service_names[0]}` : l.title,
    source_id: l.source_id, service_ids: l.service_ids, notes: seesContact(req, l) ? l.notes : masked(l.notes), estimated_value_minor: l.estimated_value_minor, budget_currency: l.budget_currency,
    bringer_id: l.bringer_id, caller_id: l.caller_id, converter_id: l.converter_id, account_manager_id: l.account_manager_id,
  };
}));

/**
 * The person onboarding the lead can't create projects (e.g. a salesperson): the people who can are told a project is
 * waiting, with a link that opens the project form filled in from the lead.
 */
salesRouter.post("/leads/:id/request-project", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  if (l.bringer_id !== userId(req) && !can(req, "clients.manage")) throw forbidden();
  if (!l.client_id) throw badRequest("Create or link the client first");
  const c = (await db.query("SELECT name FROM clients WHERE id = $1", [l.client_id])).rows[0];
  const setUp = (await usersWithPermission(db, "projects.manage")).filter((x) => x !== userId(req));
  await notify(db, setUp, {
    kind: "lead.project_needed", title: `Set up the project for ${c?.name ?? l.title}`, body: `From lead “${l.title}”, onboarded by ${req.user!.name ?? "sales"}.`,
    link: `/projects/new?clientId=${l.client_id}&leadId=${l.id}&salesUserId=${l.bringer_id}`, email: true,
  });
  await audit(db, req, "lead.request_project", "lead", l.id, { notified: setUp.length });
  return { ok: true, notified: setUp.length };
}));

/** Onboarding step 1: turn a converted lead into a client. The project is created next with leadId set. */
salesRouter.post("/leads/:id/client", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  if (l.status !== "converted" && l.status !== "onboarded") throw badRequest("Only converted leads can be onboarded");
  if (l.bringer_id !== userId(req) && !can(req, "clients.manage")) throw forbidden();
  if (l.client_id) return (await db.query("SELECT * FROM clients WHERE id = $1", [l.client_id])).rows[0];
  const b = clientInputSchema.partial().parse(req.body ?? {});
  const c = (await db.query(
    `INSERT INTO clients (tenant_id, name, company, email, phone, country, state, tax_id, address, lead_id, created_by, contact_name, website, source_id, tax_not_registered, id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [req.tenant!.id, b.name ?? (l.contact_name || l.company || l.title), b.company ?? l.company, b.email ?? l.email, b.phone ?? l.phone,
      b.country ?? (l.country || "IN"), b.state ?? "", b.taxId ?? "", b.address ?? "", l.id, userId(req), b.contactName ?? l.contact_name, b.website ?? l.website ?? "",
      b.sourceId ?? l.source_id ?? null, b.taxNotRegistered ?? false, await newAccountId(db, "client")],
  )).rows[0];
  await keepNewAccount(db, c.id);
  await audit(db, req, "client.create", "client", c.id, { name: c.name, fromLead: l.id });
  await db.query("UPDATE leads SET client_id = $2, updated_at = now() WHERE id = $1", [l.id, c.id]);
  await managerFromLead(db, req, l, c.id);
  return c;
}));

/** Link a converted lead to a client that already exists (added by hand before the lead was marked converted). */
salesRouter.post("/leads/:id/link-client", requireFeature("sales_crm"), requirePerm("clients.manage"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  if (l.status !== "converted" && l.status !== "onboarded") throw badRequest("Only converted leads can be linked to a client");
  const { clientId } = z.object({ clientId: uuid }).parse(req.body);
  const c = (await db.query("SELECT id FROM clients WHERE id = $1", [clientId])).rows[0];
  if (!c) throw notFound("Client not found");
  await db.query("UPDATE leads SET client_id = $2, existing_client = true, updated_at = now() WHERE id = $1", [l.id, clientId]);
  await db.query("UPDATE clients SET lead_id = coalesce(lead_id, $2) WHERE id = $1", [clientId, l.id]);
  await managerFromLead(db, req, l, clientId);
  await audit(db, req, "lead.link_client", "lead", l.id, { clientId });
  return { ok: true };
}));

// ---------- clients ----------
/** Who can be a client's account manager. Names only: a salesperson picks one when a lead is won. */
salesRouter.get("/account-managers", h(async (_req, db) => billingPeople(db)));
salesRouter.get("/clients", requirePerm("clients.view", "projects.view_all", "invoices.view"), h(async (req, db) => {
  const money = can(req, "money.view");
  // Totals are grouped once for all clients; the old version re-ran the project rates for every client.
  return (await db.query(
    `WITH pj AS (
       SELECT p.client_id, count(*)::int AS n, count(*) FILTER (WHERE p.status = 'active')::int AS active FROM projects p GROUP BY p.client_id
     ), te AS (
       SELECT p.client_id, sum(e.minutes)::int AS logged, max(e.date) AS last_on FROM time_entries e JOIN projects p ON p.id = e.project_id GROUP BY p.client_id
     )${money ? `, pr AS (${PROJECT_RATES_SQL}), inv AS (
       SELECT i.client_id, coalesce(sum(i.subtotal_minor) FILTER (WHERE i.status IN ('unpaid','partially_paid','paid')),0) AS revenue,
         coalesce(sum(i.total_minor - i.paid_minor) FILTER (WHERE i.status IN ('unpaid','partially_paid')),0) AS outstanding
       FROM invoices i GROUP BY i.client_id
     ), owed AS (
       SELECT x.client_id, json_agg(json_build_object('c', x.c, 'm', x.m) ORDER BY x.c) AS list FROM (
         SELECT i.client_id, i.currency AS c, sum(i.total_minor - i.paid_minor)::bigint AS m FROM invoices i WHERE i.status IN ('unpaid','partially_paid')
         GROUP BY 1, 2 HAVING sum(i.total_minor - i.paid_minor) <> 0) x GROUP BY x.client_id
     ), cr AS (
       SELECT pr.client_id, sum(pr.minutes)::int AS minutes, CASE WHEN sum(pr.minutes) > 0 THEN round(sum(pr.revenue_minor) * 60.0 / sum(pr.minutes)) END::bigint AS rate_minor FROM pr GROUP BY pr.client_id
     ), rates AS (
       SELECT x.client_id, json_agg(json_build_object('c', x.c, 'm', x.m) ORDER BY x.c) AS list FROM (
         SELECT pr.client_id, coalesce(pp.currency, $1) AS c, round(sum(pr.revenue_minor) * 60.0 / sum(pr.minutes))::bigint AS m
         FROM pr JOIN projects pp ON pp.id = pr.project_id GROUP BY 1, 2 HAVING sum(pr.minutes) > 0) x GROUP BY x.client_id
     )` : ""}
     SELECT c.*, src.name AS source_name, acc.name AS account_name,
       coalesce((SELECT array_agg(ct.name ORDER BY ct.name) FROM communication_types ct WHERE ct.id = ANY(c.communication_type_ids)), '{}') AS communication_types,
       coalesce(pj.n, 0) AS project_count, coalesce(pj.active, 0) AS active_projects, coalesce(te.logged, 0) AS logged_minutes, te.last_on AS last_work_on
       ${money ? `, coalesce(inv.revenue, 0) AS revenue_minor, coalesce(inv.outstanding, 0) AS outstanding_minor, cr.rate_minor AS avg_rate_minor, cr.minutes AS approved_minutes,
         coalesce(owed.list, '[]') AS outstanding, coalesce(rates.list, '[]') AS avg_rates` : ""}
     FROM clients c LEFT JOIN project_sources src ON src.id = c.source_id LEFT JOIN project_accounts acc ON acc.id = c.account_id
       LEFT JOIN pj ON pj.client_id = c.id LEFT JOIN te ON te.client_id = c.id
       ${money ? "LEFT JOIN inv ON inv.client_id = c.id LEFT JOIN owed ON owed.client_id = c.id LEFT JOIN cr ON cr.client_id = c.id LEFT JOIN rates ON rates.client_id = c.id" : ""}
     WHERE NOT c.is_system ORDER BY c.name`, money ? [(await getSettings(db)).locale.currency] : [],
  )).rows;
}));
/** Everything about one client: details, projects with hours, invoices, hours by month, the people who work for them, and comments. */
salesRouter.get("/clients/:id", requirePerm("clients.view", "projects.view_all", "invoices.view"), h(async (req, db) => {
  const money = can(req, "money.view");
  const c = (await db.query(
    `SELECT c.*, src.name AS source_name, acc.name AS account_name, l.title AS lead_title, cb.name AS created_by_name,
       coalesce((SELECT array_agg(ct.name ORDER BY ct.name) FROM communication_types ct WHERE ct.id = ANY(c.communication_type_ids)), '{}') AS communication_types
     FROM clients c LEFT JOIN project_sources src ON src.id = c.source_id LEFT JOIN project_accounts acc ON acc.id = c.account_id
     LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users cb ON cb.id = c.created_by WHERE c.id = $1`, [uuid.parse(req.params.id)])).rows[0];
  if (!c) throw notFound();
  const manager = await clientManager(db, c.id);
  c.account_manager_id = manager?.id ?? null; c.account_manager_name = manager?.name ?? null;
  const projects = (await db.query(
    `SELECT p.id, p.name, p.code, p.type, p.billing_type, p.fixed_option, p.status, p.start_date, pm.name AS pm_name, p.currency, p.invoice_mode, p.invoice_frequency, p.billing_channel, p.marketplace, p.retainer_kind, p.is_internal,
       (SELECT coalesce(sum(minutes),0)::int FROM billing_lines bl WHERE bl.project_id = p.id) AS cap_minutes,
       (SELECT coalesce(sum(minutes),0)::int FROM time_entries e WHERE e.project_id = p.id) AS logged_minutes
       ${money ? ", p.hourly_rate_minor, p.price_minor, pr.rate_minor AS avg_rate_minor, pr.revenue_minor, pr.minutes AS approved_minutes" : ""}
     FROM projects p LEFT JOIN users pm ON pm.id = p.pm_user_id ${money ? `LEFT JOIN (${PROJECT_RATES_SQL}) pr ON pr.project_id = p.id` : ""}
     WHERE p.client_id = $1 ORDER BY p.status, p.created_at DESC`, [c.id])).rows;
  const invoices = can(req, "invoices.view")
    ? (await db.query(`SELECT i.id, i.number, i.issue_date, i.due_date, i.status, i.currency, p.name AS project_name ${money ? ", i.total_minor, i.paid_minor" : ""} FROM invoices i JOIN projects p ON p.id = i.project_id WHERE i.client_id = $1 ORDER BY i.issue_date DESC`, [c.id])).rows
    : [];
  const months = (await db.query(
    `SELECT to_char(e.date, 'YYYY-MM') AS month, sum(e.minutes)::int AS minutes FROM time_entries e JOIN projects p ON p.id = e.project_id
     WHERE p.client_id = $1 AND e.date >= (current_date - interval '11 months') GROUP BY 1 ORDER BY 1`, [c.id])).rows;
  const people = (await db.query(
    `SELECT u.id, u.name, sum(e.minutes)::int AS minutes, max(e.date) AS last_on FROM time_entries e JOIN projects p ON p.id = e.project_id JOIN users u ON u.id = e.user_id
     WHERE p.client_id = $1 GROUP BY u.id ORDER BY minutes DESC LIMIT 20`, [c.id])).rows;
  const comments = (await db.query("SELECT cm.*, u.name AS author FROM comments cm LEFT JOIN users u ON u.id = cm.created_by WHERE cm.client_id = $1 ORDER BY cm.created_at DESC LIMIT 100", [c.id])).rows;
  const totals = {
    logged_minutes: projects.reduce((a: number, p: any) => a + p.logged_minutes, 0),
    ...(money ? {
      invoiced_minor: invoices.filter((i: any) => ["unpaid", "partially_paid", "paid"].includes(i.status)).reduce((a: number, i: any) => a + Number(i.total_minor), 0),
      paid_minor: invoices.filter((i: any) => i.status !== "cancelled").reduce((a: number, i: any) => a + Number(i.paid_minor), 0),
      outstanding_minor: invoices.filter((i: any) => ["unpaid", "partially_paid"].includes(i.status)).reduce((a: number, i: any) => a + Number(i.total_minor) - Number(i.paid_minor), 0),
      ...(() => {
        const rev = projects.reduce((a: number, p: any) => a + Number(p.revenue_minor ?? 0), 0);
        const mins = projects.reduce((a: number, p: any) => a + Number(p.approved_minutes ?? 0), 0);
        return { revenue_minor: rev, approved_minutes: mins, avg_rate_minor: mins > 0 ? Math.round((rev * 60) / mins) : null };
      })(),
      ...(await (async () => {
        // Each currency is totalled on its own: amounts in different currencies are never added together.
        const home = (await getSettings(db)).locale.currency;
        const by = (rows: any[], cur: (r: any) => string | null, val: (r: any) => number) => {
          const m = new Map<string, number>();
          for (const r of rows) { const k = cur(r) ?? home; m.set(k, (m.get(k) ?? 0) + val(r)); }
          return [...m].filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b)).map(([c, v]) => ({ c, m: Math.round(v) }));
        };
        const rates = new Map<string, { rev: number; mins: number }>();
        for (const p of projects as any[]) { const k = p.currency ?? home; const x = rates.get(k) ?? { rev: 0, mins: 0 }; x.rev += Number(p.revenue_minor ?? 0); x.mins += Number(p.approved_minutes ?? 0); rates.set(k, x); }
        return {
          invoiced: by(invoices.filter((i: any) => ["unpaid", "partially_paid", "paid"].includes(i.status)), (i) => i.currency, (i) => Number(i.total_minor)),
          paid: by(invoices.filter((i: any) => i.status !== "cancelled"), (i) => i.currency, (i) => Number(i.paid_minor)),
          outstanding: by(invoices.filter((i: any) => ["unpaid", "partially_paid"].includes(i.status)), (i) => i.currency, (i) => Number(i.total_minor) - Number(i.paid_minor)),
          avg_rates: [...rates].filter(([, x]) => x.mins > 0).sort(([a], [b]) => a.localeCompare(b)).map(([c, x]) => ({ c, m: Math.round((x.rev * 60) / x.mins) })),
        };
      })()),
    } : {}),
  };
  return { ...c, projects, invoices, months, people, comments, totals };
}));
/** A new enquiry from someone who is already a client: saved as a comment on the client instead of a second lead. */
salesRouter.post("/clients/:id/enquiry", requireFeature("sales_crm"), requirePerm("leads.create"), h(async (req, db) => {
  const c = (await db.query("SELECT id, name FROM clients WHERE id = $1", [uuid.parse(req.params.id)])).rows[0];
  if (!c) throw notFound("Client not found");
  const b = leadEnquirySchema.parse(req.body);
  const who = [b.contactName, b.company, b.email, b.phone].filter(Boolean).join(" · ");
  await db.query("INSERT INTO comments (tenant_id, client_id, body, created_by) VALUES ($1,$2,$3,$4)", [req.tenant!.id, c.id, `**New enquiry**: ${who || "same contact"}${b.notes ? `\n\n${b.notes}` : ""}`, userId(req)]);
  await audit(db, req, "client.enquiry", "client", c.id, { who });
  return { ok: true, id: c.id, name: c.name };
}));
/** Comments on a client or a lead: @mentions, replies and reactions, the same as on a project. */
salesRouter.post("/clients/:id/comments", h(async (req, db) => {
  const id = uuid.parse(req.params.id);
  return asInvited(req, db, { client_id: id }, async () => {
    if (!(await db.query("SELECT 1 FROM clients WHERE id = $1", [id])).rowCount) throw notFound("Client not found");
    return saveComment(req, db, { client_id: id }, req.body);
  });
}));
salesRouter.post("/leads/:id/comments", requireFeature("sales_crm"), h(async (req, db) => {
  const id = uuid.parse(req.params.id);
  if (!(await db.query("SELECT 1 FROM leads WHERE id = $1", [id])).rowCount) throw notFound("Lead not found");
  return saveComment(req, db, { lead_id: id }, req.body);
}));

/** Changes to a record from the audit log, shaped for the activity panel. Comments are listed on their own. */
async function changeRows(db: any, entity: "client" | "lead", id: string) {
  return (await db.query(
    `SELECT a.id::text, 'change' AS kind, a.action, a.data, a.at, u.name AS who, a.entity FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.entity = $1 AND a.entity_id = $2 AND a.action NOT LIKE '%.comments' AND a.action NOT IN ('comment.create', 'lead.calls', 'lead.call_create', 'lead.call')
     ORDER BY a.at DESC LIMIT 300`, [entity, id])).rows;
}
/** The client's panel: comments with replies and reactions, and every change to the client. */
salesRouter.get("/clients/:id/activity", requirePerm("clients.view", "projects.view_all", "invoices.view"), h(async (req, db) => {
  const id = uuid.parse(req.params.id);
  const money = can(req, "money.view");
  const changes = (await changeRows(db, "client", id)).filter((e: any) => money || !/^(invoice|payment)/.test(e.action));
  // The client's story lives in its projects and invoices, so those are on the timeline too.
  const projects = (await db.query(
    `SELECT p.id::text || ':p' AS id, 'event' AS kind, 'project' AS icon, p.created_at AS at, u.name AS who, 'added the project' AS verb, p.name AS target, '/projects/' || p.id AS link
     FROM projects p LEFT JOIN users u ON u.id = p.created_by WHERE p.client_id = $1`, [id])).rows;
  const billing = can(req, "invoices.view") ? [
    ...(await db.query(
      `SELECT i.id::text || ':i' AS id, 'event' AS kind, 'invoice' AS icon, i.created_at AS at, u.name AS who, 'issued invoice' AS verb, i.number AS target, '/invoices/' || i.id AS link,
         ${money ? "i.total_minor AS amount_minor, i.currency," : ""} i.status AS state
       FROM invoices i LEFT JOIN users u ON u.id = i.created_by WHERE i.client_id = $1`, [id])).rows,
    ...(await db.query(
      `SELECT pay.id::text || ':m' AS id, 'event' AS kind, 'payment' AS icon, pay.created_at AS at, u.name AS who, 'recorded a payment on' AS verb, i.number AS target, '/invoices/' || i.id AS link
         ${money ? ", pay.amount_minor, i.currency" : ""}
       FROM payments pay JOIN invoices i ON i.id = pay.invoice_id LEFT JOIN users u ON u.id = pay.recorded_by WHERE i.client_id = $1`, [id])).rows,
  ] : [];
  return withItemReactions(db, [...(await commentRows(db, "client_id", id)), ...projects, ...billing, ...changes].sort((a, b) => +new Date(b.at) - +new Date(a.at)));
}));
/** The lead's panel: comments, calls (with outcome and notes), and every change to the lead. */
salesRouter.get("/leads/:id/activity", requireFeature("sales_crm"), h(async (req, db) => {
  const l = await loadLead(req, db, uuid.parse(req.params.id));
  const calls = (await db.query(
    `SELECT lc.id, 'call' AS kind, lc.outcome AS action, lc.notes AS body, lc.called_at AS at, u.name AS who, lc.next_follow_up_at, nc.name AS next_caller_name
     FROM lead_calls lc JOIN users u ON u.id = lc.caller_id LEFT JOIN users nc ON nc.id = lc.next_caller_id WHERE lc.lead_id = $1`, [l.id])).rows;
  const rows = await withItemReactions(db, [...(await commentRows(db, "lead_id", l.id)), ...calls, ...(await changeRows(db, "lead", l.id))].sort((a, b) => +new Date(b.at) - +new Date(a.at)));
  return seesContact(req, l) ? rows : masked(rows);
}));
async function linkLead(db: any, req: any, leadId: string, clientId: string) {
  const l = (await db.query("SELECT id, status, title, account_manager_id FROM leads WHERE id = $1", [leadId])).rows[0];
  if (!l) throw notFound("Lead not found");
  if (l.status !== "converted" && l.status !== "onboarded") throw badRequest("Only converted leads can be linked to a client");
  await db.query("UPDATE leads SET client_id = $2, updated_at = now() WHERE id = $1", [leadId, clientId]);
  await db.query("UPDATE clients SET lead_id = $2 WHERE id = $1", [clientId, leadId]);
  await managerFromLead(db, req, l, clientId);
}
/** In India the client's state (for CGST + SGST or IGST) comes from the first two digits of the GSTIN when not given. */
const stateFor = (country: string, state: string | undefined, taxId: string | undefined) => (state?.trim() ? state : country.toUpperCase() === "IN" ? gstState(taxId) ?? "" : state ?? "");

salesRouter.post("/clients", requirePerm("clients.manage"), h(async (req, db) => {
  const b = clientInputSchema.parse(req.body);
  check(validateClient(b));
  b.state = stateFor(b.country, b.state, b.taxId);
  const c = (await db.query(
    `INSERT INTO clients (tenant_id, name, company, email, phone, country, state, tax_id, address, created_by, client_type, hiring_id, source_id, account_id,
       communication_type_ids, contact_name, website, preferred_billing, notes, status, tax_not_registered, legal_name, due_days, id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING *`,
    [req.tenant!.id, b.name, b.company, b.email, b.phone, b.country.toUpperCase(), b.state, b.taxNotRegistered ? "" : b.taxId, b.address, userId(req), b.clientType, b.hiringId, b.sourceId ?? null, b.accountId ?? null,
      b.communicationTypeIds, b.contactName, b.website, b.preferredBilling ?? null, b.notes, b.status, b.taxNotRegistered, b.legalName, b.dueDays ?? null, await newAccountId(db, "client")],
  )).rows[0];
  await keepNewAccount(db, c.id);
  // At project level the account manager lives on the project, not the client, so ignore it here.
  if (b.accountManagerId && !(await accountManagerPerProject(db))) await setClientManager(db, req, c.id, b.accountManagerId);
  if (b.leadId) await linkLead(db, req, b.leadId, c.id);
  await saveMentions(req, db, { client_id: c.id }, "notes", b.notes);
  await audit(db, req, "client.create", "client", c.id, { name: b.name });
  return c;
}));
salesRouter.put("/clients/:id", requirePerm("clients.manage"), h(async (req, db) => {
  const raw = req.body ?? {};
  const b = clientInputSchema.partial().parse(raw);
  const id = uuid.parse(req.params.id);
  let oldNotes = "";
  {
    const c = (await db.query("SELECT * FROM clients WHERE id = $1", [id])).rows[0];
    if (!c) throw notFound("Client not found");
    oldNotes = c.notes;
    // Checked as the client would be after the change, only on the fields this request sends.
    const notReg = "taxNotRegistered" in raw ? !!b.taxNotRegistered : c.tax_not_registered;
    check(validateClient({
      name: b.name ?? c.name, country: b.country ?? c.country, email: b.email ?? c.email, phone: b.phone ?? c.phone, website: b.website ?? c.website,
      legalName: b.legalName ?? c.legal_name, taxId: b.taxId ?? c.tax_id, taxNotRegistered: notReg, dueDays: "dueDays" in raw ? b.dueDays : c.due_days,
    }), Object.keys(raw));
  }
  await db.query(
    `UPDATE clients SET name=coalesce($2,name), company=coalesce($3,company), email=coalesce($4,email), phone=coalesce($5,phone), country=coalesce($6,country),
       state=coalesce($7,state), tax_id=coalesce($8,tax_id), address=coalesce($9,address), client_type=coalesce($10,client_type), hiring_id=coalesce($11,hiring_id),
       communication_type_ids=coalesce($12,communication_type_ids), contact_name=coalesce($13,contact_name), website=coalesce($14,website),
       notes=coalesce($15,notes), status=coalesce($16,status) WHERE id=$1`,
    [id, b.name ?? null, b.company ?? null, b.email ?? null, b.phone ?? null, b.country ?? null, b.state ?? null, b.taxId ?? null, b.address ?? null,
      "clientType" in raw ? b.clientType : null, "hiringId" in raw ? b.hiringId : null, "communicationTypeIds" in raw ? b.communicationTypeIds : null,
      "contactName" in raw ? b.contactName : null, "website" in raw ? b.website : null, "notes" in raw ? b.notes : null, "status" in raw ? b.status : null],
  );
  if ("legalName" in raw) await db.query("UPDATE clients SET legal_name = $2 WHERE id = $1", [id, b.legalName ?? ""]);
  if ("dueDays" in raw) await db.query("UPDATE clients SET due_days = $2 WHERE id = $1", [id, b.dueDays ?? null]);
  if (("taxId" in raw || "country" in raw) && !("state" in raw)) {
    const c = (await db.query("SELECT country, tax_id FROM clients WHERE id = $1", [id])).rows[0];
    const st = c?.country === "IN" ? gstState(c.tax_id) : null;
    if (st) await db.query("UPDATE clients SET state = $2 WHERE id = $1", [id, st]);
  }
  if ("taxNotRegistered" in raw) await db.query("UPDATE clients SET tax_not_registered = $2, tax_id = CASE WHEN $2 THEN '' ELSE tax_id END WHERE id = $1", [id, !!b.taxNotRegistered]);
  for (const [k, col] of [["sourceId", "source_id"], ["accountId", "account_id"], ["preferredBilling", "preferred_billing"]] as const) {
    if (k in raw) await db.query(`UPDATE clients SET ${col} = $2 WHERE id = $1`, [id, (b as any)[k] ?? null]);
  }
  if ("leadId" in raw) {
    await db.query("UPDATE leads SET client_id = NULL WHERE client_id = $1 AND status = 'converted' AND NOT existing_client AND id IS DISTINCT FROM $2", [id, b.leadId ?? null]);
    await db.query("UPDATE clients SET lead_id = $2 WHERE id = $1", [id, b.leadId ?? null]);
    if (b.leadId) await linkLead(db, req, b.leadId, id);
  }
  if (b.accountManagerId !== undefined && !(await accountManagerPerProject(db))) await setClientManager(db, req, id, b.accountManagerId);
  if ("notes" in raw) await saveMentions(req, db, { client_id: id }, "notes", b.notes, oldNotes);
  await audit(db, req, "client.update", "client", id, b);
  return { ok: true };
}));
salesRouter.delete("/clients/:id", requirePerm("clients.manage"), h(async (req, db) => {
  await db.query("DELETE FROM clients WHERE id = $1", [uuid.parse(req.params.id)]);
  return { ok: true };
}));
