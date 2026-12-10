import { RichEditor, htmlToMd, plainText } from "../components/RichEditor";
import { DeactivatedTag } from "../components/Deactivated";
import { phrase } from "../components/ActivityLog";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, AtSign, Briefcase, Receipt, Wallet, CheckCircle2, ChevronDown, ChevronsLeft, PhoneCall, Tag, CircleDot, ExternalLink, FileText, FileUp, Link2, ListTodo, MessageSquare, MoveRight, Paperclip, Pencil, Plus, Send, Trash2, Undo2, Users, X,
} from "lucide-react";
import { api, del, download, get, post, put } from "../lib/api";
import { ONBOARDING_ITEMS, formatMoney } from "@eszy/shared";
import { useSession } from "../lib/session";
import { useAction, useList, useTeams, useUsers, userOpts } from "../lib/hooks";
import { Avatar } from "../components/Avatar";
import { toneFor } from "../lib/colors";
import { AboutPicker, MentionBox, Reactions, useMentionable } from "../components/Comments";
import { ANY_RANGE, Button, Card, Combobox, DateRange, Empty, ErrorNote, Field, Input, Modal, MultiSelect, Pill, Segmented, Select, Spinner, Textarea, cx, fmtDate, hrs, useConfirm, useToast, RichText, type Range } from "../components/ui";

// ------------------------------------------------------------------------------------------------ people cards
type Role = "pm" | "tl" | "member";
const ROLE: Record<Role, { title: string; empty: string; add: string; info: string }> = {
  pm: { title: "Project Managers", empty: "No PM yet", add: "Add Project Managers", info: "Plan the work, assign Team Leads and can change the whole team." },
  tl: { title: "Team Leads", empty: "No Team Lead yet", add: "Add Team Leads", info: "Assign members and approve their sheets for this project." },
  member: { title: "Employees", empty: "No one assigned yet", add: "Add employees", info: "Can log hours and be given tasks on this project." },
};

/** The project's PMs, Team Leads and employees as three cards, each with + to add people and × to remove them. */
export function ProjectPeople({ project: p, onChange }: { project: any; onChange: () => void }) {
  const { can, me } = useSession();
  const act = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = useState<Role | null>(null);
  const meId = me!.user.id;
  const pms = p.members.filter((m: any) => m.role === "pm" || m.id === p.pm_user_id);
  const tls = p.members.filter((m: any) => m.role === "tl" && m.id !== p.pm_user_id);
  const members = p.members.filter((m: any) => m.role === "member" && m.id !== p.pm_user_id);
  const amTl = tls.some((m: any) => m.id === meId);
  // Admin, Billing Manager and the sales team assign PMs and Team Leads; PMs and TLs add employees (a TL only from their own team).
  const assigner = can("projects.assign");
  const amPm = p.pm_user_id === meId || pms.some((m: any) => m.id === meId) || can("projects.manage");
  const canEdit: Record<Role, boolean> = { pm: assigner, tl: assigner, member: assigner || amPm || amTl };
  const tlOnly = !assigner && !amPm && amTl;
  const lists: Record<Role, any[]> = { pm: pms, tl: tls, member: members };

  const save = async (next: Record<Role, string[]>, msg: string) => {
    const body: any = { memberIds: next.member };
    if (canEdit.tl) body.tlIds = next.tl;
    if (canEdit.pm) body.pmIds = next.pm;
    if (await act.run(() => put(`/projects/${p.id}/members`, body), msg)) onChange();
  };
  const ids = (r: Role) => lists[r].map((m: any) => m.id);
  const current = (): Record<Role, string[]> => ({ pm: ids("pm"), tl: ids("tl"), member: ids("member") });

  const users = useUsers();
  const lead = p.lead_user_id ? p.members.find((m: any) => m.id === p.lead_user_id) ?? null : null;
  const leadOpts = userOpts(users.data);
  // One person per row, so a long name and the Deactivated tag both fit.
  const personRow = (m: any, r: Role | "lead") => (
    <div key={m.id} className="group relative flex min-w-0 items-center gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-2 py-1.5 hover:border-[var(--brand)]/50">
      <Avatar id={m.id} name={m.name} hasPhoto={m.has_photo} size={30} />
      {/* The name gets the whole width; the Deactivated tag sits under it. */}
      <span className="min-w-0 flex-1">
        <Link to={`/people/${m.id}`} title={m.name} className="block truncate text-[13px] font-semibold hover:underline">{m.name}</Link>
        <span className="-ml-1.5 block leading-none empty:hidden"><DeactivatedTag id={m.id} /></span>
      </span>
      {m.id === p.pm_user_id && r === "pm" && pms.length > 1 && <span className="shrink-0 rounded bg-[var(--brand-soft)] px-1 text-[10.5px] font-bold text-[var(--brand)]">Main</span>}
      {r !== "lead" && canEdit[r] && (
        <button aria-label={`Remove ${m.name}`} onClick={async () => {
          if (await confirm({ title: `Remove ${m.name} from ${ROLE[r].title.toLowerCase()}?`, body: r === "member" ? "They won't be able to log hours on this project." : "They stay on the project as an employee.", confirm: "Remove", danger: true }) === false) return;
          const next = current();
          next[r] = next[r].filter((x) => x !== m.id);
          if (r !== "member") next.member = [...next.member, m.id];
          await save(next, `${m.name} removed`);
        }} className="grid size-6 shrink-0 place-items-center rounded-full text-[var(--muted)] opacity-0 hover:bg-[var(--card)] hover:text-[#9c3a19] group-hover:opacity-100 focus:opacity-100">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
  const section = (r: Role, wide = false) => {
    const list = r === "member" ? lists.member.filter((m: any) => m.id !== p.lead_user_id) : lists[r];
    return (
      <section key={r} className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--card)]">
        <header className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
          <div>
            <h3 className="text-[13.5px] font-bold">{ROLE[r].title}</h3>
            <p className="text-[12.5px] text-[var(--muted)]">{list.length ? `${list.length} ${list.length === 1 ? "person" : "people"}` : ROLE[r].empty}</p>
          </div>
          {canEdit[r] && (
            <button aria-label={ROLE[r].add} title={ROLE[r].add} onClick={() => setAdding(r)}
              className="grid size-9 place-items-center rounded-full text-[var(--brand)] hover:bg-[var(--brand-soft)]"><Plus className="size-5" /></button>
          )}
        </header>
        <div className={cx("grid gap-2 p-3", wide && "max-h-[520px] overflow-y-auto scrollbar-thin sm:grid-cols-2")}>
          {list.map((m: any) => personRow(m, r))}
          {!list.length && (canEdit[r] ? <button onClick={() => setAdding(r)} className="justify-self-start px-2 py-1 text-[13px] font-semibold text-[var(--brand)] hover:underline">{ROLE[r].add}</button> : <p className="px-2 py-1 text-[13px] text-[var(--muted)]">None yet</p>)}
        </div>
      </section>
    );
  };

  return (
    <>
      {/* PMs, Team Leads and the Project Lead stacked on the left; employees, usually many, get the wide column. */}
      <div className="grid items-start gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="grid gap-4">
          {(["pm", "tl"] as Role[]).map((r) => section(r))}
          <section className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--card)]">
            <header className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-5 py-3.5">
              <div><h3 className="text-[13.5px] font-bold">Project Lead</h3><p className="text-[12.5px] text-[var(--muted)]">Leads the work day to day</p></div>
            </header>
            <div className="p-3">
              {canEdit.pm
                ? <Combobox value={p.lead_user_id ?? null} onChange={async (x) => { if (await act.run(() => put(`/projects/${p.id}/members`, { memberIds: ids("member").filter((m) => m !== x), leadUserId: x ?? null }), x ? "Project Lead set" : "Project Lead removed")) onChange(); }}
                    options={leadOpts} placeholder="Choose a Project Lead" />
                : lead ? personRow(lead, "lead") : <p className="px-2 py-1 text-[13px] text-[var(--muted)]">None yet</p>}
              {canEdit.pm && lead && <div className="mt-2">{personRow(lead, "lead")}</div>}
            </div>
          </section>
        </div>
        <div className="lg:col-span-2">{section("member", true)}</div>
      </div>
      <ErrorNote error={act.err} />
      <AddPeopleModal role={adding} project={p} taken={current()} teamOnly={tlOnly ? meId : null} onClose={() => setAdding(null)} onSave={async (picked) => {
        const r = adding!;
        const next = current();
        for (const k of ["pm", "tl", "member"] as Role[]) if (k !== r) next[k] = next[k].filter((x) => !picked.includes(x));
        next[r] = [...new Set([...next[r], ...picked])];
        await save(next, picked.length === 1 ? "Person added" : `${picked.length} people added`);
        setAdding(null);
      }} busy={!!act.busy} />
    </>
  );
}

function AddPeopleModal({ role, project, taken, onClose, onSave, busy, teamOnly }: { role: Role | null; project: any; taken: Record<Role, string[]>; onClose: () => void; onSave: (ids: string[]) => void; busy: boolean; teamOnly: string | null }) {
  const users = useUsers(!!role);
  const teams = useTeams();
  const [picked, setPicked] = useState<string[]>([]);
  if (!role) return null;
  const already = taken[role];
  const elsewhere = (id: string) => (["pm", "tl", "member"] as Role[]).find((k) => k !== role && taken[k].includes(id));
  // A Team Lead (who isn't also a PM or assigner) only sees people from the teams they lead or who report to them.
  const myTeams = new Set((teams.data ?? []).filter((t: any) => t.lead_user_id === teamOnly || t.manager_user_id === teamOnly).map((t: any) => t.id));
  const inMyTeam = (id: string) => { const u = (users.data ?? []).find((x: any) => x.id === id); return !!u && (myTeams.has(u.team_id) || u.reporting_manager_id === teamOnly); };
  const options = userOpts(users.data).filter((o) => !already.includes(o.value) && (!teamOnly || inMyTeam(o.value))).map((o) => {
    const e = elsewhere(o.value);
    return e ? { ...o, sub: `Now ${e === "pm" ? "a PM" : e === "tl" ? "a Team Lead" : "an employee"} here · moves` } : o;
  });
  const close = () => { setPicked([]); onClose(); };
  return (
    <Modal open onClose={close} title={ROLE[role].add}
      footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button busy={busy} disabled={!picked.length} onClick={() => { onSave(picked); setPicked([]); }}>{picked.length > 1 ? `Add ${picked.length} people` : "Add"}</Button></>}>
      <p className="mb-4 text-[13.5px] text-[var(--muted)]">{project.name}. {ROLE[role].info}</p>
      {teamOnly && <p className="mb-3 rounded-xl bg-[var(--brand-soft)] px-3 py-2 text-[13px] text-[var(--brand)] dark:text-white">Showing people from your team only. Ask the PM to add someone from another team.</p>}
      <Field label="People" hint="Search by name, employee code or team. Someone who already has another role here moves to this one.">
        <MultiSelect value={picked} onChange={setPicked} options={options} placeholder="Search people" />
      </Field>
      <div aria-hidden className="h-64" />
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ description
export { RichText };

export function ProjectDescription({ project: p, onChange, canEdit }: { project: any; onChange: () => void; canEdit: boolean }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState("");
  const act = useAction();
  const template = "- Client is hired over: \n- Client communication: \n- Call taken by: \n- Hours estimated: \n- Project understanding given to: \n- Client website: ";
  return (
    <Card title="Description" sub="What the project is, how the client was hired and anything the team needs to know."
      actions={canEdit && !edit ? <Button size="sm" variant="secondary" onClick={() => { setV(htmlToMd(p.description)); setEdit(true); }}><Pencil />Edit</Button> : undefined}>
      {edit ? (
        <div className="grid gap-3">
          <RichEditor value={v} onChange={(e) => setV(e.target.value)} rows={12} placeholder={template} autoFocus />
          <p className="text-[12.5px] text-[var(--muted)]">Use the bar for bold, headings, lists and links (or Ctrl+B, Ctrl+I, Ctrl+K). Links you paste become clickable.</p>
          {!v && <div><Button size="sm" variant="ghost" onClick={() => setV(template)}>Use the hiring details template</Button></div>}
          <ErrorNote error={act.err} />
          <div className="flex gap-2">
            <Button busy={!!act.busy} onClick={async () => { if (await act.run(() => put(`/projects/${p.id}`, { description: v }), "Description saved")) { setEdit(false); onChange(); } }}>Save description</Button>
            <Button variant="secondary" onClick={() => setEdit(false)}>Cancel</Button>
          </div>
        </div>
      ) : p.description ? <RichText text={p.description} /> : (
        <Empty icon={<FileText />} title="No description yet"
          action={canEdit ? <Button size="sm" onClick={() => { setV(template); setEdit(true); }}><Plus />Add description</Button> : undefined}>
          {canEdit ? "Add how the client hired you, who took the call, the estimate and the links the team needs." : "The PM hasn't added one yet."}
        </Empty>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ attachments
const size = (b?: number | null) => (b == null ? "" : b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 102.4) / 10} KB` : `${Math.round(b / 104857.6) / 10} MB`);

export function ProjectFiles({ project: p, onChange }: { project: any; onChange?: () => void }) {
  const { me, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["project-files", p.id], queryFn: () => get<any[]>(`/projects/${p.id}/files`) });
  const [link, setLink] = useState({ url: "", name: "" });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["project-files", p.id] }); qc.invalidateQueries({ queryKey: ["activity", p.id] }); onChange?.(); };
  const upload = async (files: FileList | File[]) => {
    setErr(null); setBusy(true);
    try {
      for (const f of Array.from(files)) {
        if (f.size > 10 * 1024 * 1024) throw new Error(`${f.name} is over 10 MB`);
        await api(`/projects/${p.id}/files?name=${encodeURIComponent(f.name)}&type=${encodeURIComponent(f.type || "application/octet-stream")}`, { form: new Blob([f], { type: "application/octet-stream" }) });
      }
      toast(files.length === 1 ? "File added" : `${files.length} files added`);
      refresh();
    } catch (e) { setErr(e); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  const addLink = async () => {
    setErr(null);
    let url = link.url.trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    try { await post(`/projects/${p.id}/links`, { url, name: link.name.trim() || undefined }); setLink({ url: "", name: "" }); toast("Link added"); refresh(); } catch (e) { setErr(e); }
  };
  const rows = q.data ?? [];
  const files = rows.filter((r) => r.kind === "file"), links = rows.filter((r) => r.kind === "link");
  const canRemove = (r: any) => r.created_by === me!.user.id || can("projects.manage") || p.pm_user_id === me!.user.id;
  const remove = async (r: any) => { if (await confirm({ title: `Remove ${r.name}?`, confirm: "Remove", danger: true }) === false) return; await del(`/project-files/${r.id}`); toast("Removed"); refresh(); };
  return (
    <div className="grid gap-5">
      <Card title="Add attachments" sub="Files up to 10 MB each, or links to designs, documents and folders.">
        <div className="grid gap-3 lg:grid-cols-[minmax(220px,300px)_1fr]">
          <button type="button" onClick={() => input.current?.click()} disabled={busy}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}
            className={cx("flex min-h-24 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 text-center text-[13.5px] font-semibold transition", drag ? "border-[var(--brand)] bg-[var(--brand-soft)]" : "border-[var(--line)] hover:border-[var(--brand)]/60")}>
            <FileUp className="size-5 text-[var(--brand)]" />{busy ? "Uploading…" : "Upload files"}
            <span className="text-[12px] font-normal text-[var(--muted)]">or drop them here</span>
          </button>
          <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files?.length && upload(e.target.files)} />
          <div className="grid content-center gap-2">
            <div className="flex flex-wrap gap-2">
              <Input value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} onKeyDown={(e) => e.key === "Enter" && link.url.trim() && addLink()} placeholder="Paste a link (https://…)" className="min-w-56 flex-[2]" />
              <Input value={link.name} onChange={(e) => setLink({ ...link, name: e.target.value })} placeholder="Name (optional)" className="min-w-40 flex-1" />
              <Button variant="secondary" disabled={!link.url.trim()} onClick={addLink}><Link2 />Add link</Button>
            </div>
          </div>
        </div>
        <div className="mt-3"><ErrorNote error={err} /></div>
      </Card>
      {q.isLoading ? <Spinner /> : !rows.length ? (
        <Empty icon={<Paperclip />} title="No attachments yet">Add the brief, designs or any link the team keeps asking for.</Empty>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title={`Files (${files.length})`}>
            {!files.length ? <p className="text-[13.5px] text-[var(--muted)]">No files yet.</p> : (
              <ul className="divide-y divide-[var(--line)]">
                {files.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--brand-soft)] text-[var(--brand)]"><FileText className="size-4" /></span>
                    <span className="min-w-0 flex-1">
                      <button onClick={() => download(`/project-files/${f.id}/download`, f.name)} className="block max-w-full truncate text-left text-[13.5px] font-semibold hover:underline">{f.name}</button>
                      <span className="text-[12px] text-[var(--muted)]">{size(f.size_bytes)} · {f.created_by_name ?? "Someone"} · {fmtDate(f.created_at)}</span>
                    </span>
                    {canRemove(f) && <Button size="sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => remove(f)}><Trash2 className="size-4" /></Button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={`Links (${links.length})`}>
            {!links.length ? <p className="text-[13.5px] text-[var(--muted)]">No links yet.</p> : (
              <ul className="divide-y divide-[var(--line)]">
                {links.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-black/5 text-[var(--text)] dark:bg-white/10"><Link2 className="size-4" /></span>
                    <span className="min-w-0 flex-1">
                      <a href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[13.5px] font-semibold hover:underline"><span className="truncate">{f.name}</span><ExternalLink className="size-3 shrink-0" /></a>
                      <span className="block truncate text-[12px] text-[var(--muted)]">{f.url}</span>
                    </span>
                    {canRemove(f) && <Button size="sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => remove(f)}><Trash2 className="size-4" /></Button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ activity
const CHANGE_LABEL: Record<string, string> = {
  "project.handover": "handed over a role", "project.task_budget": "changed the project's task hours",
  "project.create": "created the project", "project.update": "edited the project", "project.status": "changed the status", "project.stage": "moved the project",
  "billing_line.create": "added a billing line", "billing_line.update": "changed a billing line", "billing_line.delete": "removed a billing line",
  "extra_hours.add": "added extra hours", "note.create": "added a note", "invoice.cancel": "cancelled an invoice", "invoice.refund": "refunded an invoice",
  "invoice.correct": "issued a corrected invoice", "payment.record": "recorded a payment", "invoice.update": "changed an invoice", "invoice.send": "emailed an invoice",
  "file.add": "added a file", "link.add": "added a link", "file.remove": "removed an attachment", "task.create": "added a task", "task.update": "updated a task", "project.team": "changed the team",
  // Recorded automatically from the request when a route doesn't log itself.
  "project.billing_lines": "added a billing line", "project.run_billing": "ran billing for the project", "project.extra_hours": "added extra hours", "project.files": "added a file",
  "project.links": "added a link", "project.note_create": "added a note", "project.notes": "added a note", "project.trackers": "added a tracker", "project.members": "changed the team",
  "project.task_create": "added a task", "project.stage_update": "moved the project", "project.status_update": "changed the status",
  "entry.update": "changed a sheet entry",
};
/** One line describing a feed item, quoted at the top of a comment that replies to it. */
function summaryOf(a: any): string {
  if (a.kind === "sheet") return a.action === "submitted" ? `${a.who} filled the sheet for ${fmtDate(a.date)} (${hrs(a.minutes)})` : `${a.who} ${a.action === "approved" ? "approved" : "sent back"} ${a.for}'s sheet for ${fmtDate(a.date)}`;
  if (a.kind === "call") return `${a.who} logged a call: ${CALL_WORD[a.action] ?? a.action}`;
  if (a.kind === "event") return `${a.who ?? "eszy"} ${a.verb} ${a.target}`;
  return `${a.who ?? "eszy"} ${CHANGE_LABEL[a.action] ?? (a.entity ? phrase(a) : phrase({ ...a, entity_name: "x" }))}`;
}
const CALL_WORD: Record<string, string> = { no_answer: "No answer", interested: "Interested", not_interested: "Not interested", follow_up: "Follow up", converted: "Won" };
/** Onboarding checklist items that changed between two saved checklists, by their names. */
function checklistDiff(before: any, after: any): [string, boolean][] {
  const parse = (x: any) => (typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return {}; } })() : x ?? {});
  const a = parse(before), b = parse(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !!a[k] !== !!b[k])
    .map((k) => [ONBOARDING_ITEMS.find((i) => i.key === k)?.label ?? k.replace(/_/g, " "), !!b[k]]);
}
const FIELD: Record<string, string> = { minutes: "hours", description: "notes", nda_status: "NDA", msa_status: "MSA", nda_signed_on: "NDA signed on", msa_signed_on: "MSA signed on", pm_user_id: "main PM", delivery_date: "delivery date", start_date: "start date", hourly_rate_minor: "hourly rate", billing_cap_minutes: "billing cap", assignee: "assignee" };
const STATUS_WORD: Record<string, string> = { todo: "To do", in_progress: "In progress", review: "In review", done: "Done", not_needed: "Not needed", signed: "Signed", sent: "Sent", pending: "Pending", true: "Yes", false: "No" };
const val = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : Array.isArray(v) ? v.join(", ") || "—" : typeof v === "object" ? (Object.entries(v as Record<string, unknown>).filter(([, x]) => x).map(([k, x]) => (x === true ? k.replace(/_/g, " ") : `${k.replace(/_/g, " ")}: ${x}`)).join(", ") || "—") : STATUS_WORD[String(v)] ?? String(v));
const dayKey = (at: string) => new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const time = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Sheets submitted on the project with what people wrote, who approved or sent them back, task and team changes, and comments. */
export function ActivityFeed({ items: everything, compact, onDelete, taskView, projectId, onReply, onChanged, chat }: {
  items: any[]; compact?: boolean; chat?: boolean; onDelete?: (a: any) => void; taskView?: boolean; projectId?: string | null; onReply?: (a: any) => void; onChanged?: () => void;
}) {
  const { me, can } = useSession();
  const [shown, setShown] = useState(30);
  const people = useMentionable(projectId);
  const names = useMemo(() => (people.data ?? []).map((x) => x.name), [people.data]);
  // Replies sit under the comment they answer, oldest first, like a thread.
  const { all, replies } = useMemo(() => {
    const ids = new Set(everything.filter((a) => a.kind === "comment").map((a) => a.id));
    const replies = new Map<string, any[]>();
    for (const a of everything) if (a.kind === "comment" && a.parent_id && ids.has(a.parent_id)) replies.set(a.parent_id, [...(replies.get(a.parent_id) ?? []), a]);
    for (const l of replies.values()) l.sort((x, y) => String(x.at).localeCompare(String(y.at)));
    return { all: everything.filter((a) => !(a.kind === "comment" && a.parent_id && ids.has(a.parent_id))), replies };
  }, [everything]);
  // Chat order (the side panels): oldest at the top, newest at the bottom next to the comment box.
  const items = compact ? all : chat ? all.slice(0, shown).reverse() : all.slice(0, shown);
  const canDel = (a: any) => onDelete && (a.created_by === me!.user.id || can("projects.manage"));
  // Replying to a sheet, approval or change starts a comment that quotes it and tags the person it's about.
  const reply = (a: any) => {
    if (!onReply) return;
    if (a.kind === "comment") return onReply(a);
    const person = a.kind === "sheet" && a.user_id ? { id: a.user_id, name: a.action === "submitted" ? a.who : a.for } : null;
    onReply({ ...a, quote: summaryOf(a), tag: person?.name ? person : null });
  };
  const extras = (a: any) => !compact && (
    <>
      <Reactions commentId={a.kind === "comment" ? a.id : undefined} target={a.kind === "comment" ? undefined : String(a.id)} list={a.reactions ?? []} onChange={() => onChanged?.()} onReply={onReply ? () => reply(a) : undefined} />
      {a.kind === "comment" && (replies.get(a.id) ?? []).length > 0 && (
        <div className="mt-2 grid gap-2 border-l-2 border-[var(--line)] pl-3">
          {replies.get(a.id)!.map((r) => (
            <div key={r.id} className="group/item relative rounded-lg px-1 py-0.5 hover:bg-[var(--bg)]/60">
              <div className="flex items-start justify-between gap-2 text-[12.5px]">
                <span className="flex items-center gap-1.5"><Avatar id={r.created_by ?? r.id} name={r.who ?? "?"} size={18} /><b>{r.who}</b><DeactivatedTag id={r.created_by} /></span>
                <span className="flex shrink-0 items-center gap-2 text-[11.5px] text-[var(--muted)]">{time(r.at)}
                  {canDel(r) && <button aria-label="Delete reply" onClick={() => onDelete!(r)} className="opacity-0 hover:text-[#9c3a19] group-hover/item:opacity-100"><Trash2 className="size-3" /></button>}
                </span>
              </div>
              <RichText className="mt-0.5 text-[13px]" text={r.body} mentions={names} />
              <Reactions commentId={r.id} list={r.reactions ?? []} onChange={() => onChanged?.()} onReply={onReply ? () => onReply(a) : undefined} />
            </div>
          ))}
        </div>
      )}
    </>
  );
  if (!all.length) return <p className="py-6 text-center text-[13.5px] text-[var(--muted)]">Nothing here for these filters. Sheets, comments and changes show up here.</p>;
  let last = "";
  return (
    <div className="grid gap-1">
      {chat && !compact && all.length > shown && <div className="flex justify-center pb-2"><Button variant="secondary" size="sm" onClick={() => setShown((n) => n + 30)}>Show older ({all.length - shown})</Button></div>}
      {items.map((a) => {
        const d = dayKey(a.at);
        const sep = d !== last ? (last = d) : null;
        return (
          <Fragment key={a.id}>
            {sep && <div className="mb-1 mt-4 first:mt-0"><span className="inline-flex rounded-full border border-[var(--line)] bg-[var(--card)] px-3 py-1 text-[12px] font-semibold text-[var(--muted)]">{sep}</span></div>}
            <div className="relative flex gap-3 pb-1 pl-1">
              <span aria-hidden className="absolute bottom-0 left-[20px] top-10 w-px bg-[var(--line)]" />
              <Icon a={a} />
              <div className="group/item relative min-w-0 flex-1 rounded-xl px-2 py-1.5 text-[13px] transition hover:bg-[var(--bg)]/70">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 leading-snug"><b>{a.who ?? "eszy"}</b><DeactivatedTag id={a.who_id ?? a.created_by} /> <Headline a={a} taskView={taskView} /></span>
                  <span className="flex shrink-0 items-center gap-2 pt-0.5 text-[12px] text-[var(--muted)] tabnum">{time(a.at)}
                    {a.kind === "comment" && canDel(a) && <button aria-label="Delete comment" onClick={() => onDelete!(a)} className="hover:text-[#9c3a19]"><Trash2 className="size-3.5" /></button>}
                  </span>
                </div>
                <Body a={a} compact={compact} taskView={taskView} names={names} />
                {extras(a)}
              </div>
            </div>
          </Fragment>
        );
      })}
      {!chat && !compact && all.length > shown && <div className="flex justify-center pt-2"><Button variant="secondary" size="sm" onClick={() => setShown((n) => n + 30)}>Show more ({all.length - shown} older)</Button></div>}
    </div>
  );
}
function Icon({ a }: { a: any }) {
  const [I, tone] = a.kind === "sheet"
    ? a.action === "approved" ? [CheckCircle2, "bg-[#e3f3ea] text-[#1c6b3f]"] : a.action === "rejected" ? [Undo2, "bg-[#fbe9e2] text-[#9c3a19]"] : [Send, "bg-[#e8f0fb] text-[#2a5db0]"]
    : a.kind === "comment" ? [MessageSquare, "bg-[var(--brand-soft)] text-[var(--brand)]"]
      : a.kind === "event" ? (a.icon === "payment" ? [Wallet, "bg-[#e3f3ea] text-[#1c6b3f]"] : a.icon === "invoice" ? [Receipt, "bg-[#eef0fd] text-[#4338ca]"] : [Briefcase, "bg-[#e8f0fb] text-[#2a5db0]"])
      : a.kind === "call" ? [PhoneCall, a.action === "converted" ? "bg-[#e3f3ea] text-[#1c6b3f]" : a.action === "not_interested" ? "bg-[#fbe9e2] text-[#9c3a19]" : "bg-[#e8f0fb] text-[#2a5db0]"]
      : a.action === "project.team" ? [Users, "bg-[#f1ecfb] text-[#5b3fb0]"] : a.action?.startsWith("task.") ? [ListTodo, "bg-[#fdf3e1] text-[#8a5a00]"]
        : a.action === "project.stage" ? [MoveRight, "bg-[#fdf3e1] text-[#8a5a00]"] : a.action?.startsWith("file") || a.action === "link.add" ? [Paperclip, "bg-black/5 text-[var(--text)]"] : [CircleDot, "bg-black/5 text-[var(--muted)]"];
  return <span className={cx("relative z-[1] mt-1 grid size-8 shrink-0 place-items-center rounded-full ring-4 ring-[var(--card)]", tone)}><I className="size-4" /></span>;
}
function Headline({ a, taskView }: { a: any; taskView?: boolean }) {
  if (a.kind === "sheet") {
    if (a.action === "submitted") return <span className="text-[var(--muted)]">filled the sheet for {fmtDate(a.date)} with <b className="text-[var(--text)] tabnum">{hrs(a.minutes)}</b> {taskView ? "on this task" : "here"}</span>;
    return <span className="text-[var(--muted)]">{a.action === "approved" ? "approved" : "sent back"} <b className="text-[var(--text)]">{a.for}</b><DeactivatedTag id={a.user_id} />’s sheet for {fmtDate(a.date)} ({hrs(a.minutes)})</span>;
  }
  if (a.kind === "event") return (
    <span className="text-[var(--muted)]">{a.verb} <Link to={a.link} className="font-semibold text-[var(--text)] hover:text-[var(--brand)] hover:underline">{a.target}</Link>
      {a.amount_minor != null && <> · <b className="text-[var(--text)] tabnum">{formatMoney(Number(a.amount_minor), a.currency)}</b></>}
      {a.state && a.icon === "invoice" && a.state !== "unpaid" && <> · {a.state.replace(/_/g, " ")}</>}</span>
  );
  if (a.kind === "call") return <span className="text-[var(--muted)]">logged a call: <b className="text-[var(--text)]">{CALL_WORD[a.action] ?? String(a.action).replace(/_/g, " ")}</b>{a.next_follow_up_at ? <> · follow up {fmtDate(a.next_follow_up_at)}</> : null}</span>;
  if (a.kind === "comment") return <span className="text-[var(--muted)]">{a.task && !taskView ? <>commented on <b className="text-[var(--text)]">{a.task}</b></> : "commented"}</span>;
  const d = a.data ?? {};
  if (a.action === "project.stage" && d.changes?.stage) return <span className="text-[var(--muted)]">moved the project from <b className="text-[var(--text)]">{val(d.changes.stage[0])}</b> to <b className="text-[var(--text)]">{val(d.changes.stage[1])}</b></span>;
  if (a.action === "project.handover") return <span className="text-[var(--muted)]">handed the {d.role ?? "lead"} role from <b className="text-[var(--text)]">{d.from ?? "someone"}</b> to <b className="text-[var(--text)]">{d.to ?? "someone"}</b></span>;
  if (a.action === "project.task_budget" && d.to != null) return <span className="text-[var(--muted)]">{d.from ? <>changed the project's task hours from <b className="text-[var(--text)] tabnum">{hrs(d.from)}</b> to</> : "set the project's task hours to"} <b className="text-[var(--text)] tabnum">{hrs(d.to)}</b>{d.reason ? <> · {d.reason}</> : null}</span>;
  if (a.action === "entry.update") return <span className="text-[var(--muted)]">changed <b className="text-[var(--text)]">{d.person ?? "someone"}</b>’s sheet entry for {fmtDate(d.date)}</span>;
  if (a.action === "task.create") return <span className="text-[var(--muted)]">added the task <b className="text-[var(--text)]">{d.title}</b></span>;
  if (a.action === "task.update") return <span className="text-[var(--muted)]">updated <b className="text-[var(--text)]">{d.title}</b></span>;
  if ((a.action === "file.add" || a.action === "link.add" || a.action === "file.remove") && d.name) return <span className="text-[var(--muted)]">{CHANGE_LABEL[a.action]} <b className="text-[var(--text)]">{d.name}</b></span>;
  return <span className="text-[var(--muted)]">{CHANGE_LABEL[a.action] ?? (a.entity ? phrase(a) : phrase({ ...a, entity_name: "x" }))}</span>;
}
function Body({ a, compact, taskView, names }: { a: any; compact?: boolean; taskView?: boolean; names?: string[] }) {
  if (a.kind === "comment") return <RichText className="mt-1" text={a.body} mentions={names} />;
  if (a.kind === "call") return a.body ? <RichText className="mt-1 rounded-lg border-l-2 border-[#2a5db0]/30 bg-[var(--bg)]/70 px-3 py-1.5" text={a.body} /> : null;
  if (a.kind === "sheet" && a.action === "submitted" && a.entries?.length) {
    const list = compact ? a.entries.slice(0, 2) : a.entries;
    return (
      <ul className="mt-2 grid gap-1.5">
        {list.map((e: any) => (
          <li key={e.id} className="rounded-lg border-l-2 border-[var(--brand-2)]/40 bg-[var(--bg)]/70 px-3 py-1.5 text-[13px]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-[var(--muted)]">
              <b className="text-[var(--text)] tabnum">{hrs(e.minutes)}</b>
              {e.task && !taskView && <span className="inline-flex items-center gap-1"><ListTodo className="size-3" />{e.task}</span>}
              {(e.activity || e.category) && <span>{e.activity ?? ({ billable: "Billable", inhouse: "In-house", no_work: "No work" } as any)[e.category]}</span>}
              {e.offline && <Pill status="amber">Offline</Pill>}
            </div>
            {e.description ? <RichText className="mt-0.5" text={e.description} /> : <p className="mt-0.5 italic text-[var(--muted)]">No notes written</p>}
          </li>
        ))}
        {compact && a.entries.length > 2 && <li className="text-[12.5px] text-[var(--muted)]">+{a.entries.length - 2} more</li>}
      </ul>
    );
  }
  const d = a.data ?? {};
  if (a.action === "project.team") {
    return (
      <ul className="mt-1 grid gap-0.5 text-[13px]">
        {d.lead && <li>{d.lead[1] ? <><b>{d.lead[1]}</b> is now the Project Lead{d.lead[0] ? <span className="text-[var(--muted)]"> (was {d.lead[0]})</span> : null}</> : <>Removed <b>{d.lead[0]}</b> as Project Lead</>}</li>}
        {(d.added ?? []).map((x: any) => <li key={`a${x.name}`}>Added <b>{x.name}</b> as {x.role}</li>)}
        {(d.changed ?? []).map((x: any) => <li key={`c${x.name}`}><b>{x.name}</b> is now {x.role}</li>)}
        {(d.removed ?? []).map((x: string) => <li key={`r${x}`} className="text-[var(--muted)]">Removed <b className="text-[var(--text)]">{x}</b></li>)}
      </ul>
    );
  }
  if (d.changes && a.action !== "project.stage") {
    const long = (v: unknown) => typeof v === "string" && v.length > 60;
    return (
      <ul className="mt-1 text-[13px]">
        {Object.entries(d.changes).slice(0, 6).map(([k, v]: any) => k === "onboarding" ? (
          // The checklist is saved as {item: true}; show which items were ticked or unticked, by name.
          <Fragment key={k}>{checklistDiff(v[0], v[1]).map(([label, on]) => (
            <li key={label} className="flex items-center gap-1.5">{on ? <CheckCircle2 className="size-3.5 text-[#1c7a4f]" /> : <Undo2 className="size-3.5 text-[var(--muted)]" />}<span className={on ? "" : "text-[var(--muted)]"}>{label}</span><span className="text-[var(--muted)]">{on ? "done" : "unticked"}</span></li>
          ))}</Fragment>
        ) : (
          <li key={k}>
            <span className="text-[var(--muted)]">{FIELD[k] ?? k.replace(/_/g, " ")}:</span>{" "}
            {k === "assignee" ? <b>{val(v[1])}</b> : k === "minutes" ? <>{hrs(Number(v[0]))} → <b>{hrs(Number(v[1]))}</b></> : long(v[0]) || long(v[1]) ? <span>updated</span> : <>{val(v[0])} → <b>{val(v[1])}</b></>}
          </li>
        ))}
      </ul>
    );
  }
  return null;
}

/** Activity tab: the feed with filters and a comment box. */
export function ProjectActivityFeed({ project: p, taskId, compact, limit }: { project: any; taskId?: string; compact?: boolean; limit?: number }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<"all" | "sheets" | "comments" | "changes">("all");
  const [comment, setComment] = useState("");
  const [about, setAbout] = useState(taskId ?? "");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<any>(null);
  // Replying to a sheet or change tags the person it's about, so it reaches their Inbox.
  const startReply = (a: any) => { setReplyTo(a); if (a.tag) { setComment(`@${a.tag.name} `); setMentionIds([a.tag.id]); } };
  const act = useAction();
  const [range, setRange] = useState<Range>(ANY_RANGE);
  const [person, setPerson] = useState<string | null>(null);
  const filters = { ...(taskId ? { taskId } : {}), ...(limit ? { limit: String(limit) } : {}), ...(range.from ? { from: range.from, to: range.to } : {}), ...(person ? { userId: person } : {}) };
  const key = ["activity", p.id, taskId ?? null, limit ?? null, range.from, range.to, person];
  const q = useQuery({ queryKey: key, queryFn: () => get<any[]>(`/projects/${p.id}/activity?${new URLSearchParams(filters)}`), placeholderData: (prev: any) => prev });
  const items = useMemo(() => (q.data ?? []).filter((a) => kind === "all" || (kind === "sheets" ? a.kind === "sheet" : kind === "comments" ? a.kind === "comment" : a.kind === "change")), [q.data, kind]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["activity", p.id] }); qc.invalidateQueries({ queryKey: ["project", p.id] }); };
  const scroller = useStickToBottom([items.length, items[0]?.id, kind]);
  if (compact) return q.isLoading ? <Spinner /> : <ActivityFeed items={(q.data ?? []).slice(0, limit ?? 8)} compact />;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2 rounded-xl border border-[var(--line)] bg-[var(--card)] p-3">
        {replyTo && <ReplyingTo a={replyTo} onCancel={() => setReplyTo(null)} />}
        <div className="rounded-xl border border-[var(--line)] px-3 py-2 focus-within:border-[var(--brand)]/50"><MentionBox projectId={p.id} value={comment} onChange={setComment} onMention={(id) => setMentionIds((m) => [...m, id])} placeholder="Write a comment. Type @ to mention someone" className="min-h-14" /></div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!taskId ? (
            <AboutPicker value={about} onChange={setAbout} tasks={p.tasks} />
          ) : <span />}
          <Button size="sm" busy={!!act.busy} disabled={!comment.trim()} onClick={async () => { if (await act.run(() => post(`/projects/${p.id}/comments`, { body: replyTo?.quote ? `> ${replyTo.quote}\n\n${comment}` : comment, taskId: about || null, parentId: replyTo?.kind === "comment" ? replyTo.id : null, mentionIds }), "Comment posted")) { setComment(""); setMentionIds([]); setReplyTo(null); refresh(); } }}><MessageSquare />{replyTo ? "Reply" : "Comment"}</Button>
        </div>
        <ErrorNote error={act.err} />
      </div>
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)]">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-4 py-3">
          <Segmented<"all" | "sheets" | "comments" | "changes"> value={kind} onChange={setKind} options={[{ id: "all", label: "Everything" }, { id: "sheets", label: "Sheets" }, { id: "comments", label: "Comments" }, { id: "changes", label: "Changes" }]} />
          <DateRange value={range} onChange={setRange} allowAll />
          <div className="w-52"><Combobox value={person} onChange={setPerson} options={p.members.map((m: any) => ({ value: m.id, label: m.name }))} placeholder="Anyone" /></div>
          {(range.from || person) && <button type="button" onClick={() => { setRange(ANY_RANGE); setPerson(null); }} className="text-[12.5px] font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]">Clear filters</button>}
          <span className="ml-auto text-[12.5px] text-[var(--muted)] tabnum">{items.length} {items.length === 1 ? "item" : "items"}</span>
        </div>
        <div className={cx("p-4", !compact && "max-h-[calc(100vh-13rem)] min-h-64 overflow-y-auto scrollbar-thin")}>{q.isLoading ? <Spinner /> : <ActivityFeed items={items} taskView={!!taskId} projectId={p.id} onReply={startReply} onChanged={refresh} onDelete={async (a) => { await del(`/comments/${a.id}`); refresh(); }} />}</div>
      </div>
    </div>
  );
}

function ReplyingTo({ a, onCancel }: { a: any; onCancel: () => void }) {
  return (
    <div className="mb-1.5 flex items-center gap-2 rounded-lg bg-[var(--brand-soft)] px-2.5 py-1.5 text-[12px]">
      <span className="min-w-0 flex-1 truncate">{a.quote ? <>Replying to <span className="text-[var(--muted)]">{a.quote}</span></> : <>Replying to <b>{a.who}</b>: <span className="text-[var(--muted)]">{plainText(a.body).slice(0, 80)}</span></>}</span>
      <button type="button" onClick={onCancel} aria-label="Cancel reply" className="rounded p-0.5 hover:bg-black/5"><X className="size-3.5" /></button>
    </div>
  );
}

/**
 * The ClickUp-style panel beside a project: everything that happened (comments, sheets, changes), newest at the
 * bottom like a chat, with the comment box pinned underneath.
 */
export function ProjectCommentsPanel({ project: p }: { project: any }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<"all" | "comments" | "sheets" | "changes">("all");
  const [comment, setComment] = useState("");
  const [about, setAbout] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<any>(null);
  // Replying to a sheet or change tags the person it's about, so it reaches their Inbox.
  const startReply = (a: any) => { setReplyTo(a); if (a.tag) { setComment(`@${a.tag.name} `); setMentionIds([a.tag.id]); } };
  const act = useAction();
  const [range, setRange] = useState<Range>(ANY_RANGE);
  const dates = range.from ? `&from=${range.from}&to=${range.to}` : "";
  const q = useQuery({ queryKey: ["activity", p.id, about || null, about || range.from ? 500 : 200, range.from, range.to], queryFn: () => get<any[]>(`/projects/${p.id}/activity?limit=${about || range.from ? 500 : 200}${about ? `&taskId=${about}` : ""}${dates}`), placeholderData: (prev: any) => prev });
  // Picking a task in "About" narrows the panel to that task: its comments, and the sheet entries people logged on
  // it (hours, date and what they wrote), so the task's whole story is in one place.
  const task = about ? p.tasks.find((t: any) => t.id === about) : null;
  const scoped = useMemo(() => {
    const all = q.data ?? [];
    if (!about) return all;
    return all.flatMap((a: any) => {
      if (a.kind === "comment") return a.task_id === about ? [a] : [];
      if (a.kind === "change") return a.data?.taskId === about ? [a] : [];
      if (a.kind === "sheet" && a.action === "submitted") {
        const entries = (a.entries ?? []).filter((e: any) => e.task_id === about);
        return entries.length ? [{ ...a, entries, minutes: entries.reduce((m: number, e: any) => m + e.minutes, 0) }] : [];
      }
      return [];
    });
  }, [q.data, about]);
  const taskLog = useMemo(() => {
    const e = scoped.filter((a: any) => a.kind === "sheet").flatMap((a: any) => a.entries ?? []);
    return { minutes: e.reduce((m: number, x: any) => m + x.minutes, 0), entries: e.length, people: new Set(scoped.filter((a: any) => a.kind === "sheet").map((a: any) => a.user_id)).size };
  }, [scoped]);
  // Comments: only the conversation (comments, replies, @mentions). Sheets: the sheets people filled here, with each
  // entry's hours and notes (for the picked task only, when one is picked). Changes: everything that happened, in one
  // line each: who filled a sheet, who approved it or sent it back, entry edits, and changes to the project and tasks.
  const items = useMemo(() => scoped.flatMap((a: any) => {
    if (kind === "all") return [a];
    if (kind === "comments") return a.kind === "comment" ? [a] : [];
    if (kind === "sheets") return a.kind === "sheet" && a.action === "submitted" ? [a] : [];
    if (a.kind === "change") return [a];
    if (a.kind === "sheet") return [a.action === "submitted" ? { ...a, entries: undefined } : a];
    return [];
  }), [scoped, kind]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["activity", p.id] }); qc.invalidateQueries({ queryKey: ["project", p.id] }); };
  const scroller = useStickToBottom([items.length, items[0]?.id, kind, about]);
  const send = async () => {
    if (comment.trim() && await act.run(() => post(`/projects/${p.id}/comments`, { body: replyTo?.quote ? `> ${replyTo.quote}\n\n${comment}` : comment, taskId: about || null, parentId: replyTo?.kind === "comment" ? replyTo.id : null, mentionIds }), replyTo ? "Reply posted" : "Comment posted")) {
      setComment(""); setMentionIds([]); setReplyTo(null); refresh();
    }
  };
  return (
    <aside className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] xl:sticky xl:top-20 xl:h-[calc(100vh-8.5rem)]">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
        <h2 className="text-[13.5px] font-bold">Activity <span className="ml-1 text-[12.5px] font-normal text-[var(--muted)]">Created {new Date(p.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span></h2>
        <span className="text-[12px] text-[var(--muted)] tabnum">{items.length}</span>
      </header>
      <div className="border-b border-[var(--line)] px-3 py-2">
        <Segmented<"all" | "comments" | "sheets" | "changes"> value={kind} onChange={setKind} options={[{ id: "all", label: "All" }, { id: "comments", label: "Comments" }, { id: "sheets", label: "Sheets" }, { id: "changes", label: "Changes" }]} />
        <div className="mt-2 flex items-center gap-2">
          <DateRange value={range} onChange={setRange} allowAll />
          {range.from && <button type="button" onClick={() => setRange(ANY_RANGE)} className="text-[12px] font-semibold text-[var(--brand)] hover:underline dark:text-[var(--accent)]">Clear</button>}
        </div>
      </div>
      {task && (
        <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--brand-soft)]/50 px-4 py-2 text-[12.5px]">
          <ListTodo className="size-4 shrink-0 text-[var(--brand)]" />
          <span className="min-w-0 flex-1"><b className="block truncate">{task.title}</b><span className="text-[var(--muted)]">{hrs(taskLog.minutes)} logged in {taskLog.entries} {taskLog.entries === 1 ? "entry" : "entries"}{taskLog.people ? ` by ${taskLog.people} ${taskLog.people === 1 ? "person" : "people"}` : ""}</span></span>
          <button type="button" onClick={() => setAbout("")} className="shrink-0 rounded-md px-2 py-1 font-semibold text-[var(--brand)] hover:bg-[var(--card)] dark:text-white">Whole project</button>
        </div>
      )}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 scrollbar-thin">
        {q.isLoading ? <Spinner /> : items.length ? <ActivityFeed chat items={items} projectId={p.id} onReply={startReply} onChanged={refresh} onDelete={async (a) => { await del(`/comments/${a.id}`); refresh(); }} /> : <p className="py-8 text-center text-[13px] text-[var(--muted)]">{
          kind === "comments" ? (task ? `No comments on "${task.title}" yet. Ask for an update below, or type @ to tag someone.` : "No comments yet. Ask for an update below, or type @ to tag someone.")
            : kind === "sheets" ? (task ? `Nobody has logged hours on "${task.title}" yet.` : "No sheets filled on this project yet.")
              : task ? `Nothing on "${task.title}" yet.` : "Nothing here yet."}</p>}
      </div>
      <div className="border-t border-[var(--line)] bg-[var(--bg)]/40 p-3">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-2 focus-within:border-[var(--brand)]/50">
          {replyTo && <ReplyingTo a={replyTo} onCancel={() => setReplyTo(null)} />}
          <MentionBox projectId={p.id} value={comment} onChange={setComment} onMention={(id) => setMentionIds((m) => [...m, id])} onSubmit={send} autoFocus={!!replyTo} key={replyTo?.id ?? "new"}
            placeholder={replyTo ? `Reply to ${replyTo.who}…` : "Write a comment. Type @ to mention someone"} className="min-h-14 p-1" />
          <div className="mt-1 flex items-center justify-between gap-2">
            {replyTo ? <span className="text-[12px] text-[var(--muted)]">Ctrl+Enter to send</span> : <AboutPicker value={about} onChange={setAbout} tasks={p.tasks} />}
            <Button size="sm" busy={!!act.busy} disabled={!comment.trim()} onClick={send}><Send />{replyTo ? "Reply" : "Comment"}</Button>
          </div>
        </div>
        <ErrorNote error={act.err} />
      </div>
    </aside>
  );
}

/** Keeps a chat-style list scrolled to the newest message at the bottom when it loads or something new arrives. */
function useStickToBottom(deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

/** One row of a ClickUp-style property list: a coloured icon, the label, then the value. */
export function PropRow({ icon, label, color, children }: { icon: ReactNode; label: string; color: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[140px_minmax(0,1fr)] items-center gap-2 py-[5px]">
      <span className="flex items-center gap-2 whitespace-nowrap text-[13px] text-[var(--muted)]">
        <span className="grid size-6 shrink-0 place-items-center rounded-md [&>svg]:size-3.5" style={{ background: `${color}1a`, color }}>{icon}</span>{label}
      </span>
      <div className="min-w-0 truncate text-[13px]">{children ?? <span className="text-[var(--muted)]">—</span>}</div>
    </div>
  );
}

/** The top of a record page (client, lead): back link, a coloured badge, the name, what it is, and buttons. */
export function RecordHeader({ back, name, tone, meta, actions }: { back: { to: string; label: string }; name: string; tone?: string; meta?: ReactNode; actions?: ReactNode }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  return (
    <>
      <Link to={back.to} className="mb-3 inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--text)]"><ArrowLeft className="size-3.5" />{back.label}</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl text-[15px] font-bold text-white" style={{ background: tone ?? toneFor(name) }}>{letters}</span>
          <div className="min-w-0">
            <h1 className="truncate text-[20px] font-bold leading-tight tracking-[-0.02em]" title={name}>{name}</h1>
            {meta && <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-[var(--muted)]">{meta}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </>
  );
}

/**
 * The same activity panel as on a project, for a client or a lead: comments with @mentions, replies and reactions,
 * calls (leads), and every change. Sits on the right of the page, like ClickUp's.
 */
export function RecordActivityPanel({ base, created, kinds }: { base: string; created?: string; kinds: [string, string][] }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState("all");
  const [comment, setComment] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<any>(null);
  // Replying to a sheet or change tags the person it's about, so it reaches their Inbox.
  const startReply = (a: any) => { setReplyTo(a); if (a.tag) { setComment(`@${a.tag.name} `); setMentionIds([a.tag.id]); } };
  const act = useAction();
  const q = useQuery({ queryKey: ["record-activity", base], queryFn: () => get<any[]>(`${base}/activity`) });
  const items = useMemo(() => (q.data ?? []).filter((a) => kind === "all" || a.kind === kind), [q.data, kind]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["record-activity", base] });
  const scroller = useStickToBottom([items.length, items[0]?.id, kind]);
  const send = async () => {
    if (comment.trim() && await act.run(() => post(`${base}/comments`, { body: replyTo?.quote ? `> ${replyTo.quote}\n\n${comment}` : comment, parentId: replyTo?.kind === "comment" ? replyTo.id : null, mentionIds }), replyTo ? "Reply posted" : "Comment posted")) {
      setComment(""); setMentionIds([]); setReplyTo(null); refresh();
    }
  };
  return (
    <aside className="flex flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] xl:sticky xl:top-20 xl:max-h-[calc(100vh-8.5rem)]">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
        <h2 className="text-[13.5px] font-bold">Activity {created && <span className="ml-1 text-[12.5px] font-normal text-[var(--muted)]">Created {new Date(created).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>}</h2>
        <span className="text-[12px] text-[var(--muted)] tabnum">{items.length}</span>
      </header>
      <div className="border-b border-[var(--line)] px-3 py-2">
        <Segmented<string> value={kind} onChange={setKind} options={[{ id: "all", label: "All" }, ...kinds.map(([id, label]) => ({ id, label }))]} />
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 scrollbar-thin">
        {q.isLoading ? <Spinner /> : items.length ? <ActivityFeed chat items={items} projectId={null} onReply={startReply} onChanged={refresh} onDelete={async (a) => { await del(`/comments/${a.id}`); refresh(); }} /> : <div className="py-6 text-center"><MessageSquare className="mx-auto mb-2 size-6 text-[var(--muted)] opacity-50" /><p className="text-[13px] font-semibold">No activity yet</p><p className="mt-0.5 text-[12.5px] text-[var(--muted)]">Projects, invoices, payments, changes and comments show up here. Start the conversation below.</p></div>}
      </div>
      <div className="border-t border-[var(--line)] bg-[var(--bg)]/40 p-3">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-2 focus-within:border-[var(--brand)]/50">
          {replyTo && <ReplyingTo a={replyTo} onCancel={() => setReplyTo(null)} />}
          <MentionBox projectId={null} value={comment} onChange={setComment} onMention={(id) => setMentionIds((m) => [...m, id])} onSubmit={send} autoFocus={!!replyTo} key={replyTo?.id ?? "new"}
            placeholder={replyTo ? `Reply to ${replyTo.who}…` : "Write a comment. Type @ to mention someone"} className="min-h-14 p-1" />
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--muted)]">Ctrl+Enter to send</span>
            <Button size="sm" busy={!!act.busy} disabled={!comment.trim()} onClick={send}><Send />{replyTo ? "Reply" : "Comment"}</Button>
          </div>
        </div>
        <ErrorNote error={act.err} />
      </div>
    </aside>
  );
}

// ------------------------------------------------------------------------------------------------ stages
export function StageSelect({ project: p, onChange, disabled }: { project: any; onChange: () => void; disabled?: boolean }) {
  const stages = useList("project-stages");
  const act = useAction();
  const list = (stages.data ?? []).filter((s) => s.active || s.id === p.stage_id);
  // Same colour as the stage's column on the board.
  const i = (stages.data ?? []).filter((s) => s.active).findIndex((s) => s.id === p.stage_id);
  return (
    <PillSelect label="Stage" value={p.stage_id ?? ""} tone={i >= 0 ? STAGE_TONES[i % STAGE_TONES.length] : "#64748b"} disabled={disabled || !list.length}
      options={[...(!p.stage_id ? [["", "No stage"] as [string, string]] : []), ...list.map((s) => [s.id, s.name] as [string, string])]}
      onChange={async (v) => { if (v && await act.run(() => put(`/projects/${p.id}/stage`, { stageId: v }), "Stage changed")) onChange(); }} />
  );
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Projects as a board, one column per stage. Drag a card to another column or position; the change is saved straight away. */
/** Column colours in stage order, like ClickUp's status colours. */
export const STAGE_TONES = ["#0f9d8a", "#ea580c", "#7c3aed", "#0d9488", "#dc2626", "#2563eb", "#ca8a04", "#db2777", "#16a34a", "#64748b"];
/** A small coloured tag; the colour comes from the text, so the same tag always looks the same. */
export function Chip({ text, tone, big }: { text: string; tone?: string; big?: boolean }) {
  const c = tone ?? toneFor(text);
  return <span className={cx("shrink-0 truncate rounded-full font-medium text-white", big ? "max-w-[180px] px-2.5 py-0.5 text-[12px] leading-[18px]" : "max-w-[110px] px-1.5 py-px text-[11px] leading-[16px]")} style={{ background: c }} title={text}>{text}</span>;
}

/** A pill-shaped dropdown filled with the choice's colour, like ClickUp's status button. */
export function PillSelect({ value, tone, options, onChange, label, disabled }: { value: string; tone: string; options: [string, string][]; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  return (
    <span className="relative inline-flex max-w-full items-center">
      {/* Colour, size and weight are set inline: the page-wide "select inherits its font and colour" rule would win over classes. */}
      <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        className="h-7 max-w-full cursor-pointer appearance-none truncate rounded-full pl-6 pr-7 uppercase tracking-[.04em] shadow-[inset_0_-1px_0_rgba(0,0,0,.12),0_1px_2px_rgba(0,0,0,.08)] outline-none transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-offset-1 disabled:cursor-default disabled:hover:brightness-100"
        style={{ background: tone, color: "#fff", fontSize: 11.5, fontWeight: 700, lineHeight: "28px" }}>
        {options.map(([v, l]) => <option key={v} value={v} className="bg-[var(--card)] normal-case text-[var(--text)]">{l}</option>)}
      </select>
      <span className="pointer-events-none absolute left-2 size-2.5 rounded-full border-2 border-white/90" />
      <ChevronDown className="pointer-events-none absolute right-1.5 size-3.5 text-white" />
    </span>
  );
}

export function ProjectBoard({ projects, canMove, onMoved, canAdd = false }: { projects: any[]; canMove: (p: any) => boolean; onMoved: () => void; canAdd?: boolean }) {
  const stages = useList("project-stages");
  const nav = useNavigate();
  const toast = useToast();
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<{ stage: string; index: number } | null>(null);
  const [local, setLocal] = useState<Record<string, { stage: string; pos: number }>>({});
  // Big companies have thousands of projects in a stage: draw 40 per column and add more on request.
  const [shown, setShown] = useState<Record<string, number>>({});
  const [folded, setFolded] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem("eszy.board.folded") ?? "{}"); } catch { return {}; } });
  const cols = (stages.data ?? []).filter((s) => s.active);
  if (stages.isLoading) return <Spinner page />;
  if (!cols.length) return <Empty title="No stages yet">Add stages under Settings → Masters and onboarding → Project stages.</Empty>;
  const where = (p: any) => local[p.id] ?? { stage: p.stage_id ?? cols[0].id, pos: p.stage_position ?? 0 };
  const inCol = (sid: string) => projects.filter((p) => where(p).stage === sid).sort((a, b) => where(a).pos - where(b).pos);
  const drop = async (sid: string, index: number) => {
    const p = projects.find((x) => x.id === dragId);
    setDragId(null); setOver(null);
    if (!p) return;
    const from = where(p);
    if (from.stage === sid && inCol(sid).findIndex((x) => x.id === p.id) === index) return;
    setLocal((m) => ({ ...m, [p.id]: { stage: sid, pos: index - 0.5 } }));
    try { await put(`/projects/${p.id}/stage`, { stageId: sid, position: index }); onMoved(); }
    catch (e: any) { toast(e?.message ?? "Couldn't move it", "err"); setLocal((m) => { const n = { ...m }; delete n[p.id]; return n; }); }
  };
  const toggle = (sid: string) => setFolded((f) => { const n = { ...f, [sid]: !f[sid] }; try { localStorage.setItem("eszy.board.folded", JSON.stringify(n)); } catch { /* storage off */ } return n; });
  return (
    <div className="-mx-1 overflow-x-auto pb-3">
      <div className="flex min-w-full items-start gap-3 px-1">
        {cols.map((c, ci) => {
          const all = inCol(c.id);
          const limit = shown[c.id] ?? 40;
          const list = all.slice(0, limit);
          const tone = STAGE_TONES[ci % STAGE_TONES.length];
          if (folded[c.id]) {
            // Folded column: a thin strip with the stage name running down it, like ClickUp.
            return (
              <button key={c.id} type="button" onClick={() => toggle(c.id)} title={`Show ${c.name}`}
                onDragOver={(e) => { if (dragId) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); drop(c.id, all.length); }}
                className="mx-1 flex min-h-[260px] w-11 shrink-0 flex-col items-center gap-2 self-stretch rounded-xl bg-black/[.03] py-2.5 hover:bg-black/[.06] dark:bg-white/[.04] dark:hover:bg-white/[.08]">
                <span className="rounded-md px-1 py-2 text-[11.5px] font-bold uppercase tracking-[.04em] text-white [writing-mode:vertical-rl]" style={{ background: tone }}>{c.name}</span>
                <span className="text-[12px] font-bold tabnum [writing-mode:vertical-rl]" style={{ color: tone }}>{all.length.toLocaleString()}</span>
              </button>
            );
          }
          return (
            <section key={c.id} className={cx("flex max-w-[340px] flex-1 basis-0 flex-col rounded-xl", all.length ? "min-w-[216px]" : "min-w-[168px]", over?.stage === c.id && "bg-[var(--brand)]/[.06] ring-2 ring-[var(--brand)]/30")}
              onDragOver={(e) => { if (!dragId) return; e.preventDefault(); if (!list.length || over?.stage !== c.id) setOver({ stage: c.id, index: list.length }); }}
              onDrop={(e) => { e.preventDefault(); drop(c.id, over?.stage === c.id ? over!.index : list.length); }}>
              <header className="group flex items-center gap-2 px-1.5 pb-2.5 pt-1">
                <span className="inline-flex min-w-0 max-w-[calc(100%-3.25rem)] items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-bold uppercase tracking-[.03em] text-white" style={{ background: tone }}>
                  <span className="size-2.5 shrink-0 rounded-full border-2 border-white/90" /><span className="truncate">{c.name}</span>
                </span>
                <span className="text-[13px] font-bold tabnum" style={{ color: tone }}>{all.length.toLocaleString()}</span>
                <button type="button" onClick={() => toggle(c.id)} aria-label={`Fold ${c.name}`} title="Fold column"
                  className="ml-auto grid size-7 place-items-center rounded-md text-[var(--muted)] opacity-0 transition hover:bg-black/5 group-hover:opacity-100 dark:hover:bg-white/10"><ChevronsLeft className="size-4" /></button>
              </header>
              <div className="grid max-h-[calc(100vh-300px)] grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto px-0.5 pb-2">
                {list.map((p, i) => {
                  const movable = canMove(p);
                  const people = [...(p.pms ?? []), ...(p.tls ?? [])];
                  const chips = [p.source_name, p.account_name].filter(Boolean) as string[];
                  return (
                    <Fragment key={p.id}>
                      {over?.stage === c.id && over?.index === i && dragId && dragId !== p.id && <div className="h-1 rounded" style={{ background: tone }} />}
                      <article draggable={movable} onDragStart={(e) => { setDragId(p.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDragId(null); setOver(null); }}
                        onDragOver={(e) => { if (!dragId) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setOver({ stage: c.id, index: e.clientY < r.top + r.height / 2 ? i : i + 1 }); }}
                        onClick={() => nav(`/projects/${p.id}`)}
                        className={cx("min-w-0 cursor-pointer rounded-lg border border-[var(--line)] bg-[var(--card)] px-2.5 py-2 shadow-[0_1px_2px_rgba(16,24,40,.05)] transition hover:border-[var(--brand)]/40 hover:shadow-[0_4px_12px_-4px_rgba(16,24,40,.16)]", movable && "active:cursor-grabbing", dragId === p.id && "opacity-40")}>
                        <h4 className="line-clamp-2 text-[13px] font-medium leading-snug" title={p.name}>{p.name}</h4>
                        <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
                          {people.length > 0 && (
                            <span className="flex shrink-0 -space-x-1.5">
                              {people.slice(0, 3).map((u: any) => <span key={u.id} title={u.name} className="rounded-full ring-2 ring-[var(--card)]"><Avatar id={u.id} name={u.name} size={22} /></span>)}
                              {people.length > 3 && <span className="grid size-[22px] place-items-center rounded-full bg-[var(--bg)] text-[9.5px] font-bold ring-2 ring-[var(--card)]">+{people.length - 3}</span>}
                            </span>
                          )}
                          <span className="flex h-[18px] min-w-0 flex-1 flex-wrap gap-1 overflow-hidden">
                            <Chip text={p.is_internal ? "internal" : p.type === "fixed" ? "fixed" : p.type === "retainer" ? "retainer" : "hourly"} />
                            {chips[0] && <Chip text={chips[0]} />}
                            {p.status !== "active" && <Chip text={p.status.replace(/_/g, " ")} tone="#b45309" />}
                          </span>
                          <span className="shrink-0 text-[12px] font-semibold tabnum">{hrs(p.logged_minutes)}</span>
                        </div>
                      </article>
                    </Fragment>
                  );
                })}
                {over?.stage === c.id && over?.index === list.length && dragId && <div className="h-1 rounded" style={{ background: tone }} />}
                {all.length > limit && (
                  <button type="button" onClick={() => setShown((m) => ({ ...m, [c.id]: limit + 40 }))}
                    className="rounded-lg py-2 text-[12.5px] font-semibold text-[var(--muted)] hover:bg-black/[.04] hover:text-[var(--text)] dark:hover:bg-white/5">
                    Show 40 more · {(all.length - limit).toLocaleString()} left
                  </button>
                )}
                {!list.length && <p className="rounded-lg border border-dashed border-[var(--line)] px-3 py-5 text-center text-[12.5px] text-[var(--muted)]">Drop a project here</p>}
                {canAdd && <Link to="/projects/new" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-[var(--muted)] hover:bg-black/[.04] hover:text-[var(--text)] dark:hover:bg-white/5"><Plus className="size-4" />Add project</Link>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
