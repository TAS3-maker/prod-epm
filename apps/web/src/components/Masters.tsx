import { useSession } from "../lib/session";
import { opts, useAddToList, useList } from "../lib/hooks";
import { COUNTRIES } from "@eszy/shared";
import { Combobox, MultiSelect, Select } from "./ui";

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

export function AccountPicker({ value, onChange, sourceId, disabled, placeholder = "Select" }: { value: string | null; onChange: (v: string | null) => void; sourceId?: string | null; disabled?: boolean; placeholder?: string }) {
  const list = useList("project-accounts");
  const add = useAddToList("project-accounts", () => ({ sourceId: sourceId ?? null }));
  const canAdd = useCanAdd();
  const options = (list.data ?? []).filter((a) => (a.active || a.id === value) && (!sourceId || !a.source_id || a.source_id === sourceId)).map((a) => ({ value: a.id, label: a.name, sub: a.source_name }));
  return <Combobox value={value} onChange={onChange} disabled={disabled} placeholder={placeholder} onCreate={canAdd ? add : undefined} options={options} />;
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
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {allowEmpty && <option value="">Choose a country</option>}
      {!known && value && <option value={value}>{value}</option>}
      {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </Select>
  );
}
