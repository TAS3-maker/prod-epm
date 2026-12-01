import PDFDocument from "pdfkit";
import { formatMoney, formatMinutes, INVOICE_STATUS_LABEL, type CompanySettings } from "../../../../packages/shared/src/index.ts";

/** The client invoice: see invoicePdf.ts. */
export { invoicePdf } from "./invoicePdf.ts";

/** eszy's own invoice to a company for its subscription, with the same tax engine. */
export function subscriptionInvoicePdf(inv: any, seller: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const m = (v: number) => formatMoney(v, inv.currency);
    doc.rect(0, 0, 595, 6).fill("#f2a93b");
    doc.fillColor("#6d28d9").fontSize(22).font("Helvetica-Bold").text(seller.legalName || "eszy", 48, 40);
    doc.fillColor("#444").fontSize(9).font("Helvetica").text([seller.address, seller.taxId ? `Tax ID: ${seller.taxId}` : ""].filter(Boolean).join("\n"), { width: 260 });
    doc.fillColor("#6d28d9").fontSize(22).font("Helvetica-Bold").text("Tax invoice", 330, 40, { width: 217, align: "right" });
    doc.fillColor("#222").fontSize(10).font("Helvetica").text([`Number: ${inv.number ?? inv.id.slice(0, 8)}`, `Date: ${String(inv.paid_at ?? inv.created_at).slice(0, 10)}`,
      inv.period_start ? `Period: ${inv.period_start} to ${inv.period_end}` : ""].filter(Boolean).join("\n"), 330, 72, { width: 217, align: "right" });
    const b = inv.bill_to ?? {};
    doc.fillColor("#666").fontSize(9).text("BILL TO", 48, 150);
    doc.fillColor("#222").fontSize(11).font("Helvetica-Bold").text(b.name ?? "");
    doc.font("Helvetica").fontSize(9).text([b.address, b.taxId ? `Tax ID: ${b.taxId}` : ""].filter(Boolean).join("\n"), { width: 260 });
    let y = 240;
    const row = (l: string, v: string, bold = false) => { doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).text(l, 48, y, { width: 380 }).text(v, 430, y, { width: 117, align: "right" }); y += 18; };
    row(inv.description ?? "eszy subscription", m(inv.subtotal_minor ?? inv.amount_minor));
    for (const t of inv.taxes ?? []) row(`${t.name} ${t.rateBp / 100}%`, m(t.amountMinor));
    doc.moveTo(48, y).lineTo(547, y).strokeColor("#dddddd").stroke(); y += 6;
    row("Total paid", m(inv.amount_minor), true);
    doc.end();
  });
}
