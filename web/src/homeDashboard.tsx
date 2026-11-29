import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { analyze, bucketKey, type Granularity } from "./analytics";
import { TimeChart } from "./analyticsView";
import { categoryMeta } from "./categories";
import { useLedger } from "./context";
import { memberPath, money, shortDate } from "./data";
import { today } from "./fx";
import { personalLedger } from "./homeDashboardData";
import { useHomeMoney } from "./homeMoney";
import { Picker } from "./picker";
import { personalSpendRows, sortSpendRows, spendPortion, summarizeSpend, windowedSpend, type PersonalSpendRow, type SpendBasis,
  type SpendSlice, type SpendSort, type SpendSummary, type SpendWindow } from "./personalSpend";
import { PersonalTransactionLedger, personalTransactionHash } from "./personalTransactionLedger";
import { PendingPayments } from "./settlements";
import { Avatar, EmptyState } from "./ui";
import "./homeDashboard.css";

const SPEND_PAGE_SIZE = 20;

export function HomeOverview() {
  const { data, user } = useLedger();
  const ledger = useMemo(() => personalLedger(data.groups, data.entries, user), [data.groups, data.entries, user]);
  const home = useHomeMoney();
  const [spendBasis, setSpendBasis] = useState<SpendBasis>("share");
  const [grain, setGrain] = useState<Granularity>("week");
  const [category, setCategory] = useState("");
  const [group, setGroup] = useState("");
  const [direction, setDirection] = useState("");
  const [bucket, setBucket] = useState("");
  const feed = useRef<HTMLElement>(null);
  const categories = [...new Set(ledger.transactions.filter(({ entry }) => entry.kind !== "settlement")
    .map(({ entry }) => categoryMeta(entry.category).id))].sort();
  const report = useMemo(() => analyze(ledger.transactions.map(({ entry }) => entry), home.project, home.home,
    { memberByGroup: ledger.seats }, [], grain), [ledger, home.project, home.home, grain]);
  const spendRows = useMemo(() => personalSpendRows(report.rows, ledger.seats, home.home), [report.rows, ledger.seats, home.home]);
  const spending = summarizeSpend(spendRows);
  const format = (amount: number) => home.format(amount, spending.converted);
  const groups = useMemo(() => new Map(ledger.summaries.map(({ group }) => [group.id, group])), [ledger.summaries]);
  const filtered = ledger.transactions.filter((row) =>
    (!group || row.entry.groupID === group)
    && (!category || (row.entry.kind !== "settlement" && categoryMeta(row.entry.category).id === category))
    && (!direction || (row.entry.kind !== "settlement" && (direction === "owed" ? row.direction > 0 : row.direction < 0)))
    && (!bucket || (row.entry.kind !== "settlement" && bucketKey(row.entry.createdAt.slice(0, 10), grain) === bucket)));
  const currencies = [...ledger.totals.keys()].sort();
  if (!currencies.length) currencies.push(home.home);

  function revealTransaction() {
    setGroup("");
    setCategory("");
    setDirection("");
    setBucket("");
  }

  return (
    <div className="personal-home">
      <header className="page-head">
        <h1 className="page-title">Home</h1>
        <div className="head-actions">
          {ledger.summaries.length > 0 && <a className="btn btn-sm btn-ghost" href="#personal-transactions">Your transactions</a>}
          <Link className="btn btn-sm" to="/import/splitwise">Import Splitwise</Link>
          <Link className="btn btn-sm btn-primary personal-create" to="/new">+ New trip or group</Link>
        </div>
      </header>
      {!ledger.summaries.length ? <EmptyState title="No groups yet"
        message="Create a group or import one from Splitwise to see your balances and spending."
        action={{ label: "Create a group", to: "/new" }} /> : <>
        <section className="card personal-balance" aria-label="Net position">
          <h2>Net position</h2>
          {currencies.map((currency) => {
            const { owe, owed } = ledger.totals.get(currency) ?? { owe: 0, owed: 0 };
            return <div className="personal-balance-row" key={currency}>
              <span className="personal-currency">{currency}</span>
              <dl>
                <div><dt>Net balance</dt><dd className={owed < owe ? "num neg" : owed > owe ? "num pos" : "num"}>{money(owed - owe, currency)}</dd></div>
                <div><dt>You owe</dt><dd className="num">{money(owe, currency)}</dd></div>
                <div><dt>You’re owed</dt><dd className="num">{money(owed, currency)}</dd></div>
              </dl>
            </div>;
          })}
        </section>
        <PendingPayments />
        <PersonalSpendSection rows={spendRows} groups={groups} home={home} basis={spendBasis} onBasisChange={setSpendBasis}
          onOpenTransaction={revealTransaction} />
        <div className="personal-columns">
          <div className="personal-stack">
            <section className="card personal-panel">
              <h2>Your spending</h2>
              <p className="muted">All time · {home.home} · Net of refunds
                {spending.converted && <> · ≈ Includes currency conversions</>}
                {spending.excluded > 0 && <> · {spending.excluded} excluded without a rate</>}
              </p>
              <dl className="personal-spend-totals">
                <div><dt>You paid</dt><dd className="num">{spending.amount === null ? "Rate unavailable" : format(spending.paid)}</dd></div>
                <div><dt>Your share</dt><dd className="num">{spendAmount(spending, home)}</dd></div>
                <div><dt>Paid minus share</dt><dd className="num">{spending.amount === null ? "Rate unavailable"
                  : home.format(spending.paid - spending.amount, spending.converted, true)}</dd></div>
              </dl>
            </section>
            {report.priced.length > 0 && <TimeChart data={report} grain={grain}
              onGrain={(value) => { setGrain(value); setBucket(""); }} format={format} active={bucket}
              onSelect={(value) => { setBucket(bucket === value ? "" : value); if (bucket !== value) feed.current?.focus(); }} />}
          </div>
          <aside className="personal-stack" aria-label="People and groups">
            <section className="card personal-panel">
              <h2>Balances by person</h2>
              <p className="muted">Suggested payments across groups</p>
              {!ledger.people.size && <p className="personal-empty muted">Everyone is settled up.</p>}
              {[...ledger.people].sort(([, a], [, b]) => a.name.localeCompare(b.name)).map(([key, balance]) =>
                <details className="personal-person" key={key}>
                  <summary>
                    <Avatar name={balance.name} avatarURL={balance.avatarURL} size={32} />
                    <div>{[...balance.net].sort().map(([currency, amount]) => <div key={currency}>
                      <strong>{amount < 0 ? `You owe ${balance.name}` : amount > 0 ? `${balance.name} owes you` : balance.name}</strong>
                      <span className={amount < 0 ? "neg num" : amount > 0 ? "pos num" : "muted"}>
                        {amount === 0 ? `Net zero in ${currency}` : `${money(Math.abs(amount), currency)}`}
                      </span>
                    </div>)}</div>
                    <span aria-hidden="true" className="personal-chevron">›</span>
                  </summary>
                  {balance.lines.map(({ group, person, currency, amount }) =>
                    <div className="personal-transfer" key={`${group.id}/${person.id}/${currency}`}>
                      <Link to={memberPath(group, person.id)}>{group.name}</Link>
                      <span className="num">{amount < 0 ? "You owe" : "Owed to you"} {money(Math.abs(amount), currency)}</span>
                      {amount < 0 && !person.removed && <Link className="btn btn-xs" to={`/g/${group.id}?${new URLSearchParams({ tab: "settle", to: person.id, currency })}`}>Settle up</Link>}
                    </div>)}
                </details>)}
            </section>
            <section className="card personal-panel">
              <h2>Your groups</h2>
              {ledger.summaries.map(({ group, mine }) => <Link className="personal-group-row" key={group.id} to={`/g/${group.id}`}>
                <strong>{group.name}{group.archived && <small>Archived</small>}</strong>
                <span className="num">{[...mine].sort().map(([currency, amount]) =>
                  <span className={amount < 0 ? "neg" : "pos"} key={currency}>{money(amount, currency)}</span>)}
                  {!mine.size && <span className="muted">Settled up</span>}</span>
              </Link>)}
            </section>
          </aside>
        </div>
        <section className="card personal-panel" id="personal-transactions" ref={feed} tabIndex={-1} aria-labelledby="personal-transactions-title">
          <h2 id="personal-transactions-title">Your transactions</h2>
          <div className="personal-filters">
            <Picker label="Group" value={group} onChange={setGroup}
              search={ledger.summaries.length > 8}
              options={[
                { value: "", label: "All groups" },
                ...ledger.summaries.map(({ group }) => ({ value: group.id, label: group.name })),
              ]} />
            <Picker label="Category" value={category} onChange={setCategory}
              options={[
                { value: "", label: "All categories" },
                ...categories.map((id) => ({ value: id, label: categoryMeta(id).label })),
              ]} />
            <Picker label="Direction" value={direction} onChange={setDirection}
              options={[
                { value: "", label: "All transactions" },
                { value: "owed", label: "Owed to you" },
                { value: "owe", label: "You owe" },
              ]} />
            {bucket && <button className="btn btn-sm" type="button" onClick={() => setBucket("")}>Clear period {bucket}</button>}
          </div>
          <PersonalTransactionLedger transactions={filtered} groups={groups} spendBasis={spendBasis}
            empty={ledger.transactions.length ? "No transactions match your filters." : "No transactions yet."} />
        </section>
      </>}
    </div>
  );
}

type HomeMoney = ReturnType<typeof useHomeMoney>;
type SpendMode = "category" | "group";

const WINDOWS = [
  { value: "month", label: "This month" },
  { value: "last30", label: "Last 30 days" },
] satisfies { value: SpendWindow; label: string }[];
const MODES = [
  { value: "category", label: "Category" },
  { value: "group", label: "Group" },
] satisfies { value: SpendMode; label: string }[];
const BASES = [
  { value: "share", label: "Share" },
  { value: "paid", label: "Paid" },
] satisfies { value: SpendBasis; label: string }[];
const SORTS: { value: SpendSort; label: string }[] = [
  { value: "date_desc", label: "Newest" }, { value: "date_asc", label: "Oldest" },
  { value: "amount_desc", label: "Highest" }, { value: "amount_asc", label: "Lowest" },
];
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

function spendAmount(summary: SpendSummary, home: HomeMoney) {
  return summary.amount === null ? "Rate unavailable" : home.format(summary.amount, summary.converted);
}

function SpendSegments<T extends string>({ label, choices, value, onChange }: {
  label: string;
  choices: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return <div className="personal-spend-segments" role="group" aria-label={label}>
    {choices.map(choice => <button key={choice.value} type="button" aria-pressed={value === choice.value}
      onClick={() => onChange(choice.value)}>{choice.label}</button>)}
  </div>;
}

function PersonalSpendSection({ rows, groups, home, basis, onBasisChange, onOpenTransaction }: {
  rows: PersonalSpendRow[];
  groups: Parameters<typeof windowedSpend>[1];
  home: HomeMoney;
  basis: SpendBasis;
  onBasisChange: (basis: SpendBasis) => void;
  onOpenTransaction: () => void;
}) {
  const [window, setWindow] = useState<SpendWindow>("month");
  const [mode, setMode] = useState<SpendMode>("category");
  const [groupID, setGroupID] = useState("");
  const [categoryID, setCategoryID] = useState("");
  const [sort, setSort] = useState<SpendSort>("date_desc");
  const [page, setPage] = useState(0);
  const date = today();
  const spending = useMemo(() => windowedSpend(rows, groups, window, date, basis), [rows, groups, window, date, basis]);
  const open = mode === "group" ? spending.groups.find(group => group.id === groupID) : undefined;
  const categories = open?.children ?? spending.categories;
  const selected = categories.find(category => category.id === categoryID);
  const legend = open ? (selected ? [selected] : open.children) : mode === "category" ? categories : spending.groups;
  const scope = selected ?? open ?? spending;
  const label = selected && open ? `${open.name} · ${selected.name}` : selected?.name ?? open?.name ?? "All spending";
  const windowLabel = window === "month" ? "this month" : "last 30 days";
  const basisLabel = basis === "paid" ? "You paid" : "Your share";
  const tableRows = useMemo(() => sortSpendRows(scope.rows, sort, basis), [scope.rows, sort, basis]);
  const lastPage = Math.max(0, Math.ceil(tableRows.length / SPEND_PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * SPEND_PAGE_SIZE;
  const total = spendAmount(scope, home);

  function openGroup(id: string) {
    setMode("group");
    setGroupID(id);
    setCategoryID("");
    setPage(0);
  }

  function reset() {
    setGroupID("");
    setCategoryID("");
    setPage(0);
  }

  function select(id: string) {
    if (mode === "group" && !open) openGroup(id);
    else {
      setCategoryID(categoryID === id ? "" : id);
      setPage(0);
    }
  }

  return <div className="personal-spend-section">
    <section className="card personal-spend-card" aria-labelledby="personal-spend-groups">
      <h2 id="personal-spend-groups">Groups</h2>
      <p className="muted">{basisLabel} {window === "month" ? "this month" : "in the last 30 days"}</p>
      {spending.groups.length ? <ul className="personal-spend-groups">
        {spending.groups.map(group => <li key={group.id}>
          <button type="button" aria-pressed={open?.id === group.id} onClick={() => openGroup(group.id)}>
            <span className="personal-spend-name"><i style={{ background: group.color }} aria-hidden="true" />{group.name}</span>
            <span className="personal-spend-group-amount num">
              <strong>{spendAmount(group, home)}</strong>
              {group.pending !== 0 && <small>{home.format(group.pending, group.converted)} pending</small>}
            </span>
          </button>
        </li>)}
      </ul> : <p className="personal-empty muted">No groups with spending in this window.</p>}
    </section>

    <section className="card personal-spend-card" aria-labelledby="personal-spend-breakdown">
      <header className="personal-spend-header">
        <div>
          <h2 id="personal-spend-breakdown">{open ? label : mode === "category" ? "Spending by category" : "Spending by group"}</h2>
          <p className="muted">{open && spending.amount !== null && spending.amount > 0 && open.amount !== null
            ? `${percent.format(open.amount / spending.amount)} of everything ${basis === "paid" ? "paid" : "spent"} ${window === "month" ? "this month" : "in the last 30 days"}.`
            : window === "month" ? "This month so far" : "The last 30 days"}</p>
        </div>
        <div className="personal-spend-controls">
          {(open || selected) && <button className="btn btn-xs" type="button" onClick={() => {
            if (selected) { setCategoryID(""); setPage(0); }
            else reset();
          }}><span aria-hidden="true">←</span> {selected ? open?.name ?? "All spending" : "All groups"}</button>}
          <SpendSegments label="Break down by" choices={MODES} value={mode} onChange={next => {
            if (next !== mode) { setMode(next); reset(); }
          }} />
          <SpendSegments label="Spending basis" choices={BASES} value={basis} onChange={next => {
            if (next !== basis) { onBasisChange(next); reset(); }
          }} />
          <SpendSegments label="Window" choices={WINDOWS} value={window} onChange={next => {
            if (next !== window) { setWindow(next); reset(); }
          }} />
        </div>
      </header>
      {legend.length ? <PersonalSpendChart rows={legend} centerLabel={selected?.name ?? open?.name ?? (basis === "paid" ? "Paid" : "Spent")}
        total={total} home={home} active={selected?.id} onSelect={open && selected ? undefined : select} />
        : <p className="personal-empty muted">No spending recorded in this window yet.</p>}
    </section>

    <section className="card personal-spend-card personal-spend-transactions" aria-labelledby="personal-spend-list">
      <header className="personal-spend-table-head">
        <div>
          <h2 id="personal-spend-list" title={label}>{label}</h2>
          <p className="muted" aria-live="polite">{tableRows.length.toLocaleString()} {tableRows.length === 1 ? "transaction" : "transactions"} · {windowLabel}</p>
        </div>
        <select aria-label="Sort spending transactions" value={sort} onChange={event => {
          setSort(event.target.value as SpendSort); setPage(0);
        }}>
          {SORTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <p className="muted personal-spend-list-total">{basisLabel} <strong className="num">{total}</strong>
          {scope.converted && <> · Converted to {home.home}</>}
          {scope.excluded > 0 && <> · {scope.excluded} without a rate</>}
        </p>
      </header>
      <div className="personal-spend-list-frame">
        <div className="personal-spend-scroll" key={`${window}/${mode}/${basis}/${groupID}/${categoryID}/${sort}/${currentPage}`}>
          {tableRows.length ? <ul aria-label="Spending transactions" className="personal-spend-list">
            {tableRows.slice(start, start + SPEND_PAGE_SIZE).map(row => {
              const portion = spendPortion(row, basis);
              const showPaid = basis === "share" && row.nativePaid !== 0;
              return <li key={row.entry.id}>
                <a href={personalTransactionHash(row.entry.id, basis)} title="Open in your transactions" onClick={event => {
                  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onOpenTransaction();
                }}>
                  <span className="personal-spend-line">
                    <span className="personal-spend-truncate">{row.entry.title}</span>
                    <span className={row.entry.kind === "refund" ? "num pos" : "num"} title={row.converted ? `Converted to ${home.home}` : undefined}>
                      {portion.amount === null ? money(portion.native, row.entry.currency) : home.format(portion.amount, row.converted)}
                      {row.converted && <span className="visually-hidden"> converted to {home.home}</span>}
                    </span>
                  </span>
                  <span className="personal-spend-meta">
                    <span>{shortDate(`${row.day}T12:00:00`)}</span><span aria-hidden="true">·</span>
                    <i style={{ background: spending.groups.find(group => group.id === row.entry.groupID)?.color }} aria-hidden="true" />
                    <span className="personal-spend-truncate">{groups.get(row.entry.groupID)?.name}</span><span aria-hidden="true">·</span>
                    <span className="personal-spend-truncate">{categoryMeta(row.category).label}</span>
                    {row.entry.pending && <strong className="personal-spend-pending">pending</strong>}
                  </span>
                  {(row.converted || portion.amount === null || showPaid) && <span className="personal-spend-meta personal-spend-money-meta">
                    {row.converted && <span className="num">{money(portion.native, row.entry.currency)} native</span>}
                    {portion.amount === null && <span>Rate unavailable</span>}
                    {showPaid && <span>{row.entry.kind === "refund" ? "Received" : "Paid"} <b className="num">
                      {row.paid === null ? money(Math.abs(row.nativePaid), row.entry.currency) : home.format(Math.abs(row.paid), row.converted)}
                    </b></span>}
                  </span>}
                </a>
              </li>;
            })}
          </ul> : <p className="personal-spend-list-empty muted">No spending in this window.</p>}
        </div>
      </div>
      {lastPage > 0 && <footer className="personal-spend-pages">
        <span className="num">{(start + 1).toLocaleString()}–{Math.min(tableRows.length, start + SPEND_PAGE_SIZE).toLocaleString()} of {tableRows.length.toLocaleString()}</span>
        <div>
          <button className="btn btn-xs" type="button" aria-label="Previous page" disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}><span aria-hidden="true">‹</span></button>
          <button className="btn btn-xs" type="button" aria-label="Next page" disabled={currentPage === lastPage}
            onClick={() => setPage(currentPage + 1)}><span aria-hidden="true">›</span></button>
        </div>
      </footer>}
    </section>
  </div>;
}

function PersonalSpendChart({ rows, centerLabel, total, home, active, onSelect }: {
  rows: SpendSlice[];
  centerLabel: string;
  total: string;
  home: HomeMoney;
  active?: string;
  onSelect?: (id: string) => void;
}) {
  const positive = rows.filter(row => row.amount !== null && row.amount > 0);
  const positiveTotal = positive.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  const share = (row: SpendSlice) => positiveTotal ? Math.max(0, row.amount ?? 0) / positiveTotal : 0;
  const gap = positive.length > 1 ? Math.min(1.5, 180 / positive.length) : 0;
  let offset = 0;

  return <div className="personal-spend-chart">
    <div className="personal-spend-ring" role="group" aria-label="Spending breakdown">
      <svg viewBox="0 0 200 200" width="200" height="200" aria-hidden="true" focusable="false">
        {positive.map(row => {
          const length = (360 - positive.length * gap) * share(row);
          const start = offset;
          offset += length + gap;
          return <circle key={row.id} cx="100" cy="100" r="83" pathLength="360" fill="none" stroke={row.color} strokeWidth="18"
            strokeDasharray={positive.length > 1 ? `${length} 360` : undefined} strokeDashoffset={-start}
            transform="rotate(-90 100 100)" className={onSelect ? "personal-spend-arc" : undefined}
            onClick={() => onSelect?.(row.id)}><title>{row.name} · {spendAmount(row, home)}</title></circle>;
        })}
      </svg>
      <div className="personal-spend-center">
        <strong className="num">{total}</strong>
        <span>{centerLabel}</span>
      </div>
    </div>
    <ul className="personal-spend-legend" aria-label="Spending breakdown legend">
      {rows.map(row => {
        const part = share(row);
        return <li key={row.id}>
          <button type="button" disabled={!onSelect} aria-pressed={onSelect ? active === row.id : undefined} onClick={() => onSelect?.(row.id)}>
            <span className="personal-spend-legend-line">
              <span className="personal-spend-name"><i style={{ background: row.color }} aria-hidden="true" />{row.name}</span>
              <span className="personal-spend-legend-amounts num">
                <span>{row.amount === null ? "" : row.amount < 0 ? "Credit" : part > 0 && part < 0.001 ? "<0.1%" : percent.format(part)}</span>
                <strong className={row.amount !== null && row.amount < 0 ? "pos" : undefined}>{spendAmount(row, home)}</strong>
              </span>
            </span>
            {row.amount !== null && row.amount >= 0 && <span className="personal-spend-rail" aria-hidden="true">
              <i style={{ background: row.color, width: `${part ? Math.max(2, part * 100) : 0}%` }} />
            </span>}
          </button>
        </li>;
      })}
    </ul>
  </div>;
}
