import { categoryMeta } from "./categories";
import { entryPayers, moneyCompact, sign, type Expense } from "./data";
import { entryIsEstimated } from "./homeMoney";

export type LedgerSortField = "date" | "description" | "source" | "amount";
export type LedgerSort = { field: LedgerSortField; ascending: boolean };
export const newestFirst: LedgerSort = { field: "date", ascending: false };

export interface LedgerAmount {
  cents: number;
  currency: string;
  approximate?: boolean;
  unavailable?: boolean;
}

interface SortableRow {
  entry: Expense;
  description: string;
  source: string;
  amount: LedgerAmount;
}

export function nextLedgerSort(sort: LedgerSort, field: LedgerSortField): LedgerSort {
  const ascending = sort.field === field ? !sort.ascending : field === "description" || field === "source";
  return { field, ascending };
}

export function sortLedgerRows<T extends SortableRow>(rows: readonly T[], sort: LedgerSort): T[] {
  return [...rows].sort((a, b) => {
    const time = Date.parse(b.entry.createdAt) - Date.parse(a.entry.createdAt);
    let comparison = 0;
    switch (sort.field) {
      case "date":
        comparison = -time;
        break;
      case "description":
        comparison = a.description.localeCompare(b.description);
        break;
      case "source":
        comparison = a.source.localeCompare(b.source);
        break;
      case "amount": {
        // Unpriced amounts stay below comparable totals in either direction.
        const unavailable = Number(!!a.amount.unavailable) - Number(!!b.amount.unavailable);
        if (unavailable) return unavailable;
        const currencies = a.amount.currency.localeCompare(b.amount.currency);
        if (currencies) return currencies;
        comparison = a.amount.cents - b.amount.cents;
        break;
      }
    }
    return (sort.ascending ? comparison : -comparison) || time || a.entry.id.localeCompare(b.entry.id);
  });
}

export function ledgerAmountSign(cents: number) {
  return cents < 0 ? "−" : cents > 0 ? "+" : "";
}

export function ledgerAmountText({ cents, currency, approximate }: LedgerAmount) {
  return (approximate ? "≈ " : "") + ledgerAmountSign(cents) + moneyCompact(Math.abs(cents), currency);
}

export function ledgerCategory(entry: Expense) {
  return categoryMeta(entry.kind === "settlement" ? "Settlement" : entry.category);
}

export type SpendBasis = "share" | "paid";

export function personalLedgerAmounts(
  entry: Expense, projected: Expense | null, seat: string | undefined, paid: number, share: number, home: string,
  spendBasis?: SpendBasis,
) {
  function signedAmount(paidAmount: number, shareAmount: number) {
    if (entry.kind === "settlement") return shareAmount - paidAmount;
    const portion = spendBasis === "paid" ? paidAmount : shareAmount;
    return (spendBasis ? sign(entry) : -sign(entry)) * portion;
  }

  const converted = !!projected && (entry.currency !== projected.currency || entryIsEstimated(entry, home));
  const usable = projected && (!converted || !!seat);
  const original = { cents: signedAmount(paid, share) || 0, currency: entry.currency };
  if (!usable) return { amount: { ...original, unavailable: true }, original, conversion: "" };

  const projectedPaid = seat ? entryPayers(projected).reduce(
    (total, payer) => total + (payer.memberID === seat ? payer.amount : 0), 0,
  ) : paid;
  const projectedShare = seat ? projected.splits.reduce(
    (total, split) => total + (split.memberID === seat ? split.amount : 0), 0,
  ) : share;
  const locked = converted && entry.exchange?.target === projected.currency;
  const amount: LedgerAmount = {
    cents: signedAmount(projectedPaid, projectedShare) || 0,
    currency: projected.currency,
    approximate: entryIsEstimated(entry, home) && !locked,
  };
  const conversion = converted
    ? `Converted to ${projected.currency}${locked ? entry.exchange?.statementAmount !== undefined ? " at the statement amount" : " at a locked rate" : ""}`
    : "";
  return { amount, original, conversion };
}

const personalHashPrefix = "#personal-transaction-";

export function personalTransactionHash(id: string, basis?: SpendBasis) {
  const suffix = basis ? `?basis=${basis}` : "";
  return personalHashPrefix + encodeURIComponent(id) + suffix;
}

export function personalTransactionFromHash(hash: string): { id: string; basis?: SpendBasis } {
  if (!hash.startsWith(personalHashPrefix)) return { id: "" };
  const [encodedID, query] = hash.slice(personalHashPrefix.length).split("?");
  const basis = new URLSearchParams(query).get("basis");
  try {
    return { id: decodeURIComponent(encodedID), basis: basis === "paid" || basis === "share" ? basis : undefined };
  } catch {
    return { id: "" };
  }
}
