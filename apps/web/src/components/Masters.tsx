import { useSession } from "../lib/session";
import { opts, useAddToList, useList } from "../lib/hooks";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { COUNTRIES, CURRENCIES, countryName } from "@eszy/shared";
import { get, post } from "../lib/api";
import { ClientForm } from "../pages/Clients";
import { Choose, Combobox, MultiSelect, useToast } from "./ui";

/**
 * Pickers for the company's onboarding masters. Type a name that isn't there yet and choose "Add" to create it on the spot,
 * so nobody has to leave the form for Settings.
 */
const useCanAdd = () => {
  const { can } = useSession();
  return can("settings.manage") || can("projects.manage") || can("clients.manage");
};
/** Salespeople can add sources, industries, services and lost reasons from the lead form. */
const useCanAddSales = () => {
  const { can } = useSession();
  return can("settings.manage") || can("projects.manage") || can("clients.manage") || can("leads.create");
};

export function SourcePicker({ value, onChange, disabled, placeholder = "e.g. Upwork, Referral" }: { value: string | null; onChange: (v: string | null) => void; disabled?: boolean; placeholder?: string }) {
  const list = useList("project-sources");
  const add = useAddToList("project-sources");
  const canAdd = useCanAddSales();
  return <Combobox value={value} onChange={onChange} disabled={disabled} placeholder={placeholder} onCreate={canAdd ? add : undefined}
    options={opts((list.data ?? []).filter((s) => s.active || s.id === value))} />;
}

/** "ID: 1046 (creative studio 99)" when the account has its platform ID, otherwise just the name. */
export const accountLabel = (a: { name: string; account_ref?: string | null }) => (a.account_ref ? `ID: ${a.account_ref} (${a.name})` : a.name);
/** "1046 creative studio 99" or "ID: 1046 (creative studio 99)" → the ID and the name; anything else is just a name. */
const parseAccount = (q: string) => {
  const m = /^\s*(?:id\s*[:#]?\s*)?([A-Za-z]{0,4}[-_]?\d[\w-]*)\s*[-–:(]?\s*(.+?)\)?\s*$/i.exec(q);
  return m && m[2] ? { accountRef: m[1], name: m[2].trim() } : { accountRef: "", name: q.trim() };
};
/** The account on a source (an Etsy shop, an Upwork agency), filtered to the chosen source. */
export function AccountPicker({ value, onChange, sourceId, disabled, placeholder = "Choose an account" }: { value: string | null; onChange: (v: string | null) => void; sourceId?: string | null; disabled?: boolean; placeholder?: string }) {
  const list = useList("project-accounts");
  const qc = useQueryClient();
  const toast = useToast();
  const canAdd = useCanAdd();
  const add = async (q: string) => {
    try {
      const row = await post<any>("/lists/project-accounts", { ...parseAccount(q), sourceId: sourceId ?? null });
      await qc.invalidateQueries({ queryKey: ["list", "project-accounts"] });
      toast(`Added ${accountLabel(row)}`);
      return row.id as string;
    } catch (e: any) { toast(e?.message ?? "Couldn't add it", "err"); return null; }
  };
  const options = (list.data ?? []).filter((a) => (a.active || a.id === value) && (!sourceId || !a.source_id || a.source_id === sourceId))
    .map((a) => ({ value: a.id, label: accountLabel(a), sub: [a.source_name, a.profile_url].filter(Boolean).join(" · ") }));
  return <Combobox value={value} onChange={onChange} disabled={disabled} placeholder={placeholder} searchPlaceholder="Search by ID or name" onCreate={canAdd ? add : undefined}
    createLabel={(q) => { const p = parseAccount(q); return <>Add {p.accountRef ? `ID: ${p.accountRef} (${p.name})` : `“${p.name}”`}</>; }} options={options} />;
}

export function ChannelPicker({ value, onChange, placeholder = "e.g. Email, Slack, Microsoft Teams" }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const list = useList("communication-types");
  const add = useAddToList("communication-types");
  const canAdd = useCanAdd();
  return <MultiSelect value={value} onChange={onChange} placeholder={placeholder} onCreate={canAdd ? add : undefined}
    options={opts((list.data ?? []).filter((c) => c.active || value.includes(c.id)))} />;
}

export function IndustryPicker({ value, onChange, placeholder = "e.g. Retail and e-commerce" }: { value: string | null; onChange: (v: string | null) => void; placeholder?: string }) {
  const list = useList("industries");
  const add = useAddToList("industries");
  const canAdd = useCanAddSales();
  return <Combobox value={value} onChange={onChange} placeholder={placeholder} onCreate={canAdd ? add : undefined} options={opts((list.data ?? []).filter((x) => x.active || x.id === value))} />;
}

export function ServicePicker({ value, onChange, placeholder = "e.g. Website, SEO" }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const list = useList("services");
  const add = useAddToList("services");
  const canAdd = useCanAddSales();
  return <MultiSelect value={value} onChange={onChange} placeholder={placeholder} onCreate={canAdd ? add : undefined} options={opts((list.data ?? []).filter((x) => x.active || value.includes(x.id)))} />;
}

export function LostReasonPicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const list = useList("lost-reasons");
  const add = useAddToList("lost-reasons");
  const canAdd = useCanAddSales();
  return <Combobox value={value} onChange={onChange} placeholder="Pick a reason" onCreate={canAdd ? add : undefined} options={opts((list.data ?? []).filter((x) => x.active || x.id === value))} />;
}

/** Country by name; stores the two-letter code. A code that isn't in the list (old data) still shows. */
export function CountrySelect({ value, onChange, allowEmpty, ...rest }: { value: string; onChange: (code: string) => void; allowEmpty?: boolean; "aria-label"?: string }) {
  const known = COUNTRIES.some((c) => c.code === value);
  const options = [...(!known && value ? [{ value, label: value }] : []), ...COUNTRIES.map((c) => ({ value: c.code, label: c.name, sub: `${c.code} · ${c.currency}` }))];
  return <Combobox value={value || null} onChange={(c) => onChange(c ?? "")} options={options} clearable={!!allowEmpty} placeholder="Choose a country" searchPlaceholder="Search countries or codes" aria-label={rest["aria-label"]} />;
}

const currencyName = (() => {
  let dn: Intl.DisplayNames | null = null;
  try { dn = new Intl.DisplayNames(["en"], { type: "currency" }); } catch { /* older browsers */ }
  return (c: string) => { try { return dn?.of(c) ?? ""; } catch { return ""; } };
})();
/** Any currency, searchable by code or name ("rupee", "INR"). */
export function CurrencyPicker({ value, onChange, "aria-label": ariaLabel }: { value: string; onChange: (c: string) => void; "aria-label"?: string }) {
  const list = CURRENCIES.includes(value) || !value ? CURRENCIES : [value, ...CURRENCIES];
  return <Choose value={value} onChange={onChange} aria-label={ariaLabel} searchPlaceholder="Search currencies" options={list.map((c) => ({ value: c, label: c, sub: currencyName(c) }))} />;
}

/** A person in the company. `empty` adds a first choice for "nobody" (e.g. "Me / decide later"). */
export function UserPicker({ value, onChange, empty, placeholder = "Choose a person", disabled }: { value: string | null; onChange: (v: string | null) => void; empty?: string; placeholder?: string; disabled?: boolean }) {
  const users = useQuery({ queryKey: ["users"], queryFn: () => get<any[]>("/users") });
  const options = [...(empty ? [{ value: "", label: empty }] : []), ...(users.data ?? []).filter((u) => u.active !== false || u.id === value).map((u) => ({ value: u.id, label: u.name, sub: [u.role_name ?? u.role, u.email].filter(Boolean).join(" · ") }))];
  return <Combobox value={value ?? (empty ? "" : null)} onChange={(v) => onChange(v || null)} options={options} clearable={false} disabled={disabled} placeholder={placeholder} searchPlaceholder="Search by name or email" />;
}

/** A lead's caller: only people on the sales side (whose role works with leads). */
export function CallerPicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const people = useQuery({ queryKey: ["lead-callers"], queryFn: () => get<any[]>("/lead-callers") });
  return <Combobox value={value} onChange={(v) => onChange(v || null)} options={(people.data ?? []).map((u) => ({ value: u.id, label: u.name, sub: u.roles ?? u.email }))} clearable={false} placeholder="Choose a caller" searchPlaceholder="Search by name" />;
}

/** Who does a client's billing: Account Managers first, then everyone else who can create invoices. */
export function AccountManagerPicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const people = useQuery({ queryKey: ["account-managers"], queryFn: () => get<any[]>("/account-managers") });
  return <Combobox value={value} onChange={(v) => onChange(v || null)} options={(people.data ?? []).map((u) => ({ value: u.id, label: u.name, sub: u.roles ?? undefined }))} clearable={false} placeholder="Choose an account manager" searchPlaceholder="Search by name" />;
}

/**
 * The client, searchable. "+ New client" (or typing a name that isn't there and choosing Add) opens the New client form
 * right here, and the new client is picked once it's saved.
 */
export function ClientPicker({ value, onChange, placeholder = "Choose a client" }: { value: string | null; onChange: (v: string | null) => void; placeholder?: string }) {
  const { can } = useSession();
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => get<any[]>("/clients") });
  const [draft, setDraft] = useState<{ name: string; done: (id: string | null) => void } | null>(null);
  const canAdd = can("clients.manage");
  const open = (name: string) => new Promise<string | null>((done) => setDraft({ name, done }));
  const options = (clients.data ?? []).map((c) => ({ value: c.id, label: c.name, sub: [c.contact_name, countryName(c.country)].filter(Boolean).join(" · ") }));
  return (
    <>
      <Combobox value={value} onChange={onChange} options={options} clearable={false} placeholder={placeholder} searchPlaceholder="Search clients"
        onCreate={canAdd ? open : undefined} createLabel={(q) => <>New client “{q}”…</>}
        addAction={canAdd ? { label: "New client", onClick: (q) => { void open(q).then((id) => id && onChange(id)); } } : undefined} />
      <ClientForm client={draft ? { name: draft.name } : null} onClose={() => { draft?.done(null); setDraft(null); }}
        onCreated={(c) => { draft?.done(c.id); setDraft(null); onChange(c.id); }} />
    </>
  );
}

const DUE_PRESETS = [0, 7, 15, 30, 45, 60, 90];
const dueLabel = (d: number, short?: boolean) => (d === 0 ? "Due on receipt" : short ? `${d} days` : `Net ${d} days`);
/** Payment terms: the usual ones, or type any number of days (0–365). */
export function DueDaysPicker({ value, onChange, short }: { value: number; onChange: (d: number) => void; short?: boolean }) {
  const list = DUE_PRESETS.includes(value) ? DUE_PRESETS : [...DUE_PRESETS, value].sort((a, b) => a - b);
  const parse = (q: string) => { const n = Number(q.replace(/[^\d]/g, "")); return q.match(/\d/) && Number.isInteger(n) && n >= 0 && n <= 365 ? n : null; };
  return (
    <Choose value={value} onChange={(v) => onChange(Number(v))} options={list.map((d) => [d, dueLabel(d, short)] as const)} searchPlaceholder="Search, or type a number of days"
      onCreate={async (q) => { const n = parse(q); if (n == null) return null; onChange(n); return String(n); }}
      createLabel={(q) => (parse(q) == null ? "Type 0 to 365 days" : <>Use {dueLabel(parse(q)!, short)}</>)} />
  );
}
