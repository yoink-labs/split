import { expenseTripPhase, tripPhaseLabels } from "../../worker/src/tripPhases";
import { categoryMeta } from "./categories";
import { entryPayers, memberName, settlementEntry, sign, type Expense, type Group } from "./data";

export type TransactionStatus = "all" | "receipt" | "open" | "recurring" | "pending" | "refund";
export type TransactionType = "" | Expense["kind"];

export const openItems = (entry: Expense) => entry.bill && !entry.bill.closed
  ? entry.bill.items.filter((item) => !item.memberIDs.length).length : 0;

export function transactionTitle(g: Group, entry: Expense) {
  return entry.kind === "settlement"
    ? `Payment to ${entry.splits.map((part) => memberName(g, part.memberID)).join(", ")}`
    : entry.title;
}

export function transactionPayerNames(g: Group, entry: Expense) {
  return entryPayers(entry).map((part) => memberName(g, part.memberID)).join(", ");
}

export function transactionPosition(entry: Expense, id?: string) {
  const involved = !!id && [...entryPayers(entry), ...entry.splits].some((part) => part.memberID === id);
  if (!involved || entry.handled || entry.kind === "settlement") return { involved, net: 0, currency: entry.currency };
  const settled = settlementEntry(entry);
  const paid = entryPayers(settled).reduce((sum, part) => sum + (part.memberID === id ? part.amount : 0), 0);
  const share = settled.splits.reduce((sum, part) => sum + (part.memberID === id ? part.amount : 0), 0);
  return { involved, net: sign(entry) * (paid - share), currency: settled.currency };
}

export function transactionCategory(entry: Expense) {
  return entry.kind === "settlement" ? "" : categoryMeta(entry.category).id;
}

// Use the same local calendar day as shortDate in the transaction table.
function transactionDay(stamp: string) {
  const date = new Date(stamp);
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function filterTransactions(g: Group, entries: Expense[], filters: {
  search?: string;
  category?: string;
  payer?: string;
  person?: string;
  status?: TransactionStatus;
  type?: TransactionType;
  phase?: string;
  from?: string;
  to?: string;
  memberID?: string;
  perspectiveID?: string;
  involved?: boolean;
  owes?: boolean;
}) {
  const { payer, person, status, type, phase, from, to, memberID, perspectiveID, involved, owes } = filters;
  const term = filters.search?.trim().toLowerCase();
  const category = filters.category && categoryMeta(filters.category).id;
  const byID = term ? new Map(entries.map((entry) => [entry.id, entry])) : undefined;

  return entries.filter((entry) => {
    if (type && entry.kind !== type) return false;
    if (phase && expenseTripPhase(g, entry) !== phase) return false;
    if (category && transactionCategory(entry) !== category) return false;
    if (payer && !entryPayers(entry).some((part) => part.memberID === payer)) return false;
    if (person && !entry.splits.some((part) => part.memberID === person)) return false;
    if (perspectiveID && ![...entryPayers(entry), ...entry.splits].some(
      (part) => part.memberID === perspectiveID && part.amount > 0,
    )) return false;
    if (from || to) {
      const day = transactionDay(entry.createdAt);
      if ((from && day < from) || (to && day > to)) return false;
    }
    const hasReceipt = !!entry.bill || !!entry.receiptIDs?.length;
    const recurring = entry.recurrence && entry.recurrence !== "off" ? entry.recurrence : "";
    if (status === "receipt" && !hasReceipt) return false;
    if (status === "open" && !openItems(entry)) return false;
    if (status === "recurring" && !recurring) return false;
    if (status === "pending" && !entry.pending) return false;
    if (status === "refund" && entry.kind !== "refund") return false;
    if (involved || owes) {
      const mine = transactionPosition(entry, memberID);
      if ((involved && !mine.involved) || (owes && mine.net >= 0)) return false;
    }
    if (!term) return true;

    const original = entry.refundOf ? byID?.get(entry.refundOf) : undefined;
    const entryPhase = expenseTripPhase(g, entry);
    const open = openItems(entry);
    return [
      entry.id, entry.title, transactionTitle(g, entry), entry.notes,
      entry.category, entry.kind === "settlement" ? "Settlement" : categoryMeta(entry.category).label,
      transactionPayerNames(g, entry),
      original && `of ${original.title}`,
      entry.kind === "refund" && (entry.refundOf ? "Refund" : "Credit"),
      entry.pending && "Pending", entry.pending && entry.pendingNote,
      entry.handled && "Handled", !!entry.combinedCount && "Combined",
      hasReceipt && "Has receipt", open > 0 && `${open} open · Needs claiming`,
      recurring && `Recurring · ${recurring}`,
      entryPhase && tripPhaseLabels[entryPhase],
    ].some((value) => typeof value === "string" && value.toLowerCase().includes(term));
  });
}
