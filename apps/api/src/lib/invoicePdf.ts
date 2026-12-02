import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { formatMinutes, formatMoney, GST_STATES, countryName, type CompanySettings } from "../../../../packages/shared/src/index.ts";

/**
 * The client invoice PDF, laid out like the well-known invoicing tools: logo and company on the left, the title,
 * number and balance due on the right; Bill To beside the invoice details; an items table whose columns follow the
 * company's settings; tax lines, total in words, notes, payment details, terms and a signature; page numbers.
 * Three looks: classic (white page, coloured table head), modern (colour band across the top), minimal (black and white).
 */

// DejaVu Sans draws ₹ and the other currency signs the built-in PDF fonts lack. If the files are missing, the built-in
// font is used and ₹ is written "Rs.".
// The paths are written out in full so deploy bundlers (e.g. Vercel's) see the files and ship them.
const fontFile = (url: URL) => { try { const p = fileURLToPath(url); return existsSync(p) ? readFileSync(p) : null; } catch { return null; } };
const REGULAR = fontFile(new URL("../../assets/fonts/DejaVuSans.ttf", import.meta.url));
const BOLD = fontFile(new URL("../../assets/fonts/DejaVuSans-Bold.ttf", import.meta.url));

const STATE_CODE: Record<string, string> = Object.fromEntries(Object.entries(GST_STATES).map(([code, name]) => [name.toLowerCase(), code]));

export function invoicePdf(s: CompanySettings, inv: any, lines: any[], taxes: any[], client: any, project: any, payments: any[], logo?: Uint8Array | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true, info: { Title: `Invoice ${inv.number}`, Author: s.tax.legalName || s.branding.displayName } });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const R = REGULAR && BOLD ? "R" : "Helvetica", B = REGULAR && BOLD ? "B" : "Helvetica-Bold";
    if (REGULAR && BOLD) { doc.registerFont("R", REGULAR); doc.registerFont("B", BOLD); }
    const cur = inv.currency;
    const money = (v: number) => { const t = formatMoney(v, cur); return R === "R" ? t : t.replace(/₹\s?/g, "Rs. "); };
    const o = s.invoices;
    const t = o.template ?? "classic";
    const color = t === "minimal" ? "#111827" : (o.color || s.branding.primaryColor || "#6d28d9");
    const ink = "#1f2328", soft = "#5b6270", faint = "#8a909b", line = "#e3e5ea";
    const W = 595.28, L = 40, Rt = W - 40, CW = Rt - L;
    const company = s.tax.legalName || s.branding.displayName || "";
    const taxRate = taxes.reduce((a: number, x: any) => a + Number(x.rate_bp ?? x.rateBp ?? 0), 0);
    const title = (o.title || (taxes.length && s.tax.country.toUpperCase() === "IN" ? "Tax Invoice" : "Invoice")).toUpperCase();
    const balance = Number(inv.total_minor) - Number(inv.paid_minor ?? 0);
    const tint = (hex: string, a: number) => {
      const n = parseInt(hex.slice(1), 16); const mix = (c: number) => Math.round(c + (255 - c) * (1 - a));
      return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, "0")).join("")}`;
    };
    let logoImg: Buffer | null = null;
    if (o.showLogo && logo?.length) logoImg = Buffer.from(logo);

    // ---------------------------------------------------------------- header
    let y = 40;
    const companyLines = [s.tax.address, s.tax.taxId ? `${s.tax.country.toUpperCase() === "IN" ? "GSTIN" : "Tax ID"}: ${s.tax.taxId}` : ""].filter(Boolean).join("\n");
    const drawCompany = (x: number, top: number, onColour: boolean) => {
      let cy = top;
      if (logoImg) {
        try { doc.image(logoImg, x, cy, { fit: [130, 56] }); cy += 62; } catch { /* not a PNG or JPEG: skip the logo */ }
      }
      doc.fillColor(onColour ? "#ffffff" : ink).font(B).fontSize(13).text(company, x, cy, { width: 280 });
      if (companyLines) doc.fillColor(onColour ? tint("#ffffff", 0.85) : soft).font(R).fontSize(8.5).text(companyLines, x, doc.y + 2, { width: 280, lineGap: 1.5 });
      return doc.y;
    };
    const drawTitle = (top: number, onColour: boolean) => {
      doc.fillColor(onColour ? "#ffffff" : t === "minimal" ? ink : color).font(B).fontSize(24).text(title, L + 260, top, { width: CW - 260, align: "right" });
      doc.fillColor(onColour ? tint("#ffffff", 0.85) : soft).font(R).fontSize(10).text(`# ${inv.number}`, L + 260, doc.y, { width: CW - 260, align: "right" });
      const stamp: Record<string, [string, string]> = { paid: ["PAID", "#1f8a4c"], partially_paid: ["PARTLY PAID", "#b76e00"], refunded: ["REFUNDED", "#5b6270"], cancelled: ["CANCELLED", "#b42318"] };
      const st = stamp[inv.status];
      if (st) {
        const w = doc.font(B).fontSize(8.5).widthOfString(st[0]) + 16, sx = Rt - w, sy = doc.y + 6;
        doc.roundedRect(sx, sy, w, 17, 3).lineWidth(1).strokeColor(onColour ? "#ffffff" : st[1]).stroke();
        doc.fillColor(onColour ? "#ffffff" : st[1]).text(st[0], sx, sy + 4.5, { width: w, align: "center" });
        doc.y = sy + 17;
      }
      doc.fillColor(onColour ? tint("#ffffff", 0.85) : soft).font(R).fontSize(8.5).text("Balance Due", L + 260, doc.y + 10, { width: CW - 260, align: "right" });
      doc.fillColor(onColour ? "#ffffff" : ink).font(B).fontSize(15).text(money(balance), L + 260, doc.y + 1, { width: CW - 260, align: "right" });
      return doc.y;
    };
    if (t === "modern") {
      const bandH = 150 + (logoImg ? 40 : 0);
      doc.rect(0, 0, W, bandH).fill(color);
      doc.rect(0, bandH, W, 4).fill(tint(color, 0.45));
      if (logoImg) { doc.roundedRect(L - 6, 34, 142, 66, 8).fill("#ffffff"); }
      const a = drawCompany(L, 40, true), b = drawTitle(40, true);
      y = Math.max(a, b, bandH) + 26;
    } else {
      const a = drawCompany(L, y, false), b = drawTitle(y, false);
      y = Math.max(a, b) + 18;
      doc.moveTo(L, y).lineTo(Rt, y).lineWidth(t === "minimal" ? 1.2 : 0.8).strokeColor(t === "minimal" ? ink : line).stroke();
      y += 16;
    }

    // ---------------------------------------------------------------- bill to + details
    const billName = client.legal_name || client.company || client.name || "";
    const place = (() => {
      if (!o.showPlaceOfSupply || s.tax.country.toUpperCase() !== "IN") return "";
      const c = (client.country || s.tax.country || "").toUpperCase();
      if (c && c !== "IN") return `Outside India (${countryName(c) || c})`;
      const st = (client.state || "").trim();
      return st ? `${st}${STATE_CODE[st.toLowerCase()] ? ` (${STATE_CODE[st.toLowerCase()]})` : ""}` : "";
    })();
    const billLines = [
      client.contact_name && client.contact_name !== billName ? client.contact_name : (client.company && client.name !== billName ? client.name : ""),
      client.address,
      [client.state, client.country && client.country.toUpperCase() !== s.tax.country.toUpperCase() ? countryName(client.country) : ""].filter(Boolean).join(", "),
      client.tax_id ? `${(client.country || "IN").toUpperCase() === "IN" ? "GSTIN" : "Tax ID"}: ${client.tax_id}` : "",
      client.email,
    ].filter(Boolean).join("\n");
    doc.fillColor(faint).font(B).fontSize(8).text("BILL TO", L, y, { characterSpacing: 0.6 });
    doc.fillColor(ink).font(B).fontSize(11).text(billName, L, doc.y + 3, { width: 250 });
    if (billLines) doc.fillColor(soft).font(R).fontSize(8.8).text(billLines, L, doc.y + 2, { width: 250, lineGap: 1.5 });
    const leftEnd = doc.y;
    const days = Math.round((Date.parse(inv.due_date) - Date.parse(inv.issue_date)) / 86_400_000);
    const meta: [string, string][] = [
      ["Invoice Date", fmt(inv.issue_date)],
      ["Terms", days <= 0 ? "Due on Receipt" : `Net ${days}`],
      ["Due Date", fmt(inv.due_date)],
      ...(place ? [["Place Of Supply", place] as [string, string]] : []),
      ...(project?.name ? [["Project", project.name] as [string, string]] : []),
      ...(o.showPeriod && (inv.period_start || inv.period_end) ? [["Period", `${fmt(inv.period_start)} – ${fmt(inv.period_end)}`] as [string, string]] : []),
    ];
    let my = y;
    for (const [k, v] of meta) {
      doc.fillColor(soft).font(R).fontSize(8.8).text(`${k} :`, L + 280, my, { width: 95, align: "right" });
      doc.fillColor(ink).font(B).fontSize(8.8).text(v, L + 382, my, { width: CW - 382 });
      my = Math.max(doc.y, my + 13) + 3;
    }
    y = Math.max(leftEnd, my) + 20;

    // ---------------------------------------------------------------- items table
    // Columns: # and Item always; SAC, Hours, Rate and Tax as set; Amount always. Fixed columns keep their width and
    // the item column takes what's left, so the table always fills the page whatever is switched on.
    const showTax = o.columns.tax && taxes.length > 0;
    type Col = { key: string; label: string; w: number; align: "left" | "right" };
    const cols: Col[] = [
      { key: "n", label: "#", w: 28, align: "left" },
      { key: "item", label: "Item & Description", w: 0, align: "left" },
      ...(o.columns.sac && o.sacCode ? [{ key: "sac", label: "SAC", w: 52, align: "left" } as Col] : []),
      ...(o.columns.hours ? [{ key: "hours", label: "Hours", w: 56, align: "right" } as Col] : []),
      ...(o.columns.rate ? [{ key: "rate", label: "Rate", w: 78, align: "right" } as Col] : []),
      ...(showTax ? [{ key: "tax", label: `Tax ${taxRate / 100}%`, w: 76, align: "right" } as Col] : []),
      { key: "amount", label: "Amount", w: 86, align: "right" },
    ];
    const pad = 7;
    cols[1].w = CW - cols.reduce((a, c) => a + c.w, 0);
    const xs: number[] = []; cols.reduce((x, c) => { xs.push(x); return x + c.w; }, L);
    // Tax per line, shared out so the lines add up exactly to the invoice's tax.
    const taxTotal = Number(inv.tax_minor ?? 0);
    const base = lines.reduce((a, l) => a + Number(l.amount_minor), 0) || 1;
    let given = 0;
    const lineTax = lines.map((l, i) => { const v = i === lines.length - 1 ? taxTotal - given : Math.round((taxTotal * Number(l.amount_minor)) / base); given += v; return v; });

    const head = () => {
      if (t === "minimal") {
        doc.moveTo(L, y).lineTo(Rt, y).lineWidth(1.2).strokeColor(ink).stroke();
      } else {
        doc.rect(L, y, CW, 24).fill(t === "modern" ? tint(color, 0.12) : color);
      }
      cols.forEach((c, i) => doc.fillColor(t === "classic" ? "#ffffff" : ink).font(B).fontSize(8.5).text(c.label, xs[i] + pad, y + 8, { width: c.w - pad * 2, align: c.align }));
      y += 24;
      if (t === "minimal") { doc.moveTo(L, y).lineTo(Rt, y).lineWidth(0.8).strokeColor(ink).stroke(); }
    };
    const bottomLimit = 842 - 70;
    head();
    lines.forEach((l, i) => {
      const hrs = Number(l.minutes) > 0 ? Number(l.minutes) / 60 : 0;
      const cells: Record<string, string> = {
        n: String(i + 1), item: l.description || "", sac: o.sacCode, hours: hrs ? formatMinutes(Number(l.minutes)) : "",
        rate: hrs ? money(Math.round(Number(l.amount_minor) / hrs)) : "", tax: money(lineTax[i]), amount: money(Number(l.amount_minor)),
      };
      doc.font(R).fontSize(9);
      const h = Math.max(...cols.map((c) => doc.heightOfString(cells[c.key], { width: c.w - pad * 2 }))) + 16;
      if (y + h > bottomLimit) { doc.addPage(); y = 40; head(); }
      if (t !== "minimal" && i % 2 === 1) doc.rect(L, y, CW, h).fill("#fafbfc");
      cols.forEach((c, j) => doc.fillColor(c.key === "item" ? ink : soft).font(c.key === "amount" ? B : R).fontSize(9).text(cells[c.key], xs[j] + pad, y + 8, { width: c.w - pad * 2, align: c.align }));
      y += h;
      doc.moveTo(L, y).lineTo(Rt, y).lineWidth(0.6).strokeColor(line).stroke();
    });

    // ---------------------------------------------------------------- totals
    const paid = Number(inv.paid_minor ?? 0);
    const rows: [string, string, "plain" | "strong" | "due"][] = [
      ...(Number(inv.discount_minor ?? 0) > 0 ? [
        ["Sub Total", money(lines.reduce((a, l) => a + Number(l.amount_minor), 0)), "plain"],
        [inv.discount_label ? `Discount (${inv.discount_label})` : "Discount", `(-) ${money(Number(inv.discount_minor))}`, "plain"],
        ...(taxes.length ? [["Taxable Amount", money(Number(inv.subtotal_minor)), "plain"]] : []),
      ] as [string, string, "plain"][] : [["Sub Total", money(Number(inv.subtotal_minor)), "plain"] as [string, string, "plain"]]),
      ...taxes.map((x: any) => [`${x.name} (${Number(x.rate_bp ?? x.rateBp) / 100}%)`, money(Number(x.amount_minor ?? x.amountMinor)), "plain"] as [string, string, "plain"]),
      ["Total", money(Number(inv.total_minor)), "strong"],
      ...(paid > 0 ? [["Payment Made", `(-) ${money(paid)}`, "plain"] as [string, string, "plain"]] : []),
      ...(!["refunded", "cancelled"].includes(inv.status) ? [["Balance Due", money(balance), "due"] as [string, string, "due"]] : []),
    ];
    const tw = 240, tx = Rt - tw;
    if (y + rows.length * 22 + 40 > bottomLimit) { doc.addPage(); y = 40; }
    y += 10;
    const leftTop = y;
    for (const [k, v, kind] of rows) {
      if (kind === "due") doc.rect(tx, y - 2, tw, 24).fill(t === "minimal" ? "#f1f2f4" : tint(color, 0.1));
      doc.fillColor(kind === "plain" ? soft : ink).font(kind === "plain" ? R : B).fontSize(kind === "due" ? 10.5 : 9.5).text(k, tx + 8, y + (kind === "due" ? 5 : 3), { width: 120, align: "right" });
      doc.fillColor(ink).font(kind === "plain" ? R : B).fontSize(kind === "due" ? 10.5 : 9.5).text(v, tx + 130, y + (kind === "due" ? 5 : 3), { width: tw - 138, align: "right" });
      y += kind === "due" ? 26 : 20;
    }
    // Left of the totals: total in words.
    let ly = leftTop;
    if (o.showTotalInWords) {
      doc.fillColor(soft).font(R).fontSize(8.5).text("Total In Words", L, ly, { width: tx - L - 20 });
      doc.fillColor(ink).font(B).fontSize(9).text(amountInWords(Number(inv.total_minor), cur), L, doc.y + 2, { width: tx - L - 20 });
      ly = doc.y;
    }
    y = Math.max(y, ly) + 18;

    // ---------------------------------------------------------------- notes, payment details, terms, signature
    const section = (label: string, body: string) => {
      if (!body.trim()) return;
      const blocks = mdBlocks(body);
      doc.font(R).fontSize(8.8);
      const h = doc.heightOfString(blocks.map((b) => b.runs.map((r) => r.t).join("")).join("\n"), { width: CW - 12 }) + 22 + blocks.length * 2;
      if (y + h > bottomLimit) { doc.addPage(); y = 40; }
      doc.fillColor(ink).font(B).fontSize(9.5).text(label, L, y);
      y = doc.y + 3;
      for (const b of blocks) {
        if (b.kind === "gap") { y += 5; continue; }
        if (y + 14 > bottomLimit) { doc.addPage(); y = 40; }
        const indent = b.kind === "li" || b.kind === "ol" ? 12 : b.kind === "quote" ? 8 : 0;
        if (b.kind === "li") doc.fillColor(soft).font(R).fontSize(8.8).text("•", L + 2, y, { lineBreak: false });
        if (b.kind === "ol") doc.fillColor(soft).font(R).fontSize(8.8).text(`${b.n}.`, L, y, { lineBreak: false });
        const top = y;
        b.runs.forEach((r, k) => {
          const last = k === b.runs.length - 1;
          doc.font(r.b || b.kind === "h" ? B : R).fontSize(b.kind === "h" ? 9.5 : 8.8).fillColor(r.link ? color : b.kind === "h" ? ink : soft);
          const opt = { width: CW - indent, lineGap: 1.5, continued: !last, link: r.link ?? null, underline: !!r.link, strike: !!r.s, oblique: r.i ? 10 : false } as any;
          if (k === 0) doc.text(r.t, L + indent, y, opt); else doc.text(r.t, opt);
        });
        if (b.kind === "quote") doc.moveTo(L + 2, top).lineTo(L + 2, doc.y).lineWidth(1.5).strokeColor(line).stroke();
        y = doc.y + 1.5;
      }
      y += 12;
    };
    section("Notes", [o.notes, inv.notes].filter((x) => x && x.trim()).join("\n\n"));
    section("Payment Details", [o.paymentDetails, o.paymentLink ? `Pay online: ${o.paymentLink}` : ""].filter(Boolean).join("\n"));
    section("Terms & Conditions", o.terms);
    if (payments.length) section("Payments Received", payments.map((p: any) => `${fmt(p.received_on)}   ${money(Number(p.amount_minor))}${p.reference ? `   ${p.reference}` : ""}`).join("\n"));
    const sigImage = imageFromDataUrl(o.signatureImage);
    if (inv.show_signature ?? o.showSignature) {
      if (y + (sigImage ? 110 : 60) > bottomLimit) { doc.addPage(); y = 40; }
      y += 26;
      if (sigImage) {
        try { doc.image(sigImage, Rt - 150, y - 4, { fit: [120, 50] }); } catch { /* unreadable image: just the line */ }
        y += 50;
      }
      doc.moveTo(Rt - 180, y).lineTo(Rt, y).lineWidth(0.8).strokeColor(soft).stroke();
      doc.fillColor(soft).font(R).fontSize(8.5).text(o.signatureName || "Authorized Signature", Rt - 180, y + 4, { width: 180, align: "center" });
      if (o.signatureName) doc.fillColor(faint).fontSize(7.5).text("Authorized Signature", Rt - 180, doc.y + 1, { width: 180, align: "center" });
    }

    // ---------------------------------------------------------------- footer and page numbers on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // writing in the bottom margin must not start a new page
      if (o.footer) doc.fillColor(faint).font(R).fontSize(7.5).text(o.footer, L, 842 - 46, { width: CW - 70, height: 20, ellipsis: true, lineBreak: false });
      if (range.count > 1) doc.fillColor(faint).font(R).fontSize(7.5).text(`Page ${i + 1} of ${range.count}`, Rt - 70, 842 - 46, { width: 70, align: "right", lineBreak: false });
    }
    doc.end();
  });
}

/** "01 Dec 2026" from "2026-12-01". */
function fmt(d?: string | null) {
  if (!d) return "";
  const [y, m, day] = String(d).slice(0, 10).split("-").map(Number);
  return `${String(day).padStart(2, "0")} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
}

const CURRENCY_WORDS: Record<string, [string, string]> = {
  USD: ["US Dollar", "Cents"], INR: ["Indian Rupee", "Paise"], EUR: ["Euro", "Cents"], GBP: ["Pound Sterling", "Pence"], AUD: ["Australian Dollar", "Cents"],
  CAD: ["Canadian Dollar", "Cents"], SGD: ["Singapore Dollar", "Cents"], AED: ["UAE Dirham", "Fils"], NZD: ["New Zealand Dollar", "Cents"], SAR: ["Saudi Riyal", "Halalas"],
  CHF: ["Swiss Franc", "Rappen"], ZAR: ["South African Rand", "Cents"], JPY: ["Japanese Yen", ""],
};
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below1000 = (n: number): string => {
  const h = Math.floor(n / 100), r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? `-${ONES[r % 10]}` : ""}`;
  return [h ? `${ONES[h]} Hundred` : "", rest].filter(Boolean).join(" ");
};
/** Whole numbers in words; Indian grouping (Lakh, Crore) for rupees, international (Thousand, Million) otherwise. */
export function numberInWords(n: number, indian = false): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "Zero";
  const parts: string[] = [];
  if (indian) {
    const crore = Math.floor(n / 1e7), lakh = Math.floor((n % 1e7) / 1e5), thousand = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
    if (crore) parts.push(`${numberInWords(crore, true)} Crore`);
    if (lakh) parts.push(`${below1000(lakh)} Lakh`);
    if (thousand) parts.push(`${below1000(thousand)} Thousand`);
    if (rest) parts.push(below1000(rest));
  } else {
    [[1e12, "Trillion"], [1e9, "Billion"], [1e6, "Million"], [1e3, "Thousand"]].forEach(([v, w]) => { const q = Math.floor(n / (v as number)) % 1000; if (q) parts.push(`${below1000(q)} ${w}`); });
    if (n % 1000) parts.push(below1000(n % 1000));
  }
  return parts.join(" ");
}
export function amountInWords(minor: number, currency: string) {
  const c = currency.toUpperCase();
  const [major, minorName] = CURRENCY_WORDS[c] ?? [c, "Cents"];
  const whole = Math.floor(minor / 100), cents = minor % 100;
  const words = `${major} ${numberInWords(whole, c === "INR")}`;
  return `${words}${cents && minorName ? ` and ${numberInWords(cents)} ${minorName}` : ""} Only`;
}

type Run = { t: string; b?: boolean; i?: boolean; s?: boolean; link?: string };
type Block = { kind: "p" | "h" | "li" | "ol" | "quote" | "gap"; n?: number; runs: Run[] };

/** Inline markdown as the editor writes it: **bold**, _italic_, ~~strike~~, `code`, [label](url) and bare links. */
function inlineRuns(text: string, base: Partial<Run> = {}): Run[] {
  const out: Run[] = [];
  const re = /\*\*(.+?)\*\*|~~(.+?)~~|`([^`]+)`|\[([^\]]+)\]\((https?:[^)\s]+)\)|(?<![\w*])[_*](?![\s_*])(.+?)(?<!\s)[_*](?![\w*])|(https?:\/\/[^\s)]+)/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ ...base, t: text.slice(last, m.index) });
    if (m[1] != null) out.push(...inlineRuns(m[1], { ...base, b: true }));
    else if (m[2] != null) out.push(...inlineRuns(m[2], { ...base, s: true }));
    else if (m[3] != null) out.push({ ...base, t: m[3] });
    else if (m[4] != null) out.push({ ...base, t: m[4], link: m[5] });
    else if (m[6] != null) out.push(...inlineRuns(m[6], { ...base, i: true }));
    else if (m[7] != null) out.push({ ...base, t: m[7], link: m[7] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ ...base, t: text.slice(last) });
  return out.filter((r) => r.t);
}

/** Splits editor text into printable blocks; old plain text comes out as plain paragraphs. */
export function mdBlocks(text: string): Block[] {
  const out: Block[] = [];
  let n = 0;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const l = raw.trimEnd();
    if (!l.trim()) { if (out.length && out[out.length - 1].kind !== "gap") out.push({ kind: "gap", runs: [] }); n = 0; continue; }
    let m: RegExpExecArray | null;
    if ((m = /^#{1,6}\s+(.*)$/.exec(l))) out.push({ kind: "h", runs: inlineRuns(m[1]) });
    else if ((m = /^\s*[-*•]\s+(.*)$/.exec(l))) out.push({ kind: "li", runs: inlineRuns(m[1]) });
    else if ((m = /^\s*(\d+)[.)]\s+(.*)$/.exec(l))) { n += 1; out.push({ kind: "ol", n: Number(m[1]) || n, runs: inlineRuns(m[2]) }); }
    else if ((m = /^>\s?(.*)$/.exec(l))) out.push({ kind: "quote", runs: inlineRuns(m[1]) });
    else out.push({ kind: "p", runs: inlineRuns(l) });
  }
  while (out.length && out[out.length - 1].kind === "gap") out.pop();
  return out.filter((b) => b.kind === "gap" || b.runs.length);
}

/** A PNG or JPEG data URL as bytes pdfkit can draw; anything else is ignored. */
function imageFromDataUrl(u?: string | null): Buffer | null {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(u ?? "");
  return m ? Buffer.from(m[2], "base64") : null;
}
