/** ClickUp-like colours. The same text always gets the same colour, so a tag or person is recognisable at a glance. */
export const PALETTE = ["#2563eb", "#0891b2", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0d9488", "#9333ea", "#c2410c", "#4f46e5", "#be123c", "#0369a1"];
export const toneFor = (text: string) => PALETTE[[...(text || "?")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % PALETTE.length];
/** Project status colours: green running, orange waiting on money, yellow paused, grey ended. */
export const STATUS_TONES: Record<string, string> = { active: "#16a34a", awaiting_payment: "#ea580c", paused: "#ca8a04", ended: "#64748b" };
