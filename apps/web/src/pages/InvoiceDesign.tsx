import { useEffect, useRef, useState } from "react";
import { ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { Button, Card, Checkbox, ErrorNote, Field, Input, Textarea, cx } from "../components/ui";

/**
 * Settings › Invoice design: how the client invoice PDF looks, with a live preview beside the options.
 * Template, colour, logo, title, which columns the items table shows, and the notes, payment details and terms
 * printed on every invoice.
 */
const TEMPLATES = [
  { id: "classic", name: "Classic", desc: "White page, coloured table head" },
  { id: "modern", name: "Modern", desc: "Colour band across the top" },
  { id: "minimal", name: "Minimal", desc: "Black and white, thin rules" },
] as const;
const SWATCHES = ["#6d28d9", "#2563eb", "#0f766e", "#15803d", "#b45309", "#be123c", "#334155", "#111827"];

export function InvoiceDesign({ s, up, save, busy, err }: { s: any; up: (sec: string, patch: any) => void; save: () => void; busy: boolean; err: unknown }) {
  const i = s.invoices, b = s.branding;
  const cols = i.columns ?? {};
  const setCol = (k: string, v: boolean) => up("invoices", { columns: { ...cols, [k]: v } });
  const color = i.color || b.primaryColor || "#6d28d9";

  // ---- live preview: re-rendered shortly after each change
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const key = JSON.stringify({ i, logo: b.logoUrl, primary: b.primaryColor });
  const last = useRef<string | null>(null);
  const render = async () => {
    setLoading(true); setPreviewErr(null);
    try {
      const r = await api<Response>("/invoice-preview", { method: "POST", body: { invoices: i, branding: { logoUrl: b.logoUrl, primaryColor: b.primaryColor } }, raw: true });
      const next = URL.createObjectURL(await r.blob());
      if (last.current) URL.revokeObjectURL(last.current);
      last.current = next;
      setUrl(next);
    } catch { setPreviewErr("The preview couldn't be made. Check the logo and try again."); } finally { setLoading(false); }
  };
  useEffect(() => { const t = setTimeout(render, 700); return () => clearTimeout(t); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (last.current) URL.revokeObjectURL(last.current); }, []);

  // ---- logo: resized in the browser to a PNG the PDF can use, kept as the company logo
  const file = useRef<HTMLInputElement>(null);
  const [logoErr, setLogoErr] = useState<string | null>(null);
  const pickLogo = async (f: File | undefined) => {
    setLogoErr(null);
    if (!f) return;
    if (!/^image\/(png|jpe?g|webp|svg\+xml)$/.test(f.type)) { setLogoErr("Use a PNG, JPG, WebP or SVG image."); return; }
    if (f.size > 5_000_000) { setLogoErr("That image is over 5 MB. Use a smaller one."); return; }
    const src = URL.createObjectURL(f);
    try {
      const img = await new Promise<HTMLImageElement>((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = src; });
      const scale = Math.min(1, 600 / img.naturalWidth, 240 / img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round((img.naturalWidth || 600) * scale)); c.height = Math.max(1, Math.round((img.naturalHeight || 240) * scale));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      up("branding", { logoUrl: c.toDataURL("image/png") });
    } catch { setLogoErr("That image couldn't be read."); } finally { URL.revokeObjectURL(src); }
  };

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid content-start gap-5">
        <Card title="Template and colour">
          <div className="grid gap-3 sm:grid-cols-3">
            {TEMPLATES.map((tp) => (
              <button key={tp.id} type="button" onClick={() => up("invoices", { template: tp.id })}
                className={cx("rounded-xl border p-3 text-left transition", i.template === tp.id ? "border-[var(--brand-2)] ring-2 ring-[var(--brand-2)]/25" : "border-[var(--line)] hover:border-[var(--brand-2)]/50")}>
                <TemplateThumb id={tp.id} color={color} />
                <div className="mt-2 text-[13.5px] font-semibold">{tp.name}</div>
                <div className="text-[12px] text-[var(--muted)]">{tp.desc}</div>
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Colour" hint="Empty follows your brand colour">
              <div className="flex flex-wrap items-center gap-1.5">
                {SWATCHES.map((c) => (
                  <button key={c} type="button" aria-label={`Use ${c}`} onClick={() => up("invoices", { color: c })}
                    className={cx("size-7 rounded-full ring-offset-2 ring-offset-[var(--card)]", color.toLowerCase() === c && "ring-2 ring-[var(--text)]")} style={{ background: c }} />
                ))}
                <input type="color" value={color} onChange={(e) => up("invoices", { color: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-[var(--line)]" aria-label="Pick any colour" />
                {i.color && <button type="button" className="text-[12.5px] font-semibold text-[var(--brand)] hover:underline" onClick={() => up("invoices", { color: "" })}>Use brand colour</button>}
              </div>
            </Field>
            <Field label="Title" hint='Empty: "Tax Invoice" when GST is charged, else "Invoice"'><Input value={i.title} maxLength={40} onChange={(e) => up("invoices", { title: e.target.value })} placeholder="Tax Invoice" /></Field>
          </div>
        </Card>

        <Card title="Logo" sub="Shown on invoices and in the app. A wide PNG with a transparent background looks best.">
          <div className="flex flex-wrap items-center gap-4">
            <div className="grid h-20 w-44 place-items-center rounded-xl border border-dashed border-[var(--line)] bg-white p-2">
              {b.logoUrl ? <img src={b.logoUrl} alt="Company logo" className="max-h-full max-w-full object-contain" /> : <span className="text-[12px] text-[#8a909b]">No logo</span>}
            </div>
            <div className="grid gap-2">
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => file.current?.click()}><ImagePlus />{b.logoUrl ? "Change logo" : "Upload logo"}</Button>
                {b.logoUrl && <Button size="sm" variant="ghost" onClick={() => up("branding", { logoUrl: "" })}><Trash2 />Remove</Button>}
              </div>
              <Checkbox label="Show the logo on invoices" checked={i.showLogo} onChange={(v) => up("invoices", { showLogo: v })} />
            </div>
          </div>
          {logoErr && <p className="mt-2 text-[12.5px] font-semibold text-[#b4441f]">{logoErr}</p>}
        </Card>

        <Card title="Items table" sub="Item and Amount are always shown; the table resizes to the columns you pick.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Checkbox label="Hours" checked={cols.hours} onChange={(v) => setCol("hours", v)} />
            <Checkbox label="Rate (amount per hour)" checked={cols.rate} onChange={(v) => setCol("rate", v)} />
            <Checkbox label="Tax per line (when tax is charged)" checked={cols.tax} onChange={(v) => setCol("tax", v)} />
            <Checkbox label="SAC / HSN code" checked={cols.sac} onChange={(v) => setCol("sac", v)} />
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="SAC / HSN code" hint="998314: IT design and development services"><Input value={i.sacCode} maxLength={12} onChange={(e) => up("invoices", { sacCode: e.target.value })} /></Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Checkbox label="Place of supply (Indian GST)" checked={i.showPlaceOfSupply} onChange={(v) => up("invoices", { showPlaceOfSupply: v })} />
            <Checkbox label="Total in words" checked={i.showTotalInWords} onChange={(v) => up("invoices", { showTotalInWords: v })} />
            <Checkbox label="Billing period" checked={i.showPeriod} onChange={(v) => up("invoices", { showPeriod: v })} />
          </div>
        </Card>

        <Card title="Notes, payment and terms" sub="Printed on every invoice.">
          <div className="grid gap-4">
            <Field label="Notes to the client"><Textarea plain rows={2} value={i.notes} onChange={(e) => up("invoices", { notes: e.target.value })} placeholder="Thank you for your business." /></Field>
            <Field label="Payment details" hint="Bank name, account name and number, IFSC / SWIFT, UPI ID"><Textarea plain rows={4} value={i.paymentDetails} onChange={(e) => up("invoices", { paymentDetails: e.target.value })} placeholder={"Bank: HDFC Bank\nAccount name: …\nAccount no: …\nIFSC: … · SWIFT: …"} /></Field>
            <Field label="Pay online link" hint="Stripe, PayPal, Razorpay or any payment page"><Input value={i.paymentLink} onChange={(e) => up("invoices", { paymentLink: e.target.value })} placeholder="https://" /></Field>
            <Field label="Terms and conditions / policies"><Textarea plain rows={4} value={i.terms} onChange={(e) => up("invoices", { terms: e.target.value })} placeholder="Payment is due within the terms above. Late payments carry 1.5% interest per month." /></Field>
            <Field label="Footer" hint="Small print at the bottom of every page, e.g. company registration number"><Input value={i.footer} onChange={(e) => up("invoices", { footer: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Checkbox label="Signature line" checked={i.showSignature} onChange={(v) => up("invoices", { showSignature: v })} />
              {i.showSignature && <Input value={i.signatureName} onChange={(e) => up("invoices", { signatureName: e.target.value })} placeholder="Name under the signature" />}
            </div>
          </div>
        </Card>
        <ErrorNote error={err} />
        <div><Button busy={busy} onClick={save}>Save invoice design</Button></div>
      </div>

      <div className="xl:sticky xl:top-20 xl:self-start">
        <Card title="Preview" sub="Your latest invoice (or a sample) with these settings. Save to use them."
          actions={<Button size="sm" variant="ghost" onClick={render} disabled={loading}><RefreshCw className={cx(loading && "animate-spin")} />Refresh</Button>}>
          <div className="relative overflow-hidden rounded-xl border border-[var(--line)] bg-[#f3f4f6]" style={{ aspectRatio: "1 / 1.414" }}>
            {url && <iframe title="Invoice preview" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className="absolute inset-0 size-full" />}
            {(loading || !url) && <div className="absolute inset-0 grid place-items-center bg-white/60 text-[13px] font-semibold text-[#5b6270] backdrop-blur-[1px]">{previewErr ?? "Updating preview…"}</div>}
          </div>
          {previewErr && url && <p className="mt-2 text-[12.5px] font-semibold text-[#b4441f]">{previewErr}</p>}
        </Card>
      </div>
    </div>
  );
}

/** A small drawing of each template, in the chosen colour. */
function TemplateThumb({ id, color }: { id: string; color: string }) {
  const ink = id === "minimal" ? "#111827" : color;
  return (
    <svg viewBox="0 0 120 84" className="w-full rounded-md border border-[var(--line)] bg-white" aria-hidden>
      {id === "modern" && <rect x="0" y="0" width="120" height="24" fill={color} />}
      <rect x="8" y="7" width="16" height="10" rx="2" fill={id === "modern" ? "#fff" : ink} opacity={id === "modern" ? 0.9 : 0.85} />
      <rect x="78" y="8" width="34" height="6" rx="1" fill={id === "modern" ? "#fff" : ink} />
      <rect x="8" y="32" width="36" height="4" rx="1" fill="#cbd0d8" /><rect x="8" y="39" width="28" height="3" rx="1" fill="#e3e5ea" />
      <rect x="74" y="32" width="38" height="3" rx="1" fill="#e3e5ea" /><rect x="74" y="38" width="38" height="3" rx="1" fill="#e3e5ea" />
      {id === "minimal"
        ? <><line x1="8" y1="50" x2="112" y2="50" stroke="#111827" strokeWidth="1.2" /><line x1="8" y1="57" x2="112" y2="57" stroke="#111827" strokeWidth="0.6" /></>
        : <rect x="8" y="50" width="104" height="7" fill={id === "modern" ? `${color}22` : color} />}
      {[62, 68, 74].map((y) => <rect key={y} x="8" y={y} width="104" height="3" rx="1" fill="#eef0f3" />)}
    </svg>
  );
}
