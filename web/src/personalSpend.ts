import type { AnalyticsRow } from "./analytics";
import { categoryMeta } from "./categories";
import { categoryChartColor, chartColor } from "./chartColors";
import { entryPayers, sign, type Group } from "./data";

export type SpendWindow = "month" | "last30";
export type SpendBasis = "share" | "paid";
export type SpendSort = "date_desc" | "date_asc" | "amount_desc" | "amount_asc";
export type PersonalSpendRow = AnalyticsRow & { paid: number | null; nativePaid: number; converted: boolean };

export function spendRange(window: SpendWindow, to: string) {
  const from = window === "month"
    ? `${to.slice(0, 7)}-01`
    : new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

export function personalSpendRows(rows: AnalyticsRow[], seats: ReadonlyMap<string, string>, home: string): PersonalSpendRow[] {
  return rows.flatMap((row) => {
    const seat = seats.get(row.entry.groupID);
    if (!seat) return [];
    const paidBySeat = (entry: AnalyticsRow["entry"]) => sign(entry) * entryPayers(entry)
      .reduce((sum, part) => sum + (part.memberID === seat ? part.amount : 0), 0);
    return [{ ...row, paid: row.home ? paidBySeat(row.home) : null, nativePaid: paidBySeat(row.entry),
      converted: row.home !== null && (row.estimated || row.entry.currency !== home) }];
  });
}

export function spendPortion(row: PersonalSpendRow, basis: SpendBasis) {
  return basis === "paid" ? { amount: row.paid, native: row.nativePaid } : { amount: row.amount, native: row.original };
}

export type SpendSummary = ReturnType<typeof summarizeSpend>;

export function summarizeSpend(rows: readonly PersonalSpendRow[], basis: SpendBasis = "share") {
  let amount = 0;
  let paid = 0;
  let excluded = 0;
  let pending = 0;
  let converted = false;
  for (const row of rows) {
    const portion = spendPortion(row, basis).amount;
    if (portion === null) {
      excluded++;
      continue;
    }
    amount += portion;
    paid += row.paid ?? 0;
    if (row.entry.pending) pending += portion;
    converted ||= row.converted;
  }
  return { amount: rows.length > 0 && excluded === rows.length ? null : amount, paid, excluded, pending, converted };
}

export type SpendSlice = SpendSummary & { id: string; name: string; color: string; rows: PersonalSpendRow[] };
export type GroupSpendSlice = SpendSlice & { children: SpendSlice[] };

function bucketRows(rows: PersonalSpendRow[], key: (row: PersonalSpendRow) => string) {
  const buckets = new Map<string, PersonalSpendRow[]>();
  for (const row of rows) {
    const id = key(row);
    const bucket = buckets.get(id);
    if (bucket) bucket.push(row);
    else buckets.set(id, [row]);
  }
  return buckets;
}

function bySpend(a: SpendSlice, b: SpendSlice) {
  if (a.amount === null && b.amount !== null) return 1;
  if (b.amount === null && a.amount !== null) return -1;
  return (b.amount ?? 0) - (a.amount ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

function categorySlices(rows: PersonalSpendRow[], basis: SpendBasis): SpendSlice[] {
  return [...bucketRows(rows, (row) => row.category)].map(([id, rows]) => ({
    id, name: categoryMeta(id).label, color: categoryChartColor(id), rows, ...summarizeSpend(rows, basis),
  })).sort(bySpend);
}

export function windowedSpend(rows: PersonalSpendRow[], groups: ReadonlyMap<string, Group>, window: SpendWindow, today: string, basis: SpendBasis = "share") {
  const { from, to } = spendRange(window, today);
  const included = rows.filter((row) => row.day >= from && row.day <= to && spendPortion(row, basis).native !== 0);
  const groupColors = new Map([...groups.keys()].sort().map((id, index) => [id, chartColor(index)]));
  const groupSlices = [...bucketRows(included, (row) => row.entry.groupID)].map(([id, rows]): GroupSpendSlice => ({
    id, name: groups.get(id)?.name ?? id, color: groupColors.get(id) ?? chartColor(0), rows,
    children: categorySlices(rows, basis), ...summarizeSpend(rows, basis),
  })).sort(bySpend);
  return { rows: included, categories: categorySlices(included, basis), groups: groupSlices, ...summarizeSpend(included, basis) };
}

export function sortSpendRows(rows: readonly PersonalSpendRow[], sort: SpendSort, basis: SpendBasis = "share") {
  return sortMeasuredSpend(rows, sort, row => spendPortion(row, basis).amount);
}

export function sortMeasuredSpend<T extends Pick<AnalyticsRow, "entry">>(
  rows: readonly T[], sort: SpendSort, amount: (row: T) => number | null,
) {
  const newest = (a: T, b: T) =>
    b.entry.createdAt.localeCompare(a.entry.createdAt) || b.entry.id.localeCompare(a.entry.id);
  return [...rows].sort((a, b) => {
    if (sort === "date_desc") return newest(a, b);
    if (sort === "date_asc") return newest(b, a);
    const x = amount(a);
    const y = amount(b);
    if (x === null || y === null) {
      if (x === y) return newest(a, b);
      return x === null ? 1 : -1;
    }
    return (sort === "amount_desc" ? y - x : x - y) || newest(a, b);
  });
}
