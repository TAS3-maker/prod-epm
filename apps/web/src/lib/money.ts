import { formatMoney } from "@eszy/shared";

/** Money in more than one currency: one amount per currency, never added across currencies. */
export type Amounts = { c: string; m: number | string }[];

/** "USD 6,400 · GBP 2,000", or the fallback when there's nothing. */
export function fmtAmounts(a: Amounts | null | undefined, empty = "—", suffix = "") {
  const parts = (a ?? []).filter((x) => Number(x.m)).map((x) => `${formatMoney(Number(x.m), x.c)}${suffix}`);
  return parts.length ? parts.join(" · ") : empty;
}

/** Adds lists of per-currency amounts together, currency by currency. */
export function sumAmounts(lists: (Amounts | null | undefined)[]): Amounts {
  const by = new Map<string, number>();
  for (const l of lists) for (const x of l ?? []) by.set(x.c, (by.get(x.c) ?? 0) + Number(x.m));
  return [...by.entries()].filter(([, m]) => m).map(([c, m]) => ({ c, m }));
}

/** A rough number to sort by: the largest single amount. */
export const amountsSort = (a: Amounts | null | undefined) => Math.max(0, ...(a ?? []).map((x) => Number(x.m)));
