import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { chartColor } from "./chartColors";
import { useLedger } from "./context";
import { dateText, entryPath, entryPayers, memberName, money, moneyCompact, type Expense, type Group } from "./data";
import { useHomeMoney } from "./homeMoney";
import { ledgerAmountText, ledgerCategory, personalLedgerAmounts, personalTransactionFromHash, type SpendBasis } from "./ledgerPresentation";
import { LedgerRows, SignedLedgerAmount, type LedgerRowData } from "./ledgerRows";
import { LedgerSheet } from "./ledgerSheet";

export { personalTransactionHash } from "./ledgerPresentation";

interface PersonalTransaction {
  entry: Expense;
  paid: number;
  share: number;
  direction: number;
}

type PersonalRow = LedgerRowData & {
  transaction: PersonalTransaction;
  group?: Group;
  searchable: string;
  seat?: string;
  conversion: string;
};

const PAGE_SIZE = 30;

function portionLabels(entry: Expense) {
  if (entry.kind === "settlement") return ["You sent", "You received"] as const;
  if (entry.kind === "refund") return ["You received", "Your credit"] as const;
  return ["You paid", "Your share"] as const;
}

export function PersonalTransactionLedger({ transactions, groups, empty, spendBasis = "share" }: {
  transactions: readonly PersonalTransaction[];
  groups: ReadonlyMap<string, Group>;
  empty: string;
  spendBasis?: SpendBasis;
}) {
  const { user: groupViewer } = useLedger();
  const { home, project } = useHomeMoney();
  const location = useLocation();
  const navigate = useNavigate();
  const [hash, setHash] = useState(location.hash);
  const [search, setSearch] = useState("");
  const [openedID, setOpenedID] = useState("");
  const [revealedID, setRevealedID] = useState("");
  const { id: targetID, basis: linkedBasis } = personalTransactionFromHash(hash);
  const colors = useMemo(() => new Map([...groups.keys()].sort().map((id, index) => [id, chartColor(index)])), [groups]);
  const rows = useMemo(() => transactions.map((transaction): PersonalRow => {
    const { entry, paid, share } = transaction;
    const group = groups.get(entry.groupID);
    const source = group?.name ?? "Group";
    const seat = group?.members.find((member) => member.userID === groupViewer && !member.removed)?.id;
    const { amount, original, conversion } = personalLedgerAmounts(entry, project(entry), seat, paid, share, home);
    const [paidLabel, shareLabel] = portionLabels(entry);
    const amountNote = entry.kind === "settlement" ? (share ? shareLabel : paidLabel)
      : paid > 0 ? `${paidLabel} ${moneyCompact(paid, entry.currency)}` : shareLabel;
    const category = ledgerCategory(entry).label;
    const type = entry.kind === "settlement" ? "Payment" : entry.kind === "refund" ? (entry.refundOf ? "Refund" : "Credit") : "Expense";
    const people = group ? [...entryPayers(entry), ...entry.splits].map(({ memberID }) => memberName(group, memberID)) : [];
    return {
      transaction, group, entry, amount, source, type, seat, conversion,
      description: entry.title,
      sourceColor: colors.get(entry.groupID),
      amountNote,
      original: conversion ? `Original ${ledgerAmountText(original)}` : amount.unavailable ? "Rate unavailable" : undefined,
      metadata: entry.pending ? <span className="tag tag-pending">Pending</span> : undefined,
      searchable: [entry.title, source, category, entry.category, type, entry.notes, entry.currency, ...people].join(" ").toLowerCase(),
    };
  }), [transactions, groups, project, home, groupViewer, colors]);

  useEffect(() => {
    function syncHash() { setHash(window.location.hash); }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, [location.key]);

  const target = rows.find(({ entry }) => entry.id === targetID);
  const revealID = target?.entry.id;
  const selected = target ? (revealedID === revealID ? target : undefined) : rows.find(({ entry }) => entry.id === openedID);
  useEffect(() => {
    if (revealID) setSearch("");
    else setRevealedID("");
  }, [revealID]);
  const term = revealID ? "" : search.trim().toLowerCase();
  const visible = term ? rows.filter((row) => row.searchable.includes(term)) : rows;

  function close() {
    setOpenedID("");
    if (!target) return;
    setRevealedID("");
    setHash("");
    void navigate({ pathname: location.pathname, search: location.search, hash: "" }, { replace: true, preventScrollReset: true });
  }

  return <>
    <LedgerRows pageKey={search} rows={visible} label="Personal transactions" sourceLabel="Group" amountLabel="Share / payment" pageSize={PAGE_SIZE}
      controls={<input className="ledger-search" name="personal-transaction-search" type="search" autoComplete="off"
        aria-label="Search personal transactions" placeholder="Search…" value={search} onChange={(event) => setSearch(event.target.value)} />}
      empty={term && rows.length ? "No transactions match your search." : empty}
      selectedID={selected?.entry.id} revealID={revealID} onReveal={setRevealedID} onInspect={setOpenedID} />
    {selected && <PersonalTransactionDetail row={selected}
      basis={target && target.entry.kind !== "settlement" ? linkedBasis ?? spendBasis : undefined} onClose={close} />}
  </>;
}

function PersonalTransactionDetail({ row, basis, onClose }: { row: PersonalRow; basis?: SpendBasis; onClose: () => void }) {
  const { home, project } = useHomeMoney();
  const { search } = useLocation();
  const demo = new URLSearchParams(search).get("demo");
  const { entry, group, source, type, seat, transaction } = row;
  const { paid, share } = transaction;
  const { amount, conversion } = basis
    ? personalLedgerAmounts(entry, project(entry), seat, paid, share, home, basis)
    : row;
  const [paidLabel, shareLabel] = portionLabels(entry);
  const displayedPortion = entry.kind === "settlement" ? (share ? shareLabel : paidLabel) : basis === "paid" ? paidLabel : shareLabel;
  const payers = group && entryPayers(entry).map(({ memberID }) => memberName(group, memberID)).join(", ");
  return <LedgerSheet title={entry.title} onClose={onClose}
    heading={<p className="muted">{dateText(entry.createdAt)} · {source}</p>}>
    <div className="ledger-detail-amount">
      <SignedLedgerAmount amount={amount} spending={!!basis} />
      <p>{displayedPortion}</p>
      {conversion && <p className="muted">{conversion}</p>}
      {amount.unavailable && <p className="muted">Rate unavailable</p>}
    </div>
    <dl className="ledger-detail-facts">
      <div><dt>Type</dt><dd>{type}</dd></div>
      {entry.kind !== "settlement" && <div><dt>Category</dt><dd>{ledgerCategory(entry).label}</dd></div>}
      <div><dt>Original total</dt><dd className="num">{money(entry.amount, entry.currency)}</dd></div>
      {(entry.kind !== "settlement" || paid > 0) && <div><dt>{paidLabel}</dt><dd className="num">{money(paid, entry.currency)}</dd></div>}
      {(entry.kind !== "settlement" || share > 0) && <div><dt>{shareLabel}</dt><dd className="num">{money(share, entry.currency)}</dd></div>}
      {payers && <div><dt>{entry.kind === "refund" ? "Received by" : entry.kind === "settlement" ? "Sent by" : "Paid by"}</dt><dd>{payers}</dd></div>}
      {entry.pending && <div><dt>Status</dt><dd>Pending{entry.pendingNote && ` · ${entry.pendingNote}`}</dd></div>}
      {entry.handled && <div><dt>Balance</dt><dd>Handled</dd></div>}
    </dl>
    {entry.notes && <div className="ledger-detail-notes"><strong>Notes</strong><p>{entry.notes}</p></div>}
    <Link to={entryPath(entry) + (demo === null ? "" : `?${new URLSearchParams({ demo })}`)} className="btn btn-sm ledger-group-link">Open in group</Link>
  </LedgerSheet>;
}
