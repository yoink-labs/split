import { useCallback, useEffect } from "react";
import { allocate, balances, entryPayers, isSpend, moneyCompact, settlementEntry, sign, type Expense } from "./data";
import { convert, fx, type FxCache, today, useFxVersion, useHomeCurrency, useRates } from "./fx";

function historicPair(entry: Expense) {
  return [entry.exchange?.statementAmount !== undefined ? entry.exchange.target : entry.currency, entry.createdAt.slice(0, 10)] as const;
}

export function useLedgerRates(entries: Expense[], groupCurrencies: string[]) {
  const [home] = useHomeCurrency();
  useRates([...groupCurrencies, ...entries.flatMap((entry) => [entry.currency, historicPair(entry)[0]])], home);
  const date = today();
  const keys = new Set<string>();
  for (const entry of entries) {
    const [base, day] = historicPair(entry);
    if (entry.exchange?.target !== home && base !== home && /^\d{4}-\d\d-\d\d$/.test(day) && day < date) keys.add(base + "@" + day);
  }
  const schedule = [...keys].sort().reverse().join(",");
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const keys = schedule.split(",").filter(Boolean);
      for (let start = 0; start < keys.length && !cancelled; start += 4) {
        await Promise.all(keys.slice(start, start + 4).map((key) => {
          const [base, day] = key.split("@");
          return fx.historical(base, home, day);
        }));
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [home, schedule]);
}

export function memberBalances(entries: Expense[], memberID: string, includePending = true) {
  const codes = new Set(entries.map((entry) => entry.exchange?.target ?? entry.currency));
  return Object.fromEntries([...codes].map((code) => [code, balances(entries, code, { includePending })[memberID] ?? 0]));
}

/**
 * The rate `projectHomeEntry` uses for a foreign entry, and where it came from: the exchange stored
 * with the expense, the published rate for the expense date, or (when that is unavailable) the latest
 * published or your own rate.
 */
export function homeRate(entry: Expense, home: string, cache: FxCache):
  | { rateE8: number; date: string; source: string; kind: "stored" | "dated" | "latest" | "manual" }
  | null {
  if (historicPair(entry)[0] === home && entry.exchange?.target !== home) return null;
  if (entry.exchange?.target === home) return { ...entry.exchange, kind: "stored" };
  const [base, day] = historicPair(entry);
  const dated = cache.published(base, home, day);
  if (dated) return { ...dated, kind: "dated" };
  const latest = cache.published(base, home);
  if (latest) return { ...latest, kind: "latest" };
  const own = cache.rate(base, home);
  return own ? { ...own, kind: own.source === "Manual" ? "manual" : "latest" } : null;
}

export function projectHomeEntry(entry: Expense, home: string, cache: FxCache): Expense | null {
  if (entry.exchange?.statementAmount !== undefined) {
    return projectHomeEntry({ ...entry, ...settlementEntry(entry) }, home, cache);
  }
  if (entry.currency === home) return entry.exchange ? { ...entry, exchange: undefined } : entry;
  if (entry.exchange?.target === home) return { ...entry, ...settlementEntry(entry) };
  const quote = homeRate(entry, home, cache);
  if (!quote) return null;
  try {
    const amount = convert(entry.amount, quote.rateE8);
    const distribute = (weights: number[]) => amount === 0 ? weights.map(() => 0) : allocate(amount, weights, Number.MAX_SAFE_INTEGER);
    const shares = distribute(entry.splits.map((split) => split.amount));
    const payers = entry.payers?.length ? distribute(entry.payers.map((payer) => payer.amount)) : undefined;
    return {
      ...entry, amount, currency: home, exchange: undefined,
      splits: entry.splits.map((split, index) => ({ ...split, amount: shares[index] })),
      payers: payers && entry.payers?.map((payer, index) => ({ ...payer, amount: payers[index] })),
    };
  } catch {
    return null;
  }
}

export function entryIsEstimated(entry: Expense, home: string) {
  return historicPair(entry)[0] !== home;
}

export function useHomeMoney() {
  const [home] = useHomeCurrency();
  const version = useFxVersion();

  const format = (amount: number, approximate = false, signed = false) =>
    (approximate ? "≈ " : "") + (amount < 0 ? "−" : signed && amount > 0 ? "+" : "") + moneyCompact(Math.abs(amount), home);
  const project = useCallback((entry: Expense) => projectHomeEntry(entry, home, fx), [home, version]);
  const entry = (expense: Expense, amount = expense.amount) => {
    if (amount === 0 || (expense.currency === home && expense.exchange?.statementAmount === undefined)) return format(amount);
    if (amount === expense.amount) {
      const projected = project(expense);
      return projected ? format(projected.amount, entryIsEstimated(expense, home)) : "Rate unavailable";
    }
    try {
      if (expense.exchange?.statementAmount !== undefined && Math.abs(amount) <= expense.amount) {
        const projected = project(expense);
        if (!projected) return "Rate unavailable";
        const portion = projected.amount === 0 ? 0 : allocate(projected.amount, [Math.abs(amount), expense.amount - Math.abs(amount)], Number.MAX_SAFE_INTEGER)[0];
        return format(Math.sign(amount) * portion, entryIsEstimated(expense, home));
      }
      const quote = homeRate(expense, home, fx);
      return quote ? format(convert(amount, quote.rateE8), true) : "Rate unavailable";
    } catch {
      return "Rate unavailable";
    }
  };
  const portion = (expense: Expense, memberID: string, paid = false) => {
    const projected = project(expense);
    if (!projected) return "Rate unavailable";
    const portions = paid ? entryPayers(projected) : projected.splits;
    return format(portions.find((part) => part.memberID === memberID)?.amount ?? 0, entryIsEstimated(expense, home));
  };
  const total = (amounts: Record<string, number>) => fx.total(amounts, home);
  const totalText = (amounts: Record<string, number>, signed = false) => {
    const result = total(amounts);
    return result.missing.length ? "Rate unavailable" : format(result.amount, !!result.quotes.length, signed);
  };
  const spend = (entries: Expense[]) => {
    const expenses = entries.filter(isSpend);
    const projected = expenses.map(project);
    return projected.some((entry) => !entry)
      ? "Rate unavailable"
      : format(projected.reduce((sum, entry) => sum + (entry ? sign(entry) * entry.amount : 0), 0), expenses.some((entry) => entryIsEstimated(entry, home)));
  };
  return { home, format, project, entry, portion, total, totalText, spend };
}
