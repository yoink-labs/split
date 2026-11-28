import { dailyCosts } from "../../worker/src/ledger";
import { categoryMeta } from "./categories";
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

/** Keep opposite-signed category totals on opposite sides of the zero line. */
export function categoryStacks(amounts: ReadonlyMap<string, number>, categories: string[]) {
  let positive = 0;
  let negative = 0;
  const segments = categories.flatMap(id => {
    const amount = amounts.get(id) ?? 0;
    if (!amount) return [];
    const top = amount > 0 ? positive + amount : negative;
    if (amount > 0) positive += amount;
    else negative += amount;
    return [{ id, amount, top }];
  });
  return { segments, positive, negative };
}

export function filterDailyCategories(source: CostDay[], hidden: ReadonlySet<string>) {
  const categories = [...new Set(source.flatMap(day => day.items.map(item => categoryMeta(item.category).id)))].sort();
  const days = source.map(day => {
    const parts = new Map<string, number>();
    const items = day.items.filter(item => {
      const id = categoryMeta(item.category).id;
      if (hidden.has(id)) return false;
      parts.set(id, (parts.get(id) ?? 0) + item.amount);
      return true;
    });
    const stack = categoryStacks(parts, categories);
    return { date: day.date, items, amount: stack.positive + stack.negative, ...stack };
  });
  return { categories, days };
}
