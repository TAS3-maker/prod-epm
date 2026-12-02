import { useEffect, useRef, useState } from "react";
import { Eraser, ImagePlus, PenLine, RefreshCw, Trash2 } from "lucide-react";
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
    const r = await imageToPng(f, 600, 240);
    if (r && typeof r === "object") setLogoErr(r.error); else if (r) up("branding", { logoUrl: r });
  };
  const [sigErr, setSigErr] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const pickSignature = async (f: File | undefined) => {
    setSigErr(null);
    const r = await imageToPng(f, 500, 200);
    if (r && typeof r === "object") setSigErr(r.error); else if (r) up("invoices", { signatureImage: r, showSignature: true });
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
            <Field label="Notes to the client"><Textarea rows={2} value={i.notes} onChange={(e) => up("invoices", { notes: e.target.value })} placeholder="Thank you for your business." /></Field>
            <Field label="Payment details" hint="Bank name, account name and number, IFSC / SWIFT, UPI ID"><Textarea rows={4} value={i.paymentDetails} onChange={(e) => up("invoices", { paymentDetails: e.target.value })} placeholder={"Bank: HDFC Bank\nAccount name: …\nAccount no: …\nIFSC: … · SWIFT: …"} /></Field>
            <Field label="Pay online link" hint="Stripe, PayPal, Razorpay or any payment page"><Input value={i.paymentLink} onChange={(e) => up("invoices", { paymentLink: e.target.value })} placeholder="https://" /></Field>
            <Field label="Terms and conditions / policies"><Textarea rows={4} value={i.terms} onChange={(e) => up("invoices", { terms: e.target.value })} placeholder="Payment is due within the terms above. Late payments carry 1.5% interest per month." /></Field>
            <Field label="Footer" hint="Small print at the bottom of every page, e.g. company registration number"><Input value={i.footer} onChange={(e) => up("invoices", { footer: e.target.value })} /></Field>
            <div className="grid gap-3 rounded-xl border border-[var(--line)] p-4">
              <Checkbox label="Signature on invoices" checked={i.showSignature} onChange={(v) => up("invoices", { showSignature: v })} />
              <p className="-mt-1 text-[12.5px] text-[var(--muted)]">The default for every invoice. Each new invoice can still turn it on or off.</p>
              {i.showSignature && (
                <>
                  {i.signatureImage ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="grid h-20 w-56 place-items-center rounded-lg border border-[var(--line)] bg-white p-2"><img src={i.signatureImage} alt="Signature" className="max-h-full max-w-full object-contain" /></div>
                      <Button size="sm" variant="secondary" onClick={() => setDrawing(true)}>Draw again</Button>
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 text-[13px] font-semibold hover:bg-[var(--bg)]"><ImagePlus className="size-4" />Upload another<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { pickSignature(e.target.files?.[0]); e.target.value = ""; }} /></label>
                      <Button size="sm" variant="ghost" onClick={() => up("invoices", { signatureImage: "" })}><Trash2 className="size-4" />Remove</Button>
                    </div>
                  ) : !drawing && (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setDrawing(true)}><PenLine className="size-4" />Draw signature</Button>
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 text-[13px] font-semibold hover:bg-[var(--bg)]"><ImagePlus className="size-4" />Upload image<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { pickSignature(e.target.files?.[0]); e.target.value = ""; }} /></label>
                      <span className="self-center text-[12.5px] text-[var(--muted)]">Without one, invoices show a blank line to sign.</span>
                    </div>
                  )}
                  {drawing && <SignaturePad onCancel={() => setDrawing(false)} onDone={(png) => { up("invoices", { signatureImage: png }); setDrawing(false); }} />}
                  {sigErr && <p className="text-[12.5px] text-[#b4441f]">{sigErr}</p>}
                  <Input value={i.signatureName} onChange={(e) => up("invoices", { signatureName: e.target.value })} placeholder="Name under the signature, e.g. Manish, Director" />
                </>
              )}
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

/** Reads an image file and returns it as a PNG data URL no bigger than w×h, or an error to show. */
async function imageToPng(f: File | undefined, w: number, h: number): Promise<string | null | { error: string }> {
  if (!f) return null;
  if (!/^image\/(png|jpe?g|webp|svg\+xml)$/.test(f.type)) return { error: "Use a PNG, JPG, WebP or SVG image." };
  if (f.size > 5_000_000) return { error: "That image is over 5 MB. Use a smaller one." };
  const src = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = src; });
    const scale = Math.min(1, w / img.naturalWidth, h / img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round((img.naturalWidth || w) * scale)); c.height = Math.max(1, Math.round((img.naturalHeight || h) * scale));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  } catch { return { error: "That image couldn't be read." }; } finally { URL.revokeObjectURL(src); }
}

/** Draw a signature with a mouse, finger or pen. Saved as a transparent PNG cropped to the ink. */
function SignaturePad({ onDone, onCancel }: { onDone: (png: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [ink, setInk] = useState(false);
  useEffect(() => {
    const c = ref.current!; const r = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * r; c.height = c.offsetHeight * r;
    const g = c.getContext("2d")!; g.scale(r, r); g.lineCap = "round"; g.lineJoin = "round"; g.lineWidth = 2.4; g.strokeStyle = "#111827";
  }, []);
  const pos = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const clear = () => { const c = ref.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); setInk(false); };
  const done = () => {
    const c = ref.current!; const g = c.getContext("2d")!;
    const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 <= x0) return;
    const pad = 6, out = document.createElement("canvas");
    out.width = x1 - x0 + pad * 2; out.height = y1 - y0 + pad * 2;
    out.getContext("2d")!.drawImage(c, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
    onDone(out.toDataURL("image/png"));
  };
  return (
    <div className="grid gap-2">
      <canvas ref={ref} className="h-36 w-full touch-none rounded-lg border border-dashed border-[var(--line)] bg-white"
        onPointerDown={(e) => { (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId); last.current = pos(e); }}
        onPointerMove={(e) => { if (!last.current) return; const g = ref.current!.getContext("2d")!; const p = pos(e); g.beginPath(); g.moveTo(last.current.x, last.current.y); g.lineTo(p.x, p.y); g.stroke(); last.current = p; setInk(true); }}
        onPointerUp={() => { last.current = null; }} onPointerLeave={() => { last.current = null; }} aria-label="Signature pad" />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!ink} onClick={done}>Use this signature</Button>
        <Button size="sm" variant="secondary" disabled={!ink} onClick={clear}><Eraser className="size-4" />Clear</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <span className="text-[12.5px] text-[var(--muted)]">Sign inside the box.</span>
      </div>
    </div>
  );
}
