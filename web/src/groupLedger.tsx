import { expenseTripPhase } from "../../worker/src/tripPhases";
import { phaseOptions } from "./tripFields";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CATEGORIES, categoryMeta } from "./categories";
import { breakdown, isSpend, memberPath, moneyCompact, type Expense, type Group, type Person } from "./data";
import { TransactionTable } from "./transactionTable";
import { filterTransactions, transactionCategory, transactionPosition, type TransactionStatus, type TransactionType } from "./transactionFilters";
import { useHomeMoney } from "./homeMoney";
import { handledTitle } from "./handledStatus";
import { canCombineExpense } from "../../worker/src/combinationMath";
import { ExpenseCombinations } from "./expenseCombinations";
import { useLedger } from "./context";
import { Picker } from "./picker";
import { Avatar, CategoryIcon } from "./ui";

type LedgerView = "summary" | "transactions";
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const shareOf = (amount: number, total: number) => total ? amount / total : 0;

export function GroupLedger({
  g, entries, memberID, perspective, view, category, onSelectCategory, onClearPerspective, onClearFilters, inspectedID, onInspect,
}: {
  g: Group;
  entries: Expense[];
  memberID?: string;
  perspective?: Person;
  view: LedgerView;
  category: string;
  onSelectCategory: (category?: string) => void;
  onClearPerspective: () => void;
  onClearFilters: () => void;
  inspectedID?: string;
  onInspect: (id: string) => void;
}) {
  const { user } = useLedger();
  const canCombine = g.members.some((member) => member.userID === user && !member.removed);
  const [combining, setCombining] = useState(false);
  const [selectedIDs, select] = useState<string[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  const eligible = useMemo(() => {
    const refunds = entries.filter(entry => entry.refundOf);
    return new Set(entries.filter(entry => canCombineExpense(entry, refunds)).map(entry => entry.id));
  }, [entries]);
  const chosen = entries.filter(entry => selectedIDs.includes(entry.id) && eligible.has(entry.id))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
  const heading = useRef<HTMLHeadingElement>(null);
  const filtersToggle = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState("");
  const [phaseFilter, setPhaseFilter] = useState("");
  const [groupByPhase, setGroupByPhase] = useState(false);
  const isTrip = g.kind === "trip";
  const phase = isTrip ? phaseFilter : "";
  const [payer, setPayer] = useState("");
  const [person, setPerson] = useState("");
  const [status, setStatus] = useState<TransactionStatus>("all");
  const [type, setType] = useState<TransactionType>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [scope, setScope] = useState<"all" | "involved" | "owes">("all");
  const involved = scope === "involved";
  const owes = scope === "owes";

  const rows = view === "transactions"
    ? filterTransactions(g, entries, {
      search, phase, category, payer, person, status, type, from, to, memberID, involved, owes, perspectiveID: perspective?.id,
    })
    : [];
  const hasAdvancedFilters = !!(category || payer || person || phase || status !== "all" || type || from || to || groupByPhase);
  const hasFilters = !!(hasAdvancedFilters || search || involved || owes || perspective);
  // While the group is viewed as a member, positions and shares follow that member.
  const focusID = perspective?.id ?? memberID;
  const focusIsMe = !perspective || perspective.id === memberID;
  const positionHeader = focusIsMe ? "Your position" : `${perspective.name}’s position`;
  const rangeInvalid = !!(from && to && from > to);

  function clearFilters() {
    setSearch("");
    setPhaseFilter("");
    setGroupByPhase(false);
    setPayer("");
    setPerson("");
    setStatus("all");
    setType("");
    setFrom("");
    setTo("");
    setScope("all");
    if (category || perspective) onClearFilters();
    filtersToggle.current?.focus({ preventScroll: true });
  }

  const sections = isTrip && groupByPhase && rows.length
    ? [...phaseOptions, { value: "", label: "Other transactions" }].map(({ value, label }) => ({
        label, rows: rows.filter((entry) => (expenseTripPhase(g, entry) ?? "") === value),
      })).filter((section) => section.rows.length > 0)
    : [{ label: "", rows }];

  return (
    <section className="group-ledger" aria-labelledby="group-ledger-title">
      <header className="workspace-section-head">
        <h2 id="group-ledger-title" ref={heading} tabIndex={-1}>{view === "summary" ? "Ledger" : "Transactions"}</h2>
        {view === "transactions" && canCombine && (eligible.size > 1 || combining) &&
          <button type="button" className="btn btn-sm" aria-pressed={combining}
            onClick={() => { select([]); setCombining(!combining); }}>
            {combining ? "Cancel selection" : "Combine expenses"}
          </button>}
      </header>

      {view === "summary" ? (
        <LedgerSummary g={g} entries={entries} memberID={focusID} shareLabel={focusIsMe ? "Your share" : `${perspective?.name}’s share`} onCategory={(cat) => {
          heading.current?.focus();
          onSelectCategory(cat);
        }} />
      ) : (
        <>
          <section className="card ledger-filters" aria-label="Transaction filters">
            <div className="ledger-filter-top">
              <input type="search" name="search" autoComplete="off" aria-label="Search transactions" placeholder="Search transactions…" value={search} onChange={e => setSearch(e.target.value)} />
              <button ref={filtersToggle} type="button" className="btn btn-sm" aria-expanded={showFilters} aria-controls="transaction-filters"
                onClick={() => setShowFilters(!showFilters)}>Filters{hasAdvancedFilters ? " · Active" : ""}</button>
              {memberID && (
                <div className="ledger-scopes" role="group" aria-label="Filter by your involvement">
                  <button type="button" className="btn btn-sm" aria-pressed={!involved && !owes && !perspective}
                    onClick={() => { setScope("all"); if (perspective) onClearPerspective(); }}>Everyone</button>
                  <button type="button" className="btn btn-sm" aria-pressed={involved} onClick={() => setScope(involved ? "all" : "involved")}>I’m involved</button>
                  <button type="button" className="btn btn-sm" aria-pressed={owes} onClick={() => setScope(owes ? "all" : "owes")}>I owe</button>
                </div>
              )}
            </div>
            <div id="transaction-filters" hidden={!showFilters}>
              <div className="ledger-filter-fields">
                <Picker label="Filter by category" value={category} search
                  onChange={onSelectCategory}
                  options={[{ value: "", label: "All categories" },
                    ...[...new Set([...CATEGORIES.map((c) => c.id), ...entries.map(transactionCategory).filter(Boolean)])].map((cat) => ({
                      value: cat, label: categoryMeta(cat).label, icon: <CategoryIcon category={cat} />,
                    })),
                  ]} />
                <Picker label="Filter by payer" value={payer} onChange={setPayer} search={g.members.length > 8}
                  options={[{ value: "", label: "Any payer" }, ...g.members.map((m) => ({ value: m.id, label: m.name }))]} />
                <Picker label="Filter by participant" value={person} onChange={setPerson} search={g.members.length > 8}
                  options={[{ value: "", label: "Any participant" }, ...g.members.map((m) => ({ value: m.id, label: m.name }))]} />
                <Picker label="Filter by status" value={status} onChange={(value) => setStatus(value as TransactionStatus)}
                  options={[
                    { value: "all", label: "Any status" }, { value: "open", label: "Needs claiming" },
                    { value: "receipt", label: "Has receipt" }, { value: "recurring", label: "Recurring" },
                    { value: "pending", label: "Pending" }, { value: "refund", label: "Refunds & credits" },
                  ]} />
                <Picker label="Filter by type" value={type} onChange={(value) => setType(value as TransactionType)}
                  options={[
                    { value: "", label: "Any type" }, { value: "expense", label: "Expense" },
                    { value: "refund", label: "Refund / credit" }, { value: "settlement", label: "Settlement" },
                  ]} />
                {isTrip && <Picker label="Filter by trip phase" value={phase} onChange={setPhaseFilter}
                  options={[{ value: "", label: "All phases" }, ...phaseOptions]} />}
              </div>
              <div className="ledger-filter-dates">
                <label className="field">From date
                  <input type="date" name="from" autoComplete="off" value={from} onChange={(event) => setFrom(event.target.value)}
                    aria-invalid={rangeInvalid || undefined} aria-describedby={rangeInvalid ? "transaction-date-error" : undefined} />
                </label>
                <label className="field">To date
                  <input type="date" name="to" autoComplete="off" value={to} onChange={(event) => setTo(event.target.value)}
                    aria-invalid={rangeInvalid || undefined} aria-describedby={rangeInvalid ? "transaction-date-error" : undefined} />
                </label>
              </div>
              {rangeInvalid && <p className="ledger-note" id="transaction-date-error" role="status">The end date must be on or after the start date.</p>}
              {isTrip && <label className="ledger-phase-toggle"><input type="checkbox" checked={groupByPhase}
                onChange={(event) => setGroupByPhase(event.target.checked)} /> Group by trip phase</label>}
            </div>
            {hasFilters && <div className="ledger-filter-foot">
              <p className="muted" role="status">
                {rows.length} of {entries.length} transactions{perspective && ` · Involving ${perspective.name}`}
              </p>
              <button type="button" className="btn btn-xs btn-ghost" onClick={clearFilters}>Clear filters</button>
            </div>}
            {owes && <p className="muted ledger-note">These entries reduce your balance. See Settle up for what you owe after payments.</p>}
            {status === "pending" && <p className="muted ledger-note">Pending amounts may change after confirmation or a refund.</p>}
          </section>

          {canCombine && chosen.length > 0 && <ExpenseCombinations group={g} chosen={chosen} select={select} onInspect={onInspect} />}
          {sections.map(({ label, rows }) => <TransactionTable
            key={JSON.stringify([label, search, category, payer, person, status, involved, owes, phase, type, from, to, perspective?.id])}
            g={g} entries={rows} all={entries} label={label || "Transactions table"}
            header={label && <h3>{label}</h3>} pageSize={label ? 5 : undefined}
            perspective={perspective ? { member: perspective, isMe: focusIsMe } : undefined}
            selectRow={canCombine && combining ? entry => {
              const checked = selectedIDs.includes(entry.id);
              const disabled = !eligible.has(entry.id) || (!!chosen.length && chosen[0].currency !== entry.currency) || (!checked && chosen.length >= 50);
              return <label className="txn-check" title={disabled ? "Choose eligible expenses in one currency" : "Select to combine"}>
                <input type="checkbox" aria-label={`Select ${entry.title}, ${moneyCompact(entry.amount, entry.currency)}`}
                  disabled={disabled} checked={checked && !disabled}
                  onChange={() => select(checked ? chosen.filter(e => e.id !== entry.id).map(e => e.id) : [...chosen.map(e => e.id), entry.id])} />
              </label>;
            } : undefined}
            inspectedID={inspectedID} onInspect={onInspect}
            empty={entries.length ? "No transactions match these filters." : "No transactions yet."}
            extra={focusID ? { header: positionHeader, cell: (entry) => {
              const mine = transactionPosition(entry, focusID);
              return mine.net ? (
                <strong className={mine.net < 0 ? "neg" : "pos"}>
                  {mine.net < 0 ? (focusIsMe ? "Owe" : "Owes") : "Owed"} {moneyCompact(Math.abs(mine.net), mine.currency)}
                  {entry.kind === "refund" && mine.net < 0 && entry.paidBy === focusID && <small className="ledger-position-note">
                    {entry.refundOf
                      ? (focusIsMe ? "Refund you received for others" : "Refund received for others")
                      : (focusIsMe ? "Credit you’re giving" : "Credit given")}
                  </small>}
                </strong>
              ) : <span className="muted">{!mine.involved ? "Not involved" : entry.handled ? handledTitle(entry)
                : entry.kind === "settlement" ? (entry.paidBy === focusID ? "Sent" : "Received") : "Even"}</span>;
            } } : undefined}
          />)}
        </>
      )}
    </section>
  );
}

function LedgerSummary({ g, entries, memberID, shareLabel, onCategory }: {
  g: Group;
  entries: Expense[];
  memberID?: string;
  shareLabel: string;
  onCategory: (category: string) => void;
}) {
  const homeMoney = useHomeMoney();
  const expenses = entries.filter(isSpend);
  const refundCount = expenses.filter((e) => e.kind === "refund").length;
  const projected = expenses.map(homeMoney.project);
  const missing = projected.some((entry) => entry === null);
  const foreign = expenses.some((entry) => entry.currency !== homeMoney.home);
  const currencies = missing ? [...new Set(expenses.map((entry) => entry.currency))].sort() : [homeMoney.home];

  if (!entries.length) return <p className="card ledger-empty muted">Add an expense to see the ledger breakdown.</p>;

  return (
    <>
      {foreign && <p className="ledger-note muted">
        {missing ? "Some exchange rates are unavailable. Spending is shown separately in each recorded currency."
          : `Spending is shown in ${homeMoney.home}. ≈ includes currency conversions.`}
      </p>}
      {currencies.map((currency) => {
        const amounts = missing ? expenses : projected.filter((e): e is Expense => e !== null);
        const matching = amounts.filter((e) => e.currency === currency).map((e) => ({ ...e, category: transactionCategory(e) }));
        const spend = breakdown(matching, g.members, currency);
        const categories = Object.entries(spend.categories).sort(([a, left], [b, right]) => right - left || a.localeCompare(b));
        const people = spend.members.filter((m) => m.expenses.length).sort((a, b) => b.share - a.share || b.paid - a.paid || a.name.localeCompare(b.name));
        const myShare = people.find((m) => m.id === memberID)?.share ?? 0;
        const format = (amount: number) => missing ? moneyCompact(amount, currency) : homeMoney.format(amount, foreign);
        return (
          <section className="ledger-statement" key={currency} aria-label={`Spending in ${currency}`}>
            <div className="card statement-totals">
              <div>
                <h3>{missing ? `Total spend in ${currency}` : "Total group spend"}</h3>
                <strong className="num statement-total">{format(spend.total)}</strong>
              </div>
              <dl>
                <div><dt>Expenses</dt><dd>{matching.filter((e) => e.kind === "expense").length}</dd></div>
                {refundCount > 0 && <div><dt>Refunds</dt><dd>{matching.filter((e) => e.kind === "refund").length}</dd></div>}
                {!missing && <div><dt>Payments</dt><dd>{entries.length - expenses.length}</dd></div>}
                {memberID && <div><dt>{shareLabel}</dt><dd>{format(myShare)}</dd></div>}
              </dl>
            </div>

            {matching.length > 0 && (
              <div className="statement-breakdowns">
                <details className="card statement-detail" open>
                  <summary>
                    <span><strong>Spending by category</strong><small>{categories.length} {categories.length === 1 ? "category" : "categories"}</small></span>
                  </summary>
                  <ul className="statement-categories">
                    {categories.map(([category, total]) => {
                      const ratio = shareOf(total, spend.total);
                      return (
                        <li key={category}>
                          <button type="button" onClick={() => onCategory(category)} title="View transactions in this category">
                            <CategoryIcon category={category} />
                            <span className="statement-category-label">
                              <strong>{categoryMeta(category).label}</strong>
                              <span className="statement-meter" aria-hidden="true">
                                <span style={{ inlineSize: `${ratio * 100}%`, background: categoryMeta(category).color }} />
                              </span>
                            </span>
                            <span className="statement-category-value">
                              <strong className="num">{format(total)}</strong>
                              <small>{spend.total ? percent.format(ratio) : "—"}</small>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </details>

                <details className="card statement-detail" open>
                  <summary>
                    <span><strong>Spending by person</strong><small>Paid, share, and percentage of total spend</small></span>
                  </summary>
                  <div className="ledger-table-scroll" tabIndex={0} role="region" aria-label={`Spending by person in ${currency}`}>
                    <table className="ledger-table statement-people">
                      <thead>
                        <tr>
                          <th scope="col">Person</th>
                          <th scope="col" className="ledger-number">Paid</th>
                          <th scope="col" className="ledger-number">Share</th>
                          <th scope="col" className="ledger-number">% of spend</th>
                        </tr>
                      </thead>
                      <tbody>
                        {people.map((m) => (
                          <tr key={m.id}>
                            <th scope="row">
                              <Link to={memberPath(g, m.id)} className="ledger-person">
                                <Avatar name={m.name} avatarURL={g.members.find((p) => p.id === m.id)?.avatarURL} size={25} />
                                {m.name} {m.id === memberID && <span className="tag tag-primary">You</span>}
                              </Link>
                            </th>
                            <td className="ledger-number">{format(m.paid)}</td>
                            <td className="ledger-number">{format(m.share)}</td>
                            <td className="ledger-number">{spend.total ? percent.format(shareOf(m.share, spend.total)) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
