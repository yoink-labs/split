import { expenseTripPhase, tripPhaseLabels } from "../../worker/src/tripPhases";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { avatarStyleFor, categoryMeta } from "./categories";
import { entryPayers, memberName, moneyCompact, shortDate, type Expense, type Group } from "./data";
import { entryIsEstimated, useHomeMoney } from "./homeMoney";
import { LedgerRows, type LedgerRowData } from "./ledgerRows";
import { ledgerAmountText } from "./ledgerPresentation";
import { CategoryIcon } from "./ui";
import "./analytics.css";

export const openItems = (entry: Expense) => entry.bill && !entry.bill.closed
  ? entry.bill.items.filter((item) => !item.memberIDs.length).length : 0;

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
}

export function TransactionTable(props: TransactionTableProps) {
  return props.size === "compact" ? <CompactTransactions {...props} /> : <GroupTransactionRows {...props} />;
}

function GroupTransactionRows({
  g, entries, all = entries, label, selectRow, pageSize = 50, inspectedID, onInspect, extra, viewAll, header, empty = "No transactions yet.",
}: TransactionTableProps) {
  const { home, project } = useHomeMoney();
  const originals = new Map(all.map((entry) => [entry.id, entry]));
  const rows: LedgerRowData[] = entries.map((entry) => {
    const payment = entry.kind === "settlement";
    const refund = entry.kind === "refund";
    const original = refund && entry.refundOf ? originals.get(entry.refundOf) : undefined;
    const phase = expenseTripPhase(g, entry);
    const open = openItems(entry);
    const payers = entryPayers(entry).map(({ memberID }) => memberName(g, memberID));
    const projected = project(entry);
    const multiplier = refund ? 1 : -1;
    const foreign = entry.currency !== home || entryIsEstimated(entry, home);
    const source = payers.join(", ");
    const annotations = [
      phase && <span key="phase" className="tag">{tripPhaseLabels[phase]}</span>,
      original && <button key="refund" type="button" className="ledger-refund-of" onClick={() => onInspect(original.id)}>of {original.title}</button>,
      entry.pendingNote && entry.pending && <span key="pending" className="ledger-pending-note">{entry.pendingNote}</span>,
      !!entry.combinedCount && <span key="combined" className="tag">Combined</span>,
      entry.handled && <span key="handled" className="tag tag-pos">Handled</span>,
      open > 0 && <span key="open" className="tag tag-warn">{open} open</span>,
      !open && (entry.bill || !!entry.receiptIDs?.length) && <span key="receipt" className="tag">Receipt</span>,
      !!entry.commentCount && <span key="comments">{entry.commentCount} {entry.commentCount === 1 ? "comment" : "comments"}</span>,
      entry.recurrence && entry.recurrence !== "off" && <span key="recurrence" className="tag tag-primary">{entry.recurrence}</span>,
    ].filter(Boolean);
    return {
      entry,
      description: payment ? `Payment to ${entry.splits.map((split) => memberName(g, split.memberID)).join(", ")}` : entry.title,
      source,
      sourceColor: payers[0] ? avatarStyleFor(payers[0]).bg : undefined,
      type: payment ? "Payment" : refund ? (entry.refundOf ? "Refund" : "Credit") : "Expense",
      amount: {
        cents: multiplier * (projected?.amount ?? entry.amount),
        currency: projected?.currency ?? entry.currency,
        approximate: !!projected && foreign,
        unavailable: !projected,
      },
      original: projected && foreign ? ledgerAmountText({ cents: multiplier * entry.amount, currency: entry.currency }) : undefined,
      amountNote: entry.pending ? "Pending" : !projected ? "Rate unavailable" : undefined,
      metadata: annotations.length ? annotations : undefined,
    };
  });
  return <div className="card txn-card">
    <LedgerRows rows={rows} label={label} sourceLabel="Paid by" pageSize={pageSize} empty={empty}
      selectedID={inspectedID} onInspect={onInspect} selectRow={selectRow} extra={extra} viewAll={viewAll} header={header} />
  </div>;
}

/** Overview and drill-down panels keep their existing short, bounded frame. */
function CompactTransactions({
  g, entries, all = entries, label, selectRow, pageSize = 50, inspectedID, onInspect, extra, viewAll, header, empty = "No transactions yet.",
}: TransactionTableProps) {
  const homeMoney = useHomeMoney();
  const frame = useRef<HTMLDivElement>(null);
  const [requested, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(entries.length / pageSize));
  const page = Math.min(requested, pages - 1);
  const start = page * pageSize;
  const visible = entries.slice(start, start + pageSize);

  function go(next: number) {
    setPage(next);
    frame.current?.scrollTo({ top: 0 });
  }

  if (!entries.length) {
    return (
      <div className="card txn-card">
        {header && <div className="card-head txn-head">{header}</div>}
        <p className="txn-empty muted">{empty}</p>
        {viewAll && <footer className="txn-foot"><Link className="txn-all" to={viewAll.to}>{viewAll.label}</Link></footer>}
      </div>
    );
  }

  return (
    <div className="card txn-card txn-compact">
      {header && <div className="card-head txn-head">{header}</div>}
      <div ref={frame} className="txn-frame" tabIndex={0} role="region" aria-label={label}>
        <table className="ledger-table transaction-table txn-table">
          <thead>
            <tr>
              <th scope="col">Transaction</th>
              <th scope="col" className="ledger-number">Amount</th>
              <th scope="col" className="txn-col-date">Date</th>
              <th scope="col" className="txn-col-payer">Paid by</th>
              {extra && <th scope="col" className="ledger-number">{extra.header}</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map((entry) => {
              const phase = expenseTripPhase(g, entry);
              const payment = entry.kind === "settlement";
              const refund = entry.kind === "refund";
              const original = refund && entry.refundOf ? all.find((e) => e.id === entry.refundOf) : undefined;
              const title = payment ? `Payment to ${entry.splits.map((s) => memberName(g, s.memberID)).join(", ")}` : entry.title;
              const payers = entryPayers(entry).map((p) => memberName(g, p.memberID)).join(", ");
              const open = openItems(entry);
              const projected = homeMoney.project(entry);
              const foreign = entry.currency !== homeMoney.home;
              return (
                <tr key={entry.id} className={[inspectedID === entry.id ? "selected" : "", refund ? "refund-row" : "", entry.pending ? "pending-row" : ""].filter(Boolean).join(" ") || undefined}>
                  <td>
                    <div className="ledger-transaction">
                      {selectRow?.(entry)}
                      <CategoryIcon category={entry.category} settlement={payment} />
                      <div className="txn-title">
                        <button type="button" className="ledger-entry-link" onClick={() => onInspect(entry.id)}>{title}</button>
                        <div className="ledger-entry-meta muted">
                          <span className="txn-inline-date">{shortDate(entry.createdAt)} ·</span>
                          {payment ? "Settlement" : categoryMeta(entry.category).label}
                          {phase && <span className="tag">{tripPhaseLabels[phase]}</span>}
                          {refund && <span className="tag tag-refund">{entry.refundOf ? "Refund" : "Credit"}</span>}
                          {original && (
                            <button type="button" className="ledger-refund-of" onClick={() => onInspect(original.id)}>
                              of {original.title}
                            </button>
                          )}
                          {entry.pending && <span className="tag tag-pending" title={entry.pendingNote}>Pending</span>}
                          {entry.pending && entry.pendingNote && <span className="ledger-pending-note">{entry.pendingNote}</span>}
                          {!!entry.combinedCount && <span className="tag">Combined</span>}
                          {entry.handled && <span className="tag tag-pos">Handled</span>}
                          {open > 0 && <span className="tag tag-warn">{open} open</span>}
                          {!open && (entry.bill || !!entry.receiptIDs?.length) && <span className="tag">Receipt</span>}
                          {!!entry.commentCount && <span>{entry.commentCount} {entry.commentCount === 1 ? "comment" : "comments"}</span>}
                          {entry.recurrence && entry.recurrence !== "off" && <span className="tag tag-primary">{entry.recurrence}</span>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="ledger-number">
                    <strong className={refund ? "pos" : undefined}>{projected ? homeMoney.format(refund ? -projected.amount : projected.amount, foreign) : (refund ? "−" : "") + moneyCompact(entry.amount, entry.currency)}</strong>
                    {foreign && <small className="muted">{projected ? moneyCompact(entry.amount, entry.currency) : "Rate unavailable"}</small>}
                  </td>
                  <td className="ledger-date muted txn-col-date">{shortDate(entry.createdAt)}</td>
                  <td className="txn-col-payer">{refund ? <><span className="muted">Received by </span>{payers}</> : payers}</td>
                  {extra && <td className="ledger-number">{extra.cell(entry)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <footer className="txn-foot">
        <span className="muted" role="status">
          {pages > 1 ? `${start + 1}–${start + visible.length} of ${entries.length}` : `${entries.length} ${entries.length === 1 ? "transaction" : "transactions"}`}
        </span>
        {pages > 1 && (
          <span className="txn-pager">
            <button type="button" className="btn btn-xs" disabled={page === 0} onClick={() => go(page - 1)}>Previous</button>
            <span className="muted">Page {page + 1} of {pages}</span>
            <button type="button" className="btn btn-xs" disabled={page >= pages - 1} onClick={() => go(page + 1)}>Next</button>
          </span>
        )}
        {viewAll && <Link className="txn-all" to={viewAll.to}>{viewAll.label}</Link>}
      </footer>
    </div>
  );
}
