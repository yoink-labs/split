import { dailyCosts } from "../../worker/src/ledger";
import type { Expense } from "./data";

export interface CostItem {
  id: string;
  title: string;
  amount: number;
  category?: string;
}

export interface CostDay {
  date: string;
  amount: number;
  items: CostItem[];
}

/** Sum the same per-person nightly portions used by the ledger, before filtering by date. */
export function dailySeries(entries: Expense[], memberID: string, from: string, to: string) {
  const dates = new Map<string, Map<string, CostDay>>();
  for (const entry of entries) {
    if (entry.kind === "settlement") continue;
    const perDay = new Map<string, number>();
    for (const split of entry.splits) {
      if (memberID && split.memberID !== memberID) continue;
      for (const row of dailyCosts([{ ...entry, splits: [split] }], split.memberID)) {
        if ((from && row.day < from) || (to && row.day > to)) continue;
        perDay.set(row.day, (perDay.get(row.day) ?? 0) + row.amount);
      }
    }
    if (!perDay.size) continue;
    const series = dates.get(entry.currency) ?? new Map<string, CostDay>();
    dates.set(entry.currency, series);
    for (const [date, amount] of perDay) {
      const day = series.get(date) ?? { date, amount: 0, items: [] as CostItem[] };
      day.amount += amount;
      day.items.push({ id: entry.id, title: entry.title, category: entry.category, amount });
      series.set(date, day);
    }
  }
  return dates;
}
