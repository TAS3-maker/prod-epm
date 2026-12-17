import { can, userId } from "./context.ts";

/** Who sees a lead's phone and email: sales roles ("leads.contacts"), and for their own lead the person who brought it and its caller, who has to ring them. */
export const seesContact = (req: any, l: any) => can(req, "leads.contacts") || l.bringer_id === userId(req) || l.caller_id === userId(req);
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE = /(?<![\w-])(?!\d{4}-\d{2}-\d{2})\+?\(?\d[\d\s().-]{7,}\d(?![\w-])/g;
/** Notes and history can have a number or email typed into them. */
export const masked = <T,>(v: T): T => {
  if (typeof v === "string") return v.replace(EMAIL, "[hidden]").replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 8 ? "[hidden]" : m)) as T;
  if (Array.isArray(v)) return v.map(masked) as T;
  if (v && typeof v === "object" && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, /^(email|phone)$/.test(k) && x ? "[hidden]" : /(^|_)id$|Id$|At$|_at$/.test(k) ? x : masked(x)])) as T;
  return v;
};
export const withoutContact = (l: any) => ({ ...l, email: "", phone: "", notes: masked(l.notes), contact_hidden: true });
