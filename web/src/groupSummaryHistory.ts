import { entryPayers, type Expense } from "./data";

export function involves(entry: Expense, memberID: string) {
  return [...entryPayers(entry), ...entry.splits].some((part) => part.memberID === memberID);
}

export const sumBy = (parts: { memberID: string; amount: number }[], id: string) =>
  parts.filter((p) => p.memberID === id).reduce((s, p) => s + p.amount, 0);

export const historyOrders = {
  share: "Your share, highest first",
  total: "Total cost, highest first",
  newest: "Newest first",
  oldest: "Oldest first",
};
export type HistoryOrder = keyof typeof historyOrders;

// Input is oldest first. Keep that order for ties and compare only like currencies.
export function personalHistory(
  entries: Expense[], projected: ReadonlyMap<string, Expense | null>, memberID: string,
  includeAll: boolean, order: HistoryOrder,
) {
  const rows = entries.filter((e) => includeAll || involves(e, memberID));
  if (order === "oldest") return rows;
  if (order === "newest") return rows.reverse();
  return rows.map((entry) => {
    const preferred = projected.get(entry.id);
    const value = preferred ?? entry;
    const amount = order === "share" ? sumBy(value.splits, memberID) : value.amount;
    return {
      entry, currency: preferred ? "" : entry.currency,
      payment: Number(entry.kind === "settlement"),
      cost: entry.kind === "refund" ? -amount : amount,
    };
  }).sort((a, b) => a.payment - b.payment || a.currency.localeCompare(b.currency) || b.cost - a.cost)
    .map(({ entry }) => entry);
}
