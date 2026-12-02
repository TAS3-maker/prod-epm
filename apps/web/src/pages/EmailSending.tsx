import { useState } from "react";
import { CheckCircle2, Mail, Server } from "lucide-react";
import { post } from "../lib/api";
import { Button, Card, ErrorNote, Field, Input, Select, cx, useToast } from "../components/ui";

/** Common providers: picking one fills the server and port. */
const PRESETS: { id: string; label: string; host: string; port: number; security: "starttls" | "ssl"; hint: string }[] = [
  { id: "gmail", label: "Gmail / Google Workspace", host: "smtp.gmail.com", port: 587, security: "starttls", hint: "Use an App password (Google Account > Security > App passwords), not your normal password." },
  { id: "outlook", label: "Outlook / Microsoft 365", host: "smtp.office365.com", port: 587, security: "starttls", hint: "SMTP AUTH must be turned on for this mailbox in the Microsoft 365 admin centre." },
  { id: "zoho", label: "Zoho Mail", host: "smtp.zoho.in", port: 465, security: "ssl", hint: "Use smtp.zoho.com if your Zoho account is outside India. An App password works best." },
  { id: "ses", label: "Amazon SES", host: "email-smtp.ap-south-1.amazonaws.com", port: 587, security: "starttls", hint: "Use the SMTP credentials from the SES console, and change the region in the host if needed." },
];

/**
 * Settings > Email sending: send the company's emails (invites, password resets, notifications, invoices) from its own
 * mailbox over SMTP, or from eszy's. The password is stored encrypted and never sent back to the browser.
 */
export function EmailSending({ s, up, save, busy, err }: { s: any; up: (sec: string, patch: any) => void; save: () => void; busy: boolean; err: unknown }) {
  const e = s.email;
  const toast = useToast();
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [testErr, setTestErr] = useState<unknown>(null);
  const [tested, setTested] = useState<string | null>(null);
  const preset = PRESETS.find((p) => p.host === e.host);
  const own = e.mode === "smtp";
  const test = async () => {
    setTesting(true); setTestErr(null); setTested(null);
    try { const r = await post<{ to: string }>("/settings/email/test", { email: e, to: testTo || undefined }); setTested(r.to); toast(`Test email sent to ${r.to}`); }
    catch (x) { setTestErr(x); } finally { setTesting(false); }
  };
  const Option = ({ id, icon, title, sub }: { id: "eszy" | "smtp"; icon: React.ReactNode; title: string; sub: string }) => (
    <button type="button" onClick={() => up("email", { mode: id })}
      className={cx("flex items-start gap-3 rounded-xl border p-4 text-left transition", e.mode === id ? "border-[var(--brand)] bg-[var(--brand)]/[.06] ring-1 ring-[var(--brand)]" : "border-[var(--line)] hover:border-[var(--brand)]/40")}>
      <span className={cx("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2", e.mode === id ? "border-[var(--brand)]" : "border-[var(--line)]")}>{e.mode === id && <span className="size-2 rounded-full bg-[var(--brand)]" />}</span>
      <span className="min-w-0"><span className="flex items-center gap-1.5 text-[13.5px] font-bold">{icon}{title}</span><span className="mt-0.5 block text-[12.5px] text-[var(--muted)]">{sub}</span></span>
    </button>
  );
  return (
    <div className="grid max-w-3xl gap-5">
      <Card title="Send emails from" sub="Invites, password resets, notifications and invoices to clients.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Option id="eszy" icon={<Mail className="size-4" />} title="eszy's mail server" sub="Nothing to set up. Emails come from eszy, with your sender name." />
          <Option id="smtp" icon={<Server className="size-4" />} title="Your own mailbox (SMTP)" sub="Emails come from your company's address, e.g. hr@yourcompany.com." />
        </div>
      </Card>

      {own && (
        <Card title="SMTP details" sub="Ask whoever manages your company email if you're not sure. The password is stored encrypted.">
          <Field label="Provider" hint={preset?.hint}>
            <Select value={preset?.id ?? "other"} onChange={(x) => { const p = PRESETS.find((q) => q.id === x.target.value); if (p) up("email", { host: p.host, port: p.port, security: p.security }); }}>
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value="other">Other</option>
            </Select>
          </Field>
          <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_110px_200px]">
            <Field label="SMTP server (host)" required><Input value={e.host} placeholder="smtp.yourcompany.com" onChange={(x) => up("email", { host: x.target.value })} /></Field>
            <Field label="Port" required><Input type="number" value={e.port} onChange={(x) => up("email", { port: Number(x.target.value) || 0 })} /></Field>
            <Field label="Security">
              <Select value={e.security} onChange={(x) => up("email", { security: x.target.value, port: x.target.value === "ssl" ? 465 : e.port === 465 ? 587 : e.port })}>
                <option value="starttls">STARTTLS (587)</option><option value="ssl">SSL/TLS (465)</option><option value="none">None (not secure)</option>
              </Select>
            </Field>
            <Field label="Username" hint="Usually the full email address"><Input value={e.username} autoComplete="off" onChange={(x) => up("email", { username: x.target.value })} /></Field>
            <div className="sm:col-span-2"><Field label="Password" hint={e.password ? "Saved. Type a new one to change it." : "For Gmail and Zoho, an App password"}>
              <Input type="password" value={e.password} autoComplete="new-password" onFocus={(x) => { if (/^•+$/.test(x.target.value)) up("email", { password: "" }); }} onChange={(x) => up("email", { password: x.target.value })} />
            </Field></div>
          </div>
          <div className="mt-4 grid gap-4 border-t border-[var(--line)] pt-4 sm:grid-cols-2">
            <Field label="From email" required hint="Must be allowed to send from this mailbox"><Input type="email" value={e.fromEmail} placeholder="hr@yourcompany.com" onChange={(x) => up("email", { fromEmail: x.target.value })} /></Field>
            <Field label="From name" hint={`Empty uses "${s.branding.emailSenderName || s.branding.displayName || "your company name"}"`}><Input value={e.fromName} onChange={(x) => up("email", { fromName: x.target.value })} /></Field>
            <Field label="Reply-to" hint="Optional. Where replies go, if not the From email"><Input type="email" value={e.replyTo} onChange={(x) => up("email", { replyTo: x.target.value })} /></Field>
          </div>
          <div className="mt-5 rounded-xl border border-dashed border-[var(--line)] p-4">
            <div className="text-[13px] font-bold">Send a test email</div>
            <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">Signs in to the server with the details above (saved or not) and sends one email.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Input className="w-72" type="email" value={testTo} placeholder="To: your own email" onChange={(x) => setTestTo(x.target.value)} />
              <Button variant="secondary" busy={testing} disabled={!e.host || !e.fromEmail} onClick={test}>Send test</Button>
              {tested && <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-emerald-600"><CheckCircle2 className="size-4" />Sent to {tested}</span>}
            </div>
            <ErrorNote error={testErr} />
          </div>
        </Card>
      )}
      <ErrorNote error={err} />
      <div><Button busy={busy} onClick={save}>Save</Button></div>
    </div>
  );
}
