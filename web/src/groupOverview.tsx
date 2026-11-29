import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { analyze, type AnalyticsRow } from "./analytics";
import { categoryMeta } from "./categories";
import { categoryChartColor } from "./chartColors";
import { NetPosition, SpendingChart, SpendingList, SPEND_PAGE_SIZE } from "./dashboardCards";
import { DailyCostView } from "./dailyCostView";
import { money, shortDate, type Expense, type Group, type Person } from "./data";
import { memberBalances, useHomeMoney } from "./homeMoney";
import { sortMeasuredSpend, type SpendSort } from "./personalSpend";
import { Picker } from "./picker";
import { filterTransactions, transactionPayerNames } from "./transactionFilters";
import { TransactionTable } from "./transactionTable";
import { Avatar } from "./ui";

function spendingSummary(rows: AnalyticsRow[], currency: string) {
  let amount = 0;
  let excluded = 0;
  let converted = false;
  for (const row of rows) {
    if (row.amount === null) excluded++;
    else {
      amount += row.amount;
      converted ||= row.estimated || row.entry.currency !== currency;
    }
  }
  return { amount: excluded > 0 && excluded === rows.length ? null : amount, excluded, converted };
}

export function GroupOverview({
  group, entries, account, perspective, people, category, onPerspective, onCategory, onInspect, inspectedID,
  dailyMemberID, onDailyMember, transactions, detailPath, analytics, receipts, openReceipts, openItems, balances,
}: {
  group: Group;
  entries: Expense[];
  account?: Person;
  perspective?: Person;
  people: Person[];
  category: string;
  onPerspective: (id: string) => void;
  onCategory: (id: string) => void;
  onInspect: (id: string) => void;
  inspectedID?: string;
  dailyMemberID: string;
  onDailyMember: (id: string) => void;
  transactions: (category?: string) => string;
  detailPath: (entry: Expense, category?: string) => string;
  analytics: string;
  receipts: string;
  openReceipts: number;
  openItems: number;
  balances: ReactNode;
}) {
  const home = useHomeMoney();
  const groupReport = useMemo(() => analyze(entries, home.project, home.home, {}, account ? [account.id] : []),
    [entries, home.project, home.home, account]);
  const report = useMemo(() => perspective
    ? analyze(entries, home.project, home.home, { memberID: perspective.id }, [])
    : groupReport, [entries, home.project, home.home, perspective, groupReport]);
  const [sort, setSort] = useState<SpendSort>("date_desc");
  const [paging, setPaging] = useState({ scope: "", page: 0 });

  const buckets = new Map<string, AnalyticsRow[]>();
  for (const row of report.rows) {
    const bucket = buckets.get(row.category);
    if (bucket) bucket.push(row);
    else buckets.set(row.category, [row]);
  }
  const categories = [...buckets].map(([id, rows]) => ({
    id, rows, name: categoryMeta(id).label, color: categoryChartColor(id), ...spendingSummary(rows, home.home),
  })).sort((a, b) => (b.amount ?? -Infinity) - (a.amount ?? -Infinity) || a.name.localeCompare(b.name));
  const selected = categories.find(row => row.id === category);
  const visibleRows = selected?.rows ?? report.rows;
  const summary = selected ?? spendingSummary(visibleRows, home.home);
  const format = ({ amount, converted }: { amount: number | null; converted: boolean }) =>
    amount === null ? "Rate unavailable" : home.format(amount, converted);
  const total = format(summary);
  const scope = JSON.stringify([perspective?.id, selected?.id, sort]);
  const sorted = sortMeasuredSpend(visibleRows, sort, row => row.amount);
  const page = Math.min(paging.scope === scope ? paging.page : 0, Math.max(0, Math.ceil(sorted.length / SPEND_PAGE_SIZE) - 1));
  const start = page * SPEND_PAGE_SIZE;

  const myBalances = account ? memberBalances(entries, account.id) : {};
  const currencies = [...new Set([group.currency, ...Object.keys(myBalances).filter(code => myBalances[code] !== 0)])].sort();
  const pendingCount = entries.filter(entry => entry.pending && !entry.handled).length;
  const myConfirmed = account && pendingCount ? memberBalances(entries, account.id, false) : {};
  const myNet = home.total(myBalances);
  const accountSpend = groupReport.people[0];
  const groupSpend = spendingSummary(groupReport.rows, home.home);
  const accountAmount = (amount: number) => groupSpend.excluded ? "Rate unavailable" : home.format(amount, groupSpend.converted);
  const basis = perspective ? `${perspective.name}’s share` : "Group spending";
  const empty = perspective ? "No spending for this member yet." : "No spending yet.";
  const ledgerEntries = perspective ? filterTransactions(group, entries, { perspectiveID: perspective.id }) : entries;

  function selectCategory(id: string) {
    setPaging({ scope: "", page: 0 });
    onCategory(selected?.id === id ? "" : id);
  }

  return <div className="overview-stack personal-home">
    <NetPosition rows={currencies.map(currency => {
      const net = myBalances[currency] ?? 0;
      return {
        currency, net: money(net, currency), owe: money(Math.max(0, -net), currency), owed: money(Math.max(0, net), currency),
        tone: net < 0 ? "neg" : net > 0 ? "pos" : undefined,
      };
    })}>
      {account && (pendingCount > 0 || currencies.some(currency => currency !== home.home)) && (
        <p className="muted group-overview-balance-note">
          {currencies.some(currency => currency !== home.home) && <>
            Your balance in {home.home} <strong className={`num ${myNet.missing.length ? "" : myNet.amount > 0 ? "pos" : myNet.amount < 0 ? "neg" : ""}`}>
              {home.totalText(myBalances)}</strong>
          </>}
          {pendingCount > 0 && <>
            {currencies.some(currency => currency !== home.home) && " · "}
            {pendingCount} pending · Confirmed balance <strong className="num">{home.totalText(myConfirmed, true)}</strong>
          </>}
        </p>
      )}
    </NetPosition>

    <div className="personal-spend-section">
      <section className="card personal-spend-card" aria-labelledby="overview-group-spend-title">
        <h2 id="overview-group-spend-title">Group spending</h2>
        <p className="muted">All time · Net of refunds</p>
        <dl className="group-overview-totals">
          <div><dt>Total group spend</dt><dd className="num">{format(groupSpend)}</dd></div>
          {account && <>
            <div><dt>Your account’s share</dt><dd className="num">{accountAmount(accountSpend?.share ?? 0)}</dd></div>
            <div><dt>You paid</dt><dd className="num">{accountAmount(accountSpend?.paid ?? 0)}</dd></div>
          </>}
        </dl>
        {groupSpend.excluded > 0 && <p className="muted">{groupSpend.excluded} without a {home.home} rate</p>}
        <Link className="personal-group-row group-overview-receipts" to={receipts}>
          <span>Unclaimed receipt items</span>
          <strong className={openItems ? "num warn" : "num"}>{openItems}</strong>
        </Link>
        {openReceipts > 0 && <p className="muted">{openReceipts} open {openReceipts === 1 ? "receipt" : "receipts"}</p>}
      </section>

      <section className="card personal-spend-card" aria-labelledby="overview-cats-title">
        <header className="personal-spend-header">
          <div>
            <h2 id="overview-cats-title">Spending by category</h2>
            <p className="muted">{basis} · All time · Net of refunds in {home.home}</p>
          </div>
          <Link className="btn btn-xs btn-ghost" to={analytics}>Analytics ›</Link>
        </header>
        <div className="personal-spend-controls overview-perspective">
          <span className="muted">View as</span>
          <Picker label="View as" value={perspective?.id ?? ""} onChange={id => {
            setPaging({ scope: "", page: 0 });
            onPerspective(id);
          }} search={people.length > 8}
            options={[{ value: "", label: "Everyone" }, ...people.map(person => ({
              value: person.id, label: person.name, icon: <Avatar name={person.name} avatarURL={person.avatarURL} size={21} />,
            }))]} />
          {selected && <button className="btn btn-xs" type="button" onClick={() => selectCategory(selected.id)}>
            <span aria-hidden="true">←</span> All spending
          </button>}
        </div>
        {categories.length ? <SpendingChart rows={categories} centerLabel={selected?.name ?? (perspective ? "Net share" : "Net spend")}
          total={total} format={format} active={selected?.id} onSelect={selectCategory} />
          : <p className="personal-empty muted">{empty}</p>}
      </section>

      <SpendingList id="overview-spending-title" label={selected?.name ?? "All spending"} count={sorted.length} period="all time"
        sort={sort} onSort={next => { setSort(next); setPaging({ scope: "", page: 0 }); }}
        page={page} onPage={next => setPaging({ scope, page: next })} scrollKey={`${scope}/${page}`} empty={empty}
        summary={<>{basis} <strong className="num">{total}</strong>
          {summary.converted && <> · Converted to {home.home}</>}
          {summary.excluded > 0 && <> · {summary.excluded} without a rate</>}
        </>}
        footer={<div className="group-overview-spend-foot"><Link className="txn-all" to={transactions(selected?.id)}>Open transactions</Link></div>}>
        {sorted.slice(start, start + SPEND_PAGE_SIZE).map(row => {
          const { entry } = row;
          const payers = transactionPayerNames(group, entry);
          const converted = row.amount !== null && (row.estimated || entry.currency !== home.home);
          return <li key={entry.id} data-entry-id={entry.id}>
            <Link to={detailPath(entry, selected?.id)} aria-haspopup="dialog" onClick={event => {
              if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
                onInspect(entry.id);
              }
            }}>
              <span className="personal-spend-line">
                <span className="personal-spend-truncate">{entry.title}</span>
                <span className={entry.kind === "refund" ? "num pos" : "num"}>
                  {row.amount === null ? money(row.original, entry.currency) : home.format(row.amount, converted)}
                </span>
              </span>
              <span className="personal-spend-meta">
                <span>{shortDate(`${row.day}T12:00:00`)}</span><span aria-hidden="true">·</span>
                <i style={{ background: categoryChartColor(row.category) }} aria-hidden="true" />
                <span className="personal-spend-truncate">{categoryMeta(row.category).label}</span>
                <span aria-hidden="true">·</span>
                <span className="personal-spend-truncate" title={payers}>{payers}</span>
                {entry.pending && <strong className="personal-spend-pending">pending</strong>}
              </span>
              {(converted || row.amount === null) && <span className="personal-spend-meta personal-spend-money-meta">
                {converted && <span className="num">{money(row.original, entry.currency)} native</span>}
                {row.amount === null && <span>Rate unavailable</span>}
              </span>}
            </Link>
          </li>;
        })}
      </SpendingList>
    </div>

    <div className="personal-columns">
      <DailyCostView g={group} entries={entries} memberID={dailyMemberID} onMemberChange={onDailyMember} onInspect={onInspect} />
      {balances}
    </div>

    <section className="overview-ledger" aria-labelledby="overview-ledger-title">
      <TransactionTable key={perspective?.id} g={group} entries={ledgerEntries} all={entries} size="compact"
        onInspect={onInspect} inspectedID={inspectedID} pageSize={25} label="Group transactions"
        share={perspective && { memberID: perspective.id, label: basis }}
        viewAll={{ to: transactions(), label: "View full transactions" }}
        header={<div>
          <h2 id="overview-ledger-title">Group transactions</h2>
          <p className="muted">{perspective ? `Involving ${perspective.name}` : "Expenses, refunds and payments"}</p>
        </div>} />
    </section>
  </div>;
}
