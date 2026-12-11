import { handledProgress } from "../../worker/src/ledger";
import type { Expense } from "./data";

/** How a handled expense sits against balances: "resolved" no longer changes anyone's balance; "difference" still counts what people paid beyond or short of their share. */
export function handledStatus(entry: Expense): "resolved" | "difference" | undefined {
  if (!entry.handled) return undefined;
  return handledProgress(entry)?.some((line) => line.difference !== 0) ? "difference" : "resolved";
}

/** Short label for lists. */
export const handledTitle = (entry: Expense) =>
  ({ resolved: "Resolved", difference: "Handled · difference open" } as const)[handledStatus(entry) ?? "resolved"];

/** Longer label for reports. */
export const handledDetail = (entry: Expense) => handledStatus(entry) === "difference"
  ? "Handled outside Split: only the difference from what was already paid counts in balances"
  : "Resolved: handled outside Split, not in balances";
