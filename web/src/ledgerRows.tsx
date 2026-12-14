import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { dateText, moneyCompact, type Expense } from "./data";
import {
  ledgerAmountSign, ledgerCategory, newestFirst, nextLedgerSort, sortLedgerRows,
  type LedgerAmount, type LedgerSort, type LedgerSortField,
} from "./ledgerPresentation";
import "./ledgerRows.css";

import { civilDateText, recordedDay } from "./dates";

export interface LedgerRowData {
  entry: Expense;
  description: string;
  source: string;
  sourceColor?: string;
  people?: { payer: string; summary: string; detail: string };
  type: string;
  amount: LedgerAmount;
  original?: string;
  amountNote?: string;
  metadata?: ReactNode;
}

export function SignedLedgerAmount({ amount, spending = false }: { amount: LedgerAmount; spending?: boolean }) {
  const credit = spending ? amount.cents < 0 : amount.cents > 0;
  const sign = spending && amount.cents > 0 ? "" : ledgerAmountSign(amount.cents);
  return <span className={credit ? "ledger-value pos" : "ledger-value"}>
    {amount.approximate && "≈ "}
    <span className="ledger-sign">{sign}</span>
    {moneyCompact(Math.abs(amount.cents), amount.currency)}
  </span>;
}

export function LedgerRows({
  rows, label, sourceLabel, amountLabel = "Amount", mobileAmountLabel, empty, header, pageSize,
  selectedID, revealID, onReveal, onInspect, selectRow, extra, viewAll, controls, pageKey = "", spending = false,
}: {
  rows: readonly LedgerRowData[];
  label: string;
  sourceLabel: string;
  amountLabel?: string;
  mobileAmountLabel?: string;
  empty: string;
  header?: ReactNode;
  pageSize: number;
  selectedID?: string;
  revealID?: string;
  onReveal?: (id: string) => void;
  onInspect: (id: string) => void;
  selectRow?: (entry: Expense) => ReactNode;
  extra?: { header: string; cell: (entry: Expense) => ReactNode };
  viewAll?: { to: string; label: string };
  controls?: ReactNode;
  pageKey?: string;
  spending?: boolean;
}) {
  const [sort, setSort] = useState<LedgerSort>(newestFirst);
  const [pagination, setPagination] = useState({ key: pageKey, page: 0 });
  const requestedPage = pagination.key === pageKey ? pagination.page : 0;
  const frame = useRef<HTMLDivElement>(null);
  const revealed = useRef("");
  const sorted = useMemo(() => sortLedgerRows(rows, sort), [rows, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const revealIndex = revealID ? sorted.findIndex(({ entry }) => entry.id === revealID) : -1;
  const revealPage = revealIndex < 0 ? requestedPage : Math.floor(revealIndex / pageSize);
  const page = Math.min(revealPage, pages - 1);
  const start = page * pageSize;
  const visible = sorted.slice(start, start + pageSize);
  const showPeople = !!visible[0]?.people;
  const thisYear = new Date().getFullYear();

  useLayoutEffect(() => {
    if (!revealID || revealIndex < 0) {
      revealed.current = "";
      return;
    }
    if (requestedPage !== revealPage) setPagination({ key: pageKey, page: revealPage });
    if (revealed.current === revealID) return;
    // Let the route's initial scroll reset finish before opening a linked
    // sheet. The focused opener must already be on screen when the dialog traps focus.
    const animation = requestAnimationFrame(() => {
      const target = Array.from(frame.current?.querySelectorAll<HTMLButtonElement>(".ledger-row-open") ?? [])
        .find((button) => button.closest("tr")?.dataset.entryId === revealID);
      if (!target) return;
      revealed.current = revealID;
      target.scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
      onReveal?.(revealID);
    });
    return () => cancelAnimationFrame(animation);
  }, [revealID, revealIndex, revealPage, pageKey, requestedPage, onReveal]);

  function go(next: number) {
    setPagination({ key: pageKey, page: next });
    frame.current?.scrollTo({ top: 0 });
  }

  function changeSort(next: LedgerSort) {
    setSort(next);
    go(0);
  }

  function sortHeader(field: LedgerSortField, title: string, className?: string, mobileTitle?: string) {
    const active = sort.field === field;
    return <th scope="col" className={className} aria-sort={active ? (sort.ascending ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => changeSort(nextLedgerSort(sort, field))}>
        {mobileTitle ? <><span className="ledger-desktop">{title}</span><span className="ledger-mobile">{mobileTitle}</span></> : title}
        <span className="ledger-sort-arrow" aria-hidden="true">{active ? (sort.ascending ? "↑" : "↓") : "↕"}</span>
      </button>
    </th>;
  }

  function stepRow(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const next = frame.current?.querySelectorAll<HTMLButtonElement>(".ledger-row-open")[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return <div className="presented-ledger">
    {header && <div className="card-head txn-head">{header}</div>}
    {(controls || rows.length > 0) && <div className="ledger-table-controls">
      {controls}
      {rows.length > 0 && <label className="ledger-sort-menu">
        <span className="visually-hidden">Sort transactions</span>
        <select name="transaction-sort" value={sort.field + (sort.ascending ? "-asc" : "-desc")} onChange={(event) => {
          const [field, direction] = event.target.value.split("-");
          changeSort({ field: field as LedgerSortField, ascending: direction === "asc" });
        }}>
          <option value="date-desc">Newest first</option>
          <option value="date-asc">Oldest first</option>
          <option value="description-asc">Description A–Z</option>
          <option value="description-desc">Description Z–A</option>
          <option value="source-asc">{sourceLabel} A–Z</option>
          <option value="source-desc">{sourceLabel} Z–A</option>
          <option value="amount-desc">Amount high to low</option>
          <option value="amount-asc">Amount low to high</option>
        </select>
      </label>}
    </div>}
    {rows.length ? <div ref={frame} className="txn-frame ledger-row-frame" tabIndex={0} role="region" aria-label={label}>
      <table className={showPeople ? "ledger-rows ledger-with-people" : "ledger-rows"}>
        <thead><tr>
          {selectRow && <th scope="col" className="ledger-row-select"><span className="visually-hidden">Select</span></th>}
          {sortHeader("date", "Date", "ledger-row-date")}
          {sortHeader("description", "Description")}
          {sortHeader("source", sourceLabel, "ledger-row-source ledger-desktop")}
          <th scope="col" className="ledger-row-category ledger-desktop">Category</th>
          {!showPeople && <th scope="col" className="ledger-row-type ledger-desktop">Type</th>}
          {sortHeader("amount", amountLabel, "ledger-row-amount", mobileAmountLabel ?? (amountLabel === "Amount" ? undefined : "Amount"))}
          {extra && <th scope="col" className="ledger-row-extra ledger-desktop">{extra.header}</th>}
        </tr></thead>
        <tbody>{visible.map((row, index) => {
          const { entry, description, source, sourceColor, type, amount, amountNote, original, metadata } = row;
          const category = ledgerCategory(entry);
          const people = row.people && <span className="ledger-people" title={row.people.payer + " · " + row.people.detail}>
            <span>{row.people.payer}</span>
            <span aria-hidden="true">{row.people.summary}</span>
            <span className="visually-hidden">{row.people.detail}</span>
          </span>;
          const dot = <span className="ledger-source-dot" aria-hidden="true" style={{ backgroundColor: sourceColor }} />;
          const selection = selectRow?.(entry);
          const supplemental = extra?.cell(entry);
          const selected = selectedID === entry.id;
          const day = recordedDay(entry.createdAt);
          const year = Number(day.slice(0, 4));
          return <tr key={entry.id} data-entry-id={entry.id} className={selected ? "ledger-row-selected" : undefined}
            onClick={(event) => {
              if (!(event.target instanceof Element) || event.target.closest("button, a, input, label")) return;
              const trigger = event.currentTarget.querySelector<HTMLButtonElement>(".ledger-row-open");
              trigger?.focus({ preventScroll: true });
              onInspect(entry.id);
            }}>
            {selectRow && <td className="ledger-row-select">{selection}</td>}
            <td className="ledger-row-date">
              <time dateTime={entry.createdAt} className="ledger-desktop">{dateText(entry.createdAt)}</time>
              <time dateTime={entry.createdAt} className="ledger-mobile">{civilDateText(day, { month: "short", day: "numeric" })}
                {year !== thisYear && <small>{year}</small>}
              </time>
            </td>
            <td>
              <button type="button" className="ledger-row-open"
                aria-haspopup="dialog" aria-current={selected || undefined} title={description}
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  onInspect(entry.id);
                }} onKeyDown={(event) => stepRow(event, index)}>{description}</button>
              {people ? <span className="ledger-mobile">{people}</span> :
                <span className="ledger-mobile ledger-mobile-meta">
                  <span className="ledger-mobile-category">{category.label}</span>
                  {source && <><span aria-hidden="true">·</span>{dot}<span className="ledger-truncate">{source}</span></>}
                </span>}
              {(people || metadata) && <div className="ledger-row-metadata">
                {people && <span className="ledger-mobile ledger-mobile-category">{category.label}</span>}
                {metadata}
              </div>}
            </td>
            <td className="ledger-desktop">{people ?? <span className="ledger-source" title={source}>{dot}<span className="ledger-truncate">{source}</span></span>}</td>
            <td className="ledger-desktop ledger-category-cell"><span className="ledger-category-tag" title={category.label}
              style={{ "--ledger-category": category.color } as CSSProperties}>{category.label}</span></td>
            {!showPeople && <td className="ledger-desktop ledger-type-text">{type}</td>}
            <td className="ledger-row-amount">
              <SignedLedgerAmount amount={amount} spending={spending || (showPeople && entry.kind === "settlement")} />
              {amountNote && <small className={entry.pending || entry.paymentStatus === "pending" ? "ledger-pending" : undefined}>{amountNote}</small>}
              {original && <small>{original}</small>}
              {supplemental && <span className="ledger-mobile ledger-mobile-extra">{supplemental}</span>}
            </td>
            {extra && <td className="ledger-row-extra ledger-desktop">{supplemental}</td>}
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="ledger-rows-empty" role="status">{empty}</p>}
    {(rows.length > 0 || viewAll) && <footer className="txn-foot">
      {rows.length > 0 && <span className="muted" role="status">
        {pages > 1 ? `${start + 1}–${start + visible.length} of ${rows.length}` : `${rows.length} ${rows.length === 1 ? "transaction" : "transactions"}`}
      </span>}
      {pages > 1 && <span className="txn-pager">
        <button type="button" className="btn btn-xs" disabled={!page} onClick={() => go(page - 1)}>Previous</button>
        <span className="muted">Page {page + 1} of {pages}</span>
        <button type="button" className="btn btn-xs" disabled={page >= pages - 1} onClick={() => go(page + 1)}>Next</button>
      </span>}
      {viewAll && <Link className="txn-all" to={viewAll.to}>{viewAll.label}</Link>}
    </footer>}
  </div>;
}
