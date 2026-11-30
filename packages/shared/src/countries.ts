/** Countries people pick on leads and clients: ISO code, English name and the usual currency. */
export const COUNTRIES: { code: string; name: string; currency: string }[] = [
  ["AE", "United Arab Emirates", "AED"], ["AR", "Argentina", "ARS"], ["AT", "Austria", "EUR"], ["AU", "Australia", "AUD"], ["BD", "Bangladesh", "BDT"],
  ["BE", "Belgium", "EUR"], ["BG", "Bulgaria", "BGN"], ["BH", "Bahrain", "BHD"], ["BR", "Brazil", "BRL"], ["CA", "Canada", "CAD"],
  ["CH", "Switzerland", "CHF"], ["CL", "Chile", "CLP"], ["CN", "China", "CNY"], ["CO", "Colombia", "COP"], ["CY", "Cyprus", "EUR"],
  ["CZ", "Czechia", "CZK"], ["DE", "Germany", "EUR"], ["DK", "Denmark", "DKK"], ["EE", "Estonia", "EUR"], ["EG", "Egypt", "EGP"],
  ["ES", "Spain", "EUR"], ["FI", "Finland", "EUR"], ["FR", "France", "EUR"], ["GB", "United Kingdom", "GBP"], ["GH", "Ghana", "GHS"],
  ["GR", "Greece", "EUR"], ["HK", "Hong Kong", "HKD"], ["HR", "Croatia", "EUR"], ["HU", "Hungary", "HUF"], ["ID", "Indonesia", "IDR"],
  ["IE", "Ireland", "EUR"], ["IL", "Israel", "ILS"], ["IN", "India", "INR"], ["IT", "Italy", "EUR"], ["JO", "Jordan", "JOD"],
  ["JP", "Japan", "JPY"], ["KE", "Kenya", "KES"], ["KR", "South Korea", "KRW"], ["KW", "Kuwait", "KWD"], ["LK", "Sri Lanka", "LKR"],
  ["LT", "Lithuania", "EUR"], ["LU", "Luxembourg", "EUR"], ["LV", "Latvia", "EUR"], ["MA", "Morocco", "MAD"], ["MT", "Malta", "EUR"],
  ["MU", "Mauritius", "MUR"], ["MX", "Mexico", "MXN"], ["MY", "Malaysia", "MYR"], ["NG", "Nigeria", "NGN"], ["NL", "Netherlands", "EUR"],
  ["NO", "Norway", "NOK"], ["NP", "Nepal", "NPR"], ["NZ", "New Zealand", "NZD"], ["OM", "Oman", "OMR"], ["PE", "Peru", "PEN"],
  ["PH", "Philippines", "PHP"], ["PK", "Pakistan", "PKR"], ["PL", "Poland", "PLN"], ["PT", "Portugal", "EUR"], ["QA", "Qatar", "QAR"],
  ["RO", "Romania", "RON"], ["RS", "Serbia", "RSD"], ["SA", "Saudi Arabia", "SAR"], ["SE", "Sweden", "SEK"], ["SG", "Singapore", "SGD"],
  ["SI", "Slovenia", "EUR"], ["SK", "Slovakia", "EUR"], ["TH", "Thailand", "THB"], ["TR", "Türkiye", "TRY"], ["TW", "Taiwan", "TWD"],
  ["UA", "Ukraine", "UAH"], ["US", "United States", "USD"], ["VN", "Vietnam", "VND"], ["ZA", "South Africa", "ZAR"],
].map(([code, name, currency]) => ({ code, name, currency }));

export const CURRENCIES = [...new Set(["USD", "EUR", "GBP", "INR", "AED", "AUD", "CAD", "SGD", "SAR", "JPY", "CHF", "NZD", "ZAR", ...COUNTRIES.map((c) => c.currency)])];

export const countryName = (code: string | null | undefined) => COUNTRIES.find((c) => c.code === (code ?? "").toUpperCase())?.name ?? (code || "");
export const countryCurrency = (code: string | null | undefined) => COUNTRIES.find((c) => c.code === (code ?? "").toUpperCase())?.currency ?? null;

/**
 * The tax registration number each country uses on invoices: the field label, an example and a lenient format check
 * (spaces, dots and dashes are ignored). Countries not listed use a plain "Tax ID" with no check.
 */
export const TAX_ID: Record<string, { label: string; tax: string; example: string; format: string; re?: RegExp }> = {
  IN: { label: "GSTIN", tax: "GST", example: "29ABCDE1234F1Z5", format: "15 characters: state code, PAN, entity number, Z, check", re: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/ },
  US: { label: "EIN", tax: "Sales tax (by state)", example: "12-3456789", format: "9 digits", re: /^\d{9}$/ },
  GB: { label: "VAT number", tax: "VAT", example: "GB123456789", format: "GB + 9 or 12 digits", re: /^(GB)?(\d{9}|\d{12})$/ },
  AE: { label: "TRN", tax: "VAT", example: "100123456700003", format: "15 digits", re: /^\d{15}$/ },
  SA: { label: "VAT number", tax: "VAT", example: "300123456700003", format: "15 digits, starting and ending with 3", re: /^3\d{13}3$/ },
  DE: { label: "USt-IdNr. (VAT)", tax: "VAT", example: "DE123456789", format: "DE + 9 digits", re: /^DE\d{9}$/ },
  FR: { label: "VAT number (TVA)", tax: "VAT", example: "FR12345678901", format: "FR + 2 characters + 9 digits", re: /^FR[0-9A-Z]{2}\d{9}$/ },
  NL: { label: "VAT number (btw)", tax: "VAT", example: "NL123456789B01", format: "NL + 9 digits + B + 2 digits", re: /^NL\d{9}B\d{2}$/ },
  IE: { label: "VAT number", tax: "VAT", example: "IE1234567T", format: "IE + 8 or 9 characters", re: /^IE\d[0-9A-Z+*]\d{5}[A-Z]{1,2}$/ },
  IT: { label: "Partita IVA (VAT)", tax: "VAT", example: "IT12345678901", format: "IT + 11 digits", re: /^IT\d{11}$/ },
  ES: { label: "NIF / VAT number", tax: "VAT", example: "ESX1234567X", format: "ES + 9 characters", re: /^ES[0-9A-Z]\d{7}[0-9A-Z]$/ },
  CA: { label: "GST/HST number", tax: "GST/HST", example: "123456789RT0001", format: "9 digits + RT + 4 digits", re: /^\d{9}RT\d{4}$/ },
  AU: { label: "ABN", tax: "GST", example: "51824753556", format: "11 digits", re: /^\d{11}$/ },
  NZ: { label: "GST number", tax: "GST", example: "123-456-789", format: "8 or 9 digits", re: /^\d{8,9}$/ },
  SG: { label: "GST reg. no. / UEN", tax: "GST", example: "200312345A", format: "" },
  JP: { label: "Invoice registration no.", tax: "Consumption tax", example: "T1234567890123", format: "T + 13 digits", re: /^T?\d{13}$/ },
  ZA: { label: "VAT number", tax: "VAT", example: "4123456789", format: "10 digits, starting with 4", re: /^4\d{9}$/ },
};
const PLAIN_TAX = { label: "Tax ID", tax: "Tax", example: "", format: "" };
export const taxIdInfo = (country: string | null | undefined) => TAX_ID[(country ?? "").toUpperCase()] ?? PLAIN_TAX;

/** A warning when a tax ID doesn't look like the country's format, or null. Never blocks saving. */
export function taxIdWarning(country: string | null | undefined, value: string | null | undefined): string | null {
  const t = TAX_ID[(country ?? "").toUpperCase()];
  if (!value?.trim() || !t?.re) return null;
  const v = value.toUpperCase().replace(/[\s.\-]/g, "");
  return t.re.test(v) ? null : `This doesn't look like a ${countryName(country)} ${t.label} (${t.format}, e.g. ${t.example}). It is saved anyway; check it before the first invoice.`;
}

/** Indian GST state codes: the first two digits of a GSTIN. The client's state decides CGST + SGST or IGST. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan",
  "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};
/** The state of an Indian GSTIN, or null. */
export const gstState = (taxId: string | null | undefined) => {
  const v = (taxId ?? "").toUpperCase().replace(/[\s.\-]/g, "");
  return /^\d{2}[A-Z0-9]{13}$/.test(v) ? GST_STATES[v.slice(0, 2)] ?? null : null;
};
