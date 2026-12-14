import { expenseTripPhase, tripPhaseLabels } from "../../worker/src/tripPhases";
import type { ReactNode } from "react";
import { signedExpenseShare } from "./analytics";
import { moneyCompact, sign, type Expense, type Group, type Person } from "./data";
import { memberEntryShareNote } from "./groupPerspective";
import { entryIsEstimated, useHomeMoney } from "./homeMoney";
import { handledDetail, handledTitle } from "./handledStatus";
import { LedgerRows, type LedgerRowData } from "./ledgerRows";
import { ledgerAmountText } from "./ledgerPresentation";
import { openItems, transactionPayerNames, transactionPeople, transactionTitle } from "./transactionFilters";
import "./analytics.css";

export interface ExtraColumn {
  header: string;
  cell: (entry: Expense) => ReactNode;
}

interface TransactionTableProps {
  g: Group;
  entries: Expense[];
  /** Every entry in the group, so a refund can name its original even when filters hide it. */
  all?: Expense[];
  label: string;
  pageSize?: number;
  inspectedID?: string;
  onInspect: (id: string) => void;
  extra?: ExtraColumn;
  selectRow?: (entry: Expense) => ReactNode;
  viewAll?: { to: string; label: string };
  header?: ReactNode;
  empty?: string;
  /** `compact` uses a shorter frame for panels on the Overview and Analytics tabs. */
  size?: "full" | "compact";
  share?: { memberID: string; label: string };
  perspective?: { member: Person; isMe: boolean };
}

export function TransactionTable({
  g, entries, all = entries, label, selectRow, pageSize = 50, inspectedID, onInspect, extra, viewAll, header,
  empty = "No transactions yet.", size = "full", share, perspective,
}: TransactionTableProps) {
  const compact = size === "compact";
  const hasPayments = entries.some(entry => entry.kind === "settlement");
  const paymentsOnly = hasPayments && entries.every(entry => entry.kind === "settlement");
  const amounts = paymentsOnly ? "Payment amount"
    : share && (hasPayments ? `${share.label} / payment` : share.label);
  const mobileAmounts = paymentsOnly ? "Payment" : share && (hasPayments ? "Share / payment" : "Share");
  const { home, project } = useHomeMoney();
  const originals = new Map(all.map((entry) => [entry.id, entry]));
  const rows: LedgerRowData[] = entries.map((entry) => {
    const payment = entry.kind === "settlement";
    const refund = entry.kind === "refund";
    const original = refund && entry.refundOf ? originals.get(entry.refundOf) : undefined;
    const phase = expenseTripPhase(g, entry);
    const open = openItems(entry);
    const source = transactionPayerNames(g, entry);
    const projected = project(entry);
    const multiplier = payment ? 1 : compact ? sign(entry) : refund ? 1 : -1;
    const estimated = entryIsEstimated(entry, home);
    const foreign = entry.currency !== home || estimated;
    const cents = (sourceEntry: Expense) => share && !payment
      ? signedExpenseShare(sourceEntry, share.memberID)
      : multiplier * sourceEntry.amount;
    const originalCents = cents(entry);
    const shareNote = perspective ? memberEntryShareNote(entry, perspective.member, perspective.isMe) : null;
    const annotations = [
      shareNote && <span key="pov-share" className="ledger-pov-share">{shareNote}</span>,
      phase && phase !== "during" && <span key="phase" className="tag">{tripPhaseLabels[phase]}</span>,
      refund && <span key="refund-kind" className="tag tag-refund">{entry.refundOf ? "Refund" : "Credit"}</span>,
      original && <button key="refund" type="button" className="ledger-refund-of" onClick={() => onInspect(original.id)}>of {original.title}</button>,
      entry.pendingNote && entry.pending && <span key="pending" className="ledger-pending-note">{entry.pendingNote}</span>,
      !!entry.combinedCount && <span key="combined" className="tag">Combined</span>,
      entry.handled && <span key="handled" className="tag tag-pos" title={handledDetail(entry)}>{handledTitle(entry)}</span>,
      open > 0 && <span key="open" className="tag tag-warn">{open} open</span>,
      !open && (entry.bill || !!entry.receiptIDs?.length) && <span key="receipt" className="tag">Receipt</span>,
      !!entry.commentCount && <span key="comments">{entry.commentCount} {entry.commentCount === 1 ? "comment" : "comments"}</span>,
      entry.recurrence && entry.recurrence !== "off" && <span key="recurrence" className="tag tag-primary">{entry.recurrence}</span>,
    ].filter(Boolean);
    return {
      entry,
      description: transactionTitle(g, entry),
      source,
      people: transactionPeople(g, entry),
      type: payment ? "Payment" : refund ? (entry.refundOf ? "Refund" : "Credit") : "Expense",
      amount: {
        cents: projected ? cents(projected) : originalCents,
        currency: projected?.currency ?? entry.currency,
        approximate: !!projected && (compact ? estimated : foreign),
        unavailable: !projected,
      },
      original: !projected ? "Rate unavailable"
        : foreign ? compact || payment
          ? `Original ${originalCents < 0 ? "−" : ""}${moneyCompact(Math.abs(originalCents), entry.currency)}`
          : ledgerAmountText({ cents: originalCents, currency: entry.currency }) : undefined,
      amountNote: entry.paymentStatus === "pending" ? "Awaiting approval" : entry.paymentStatus === "approved" ? "Approved"
        : entry.pending ? "Pending" : undefined,
      metadata: annotations.length ? annotations : undefined,
    };
  });
  return <div className={compact ? "card txn-card txn-compact" : "card txn-card"}>
    <LedgerRows spending={compact} rows={rows} label={label} sourceLabel="People" pageSize={pageSize} empty={empty}
      amountLabel={amounts} mobileAmountLabel={mobileAmounts}
      selectedID={inspectedID} onInspect={onInspect} selectRow={selectRow} extra={extra} viewAll={viewAll} header={header} />
  </div>;
}
