import type { ReactNode } from "react";
import { moneyCompact } from "./data";
import type { SpendSort } from "./personalSpend";
import "./homeDashboard.css";

type BalanceRow = { currency: string; owe: number; owed: number };
type ChartSlice = { id: string; name: string; color: string; amount: number | null; converted: boolean };
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
export const SPEND_PAGE_SIZE = 20;

export function NetPosition({ rows, children }: { rows: BalanceRow[]; children?: ReactNode }) {
  return <section className="card personal-balance" aria-label="Net position">
    <h2>Net position</h2>
    {rows.map(({ currency, owe, owed }) => {
      const net = owed - owe;
      const tone = net < 0 ? "neg" : net > 0 ? "pos" : "";
      return <div className="personal-balance-row" key={currency}>
        <span className="personal-currency">{currency}</span>
        <dl>
          <div><dt>Net balance</dt><dd className={`num ${tone}`}>{net < 0 && "−"}{moneyCompact(Math.abs(net), currency)}</dd></div>
          <div><dt>You owe</dt><dd className="num">{moneyCompact(owe, currency)}</dd></div>
          <div><dt>You’re owed</dt><dd className="num">{moneyCompact(owed, currency)}</dd></div>
        </dl>
      </div>;
    })}
    {children}
  </section>;
}

export function SpendingList({ id, label, count, period, sort, onSort, summary, scrollKey, page, onPage, empty, children, footer }: {
  id: string;
  label: string;
  count: number;
  period: string;
  sort: SpendSort;
  onSort: (sort: SpendSort) => void;
  summary: ReactNode;
  scrollKey: string;
  page: number;
  onPage: (page: number) => void;
  empty: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const lastPage = Math.max(0, Math.ceil(count / SPEND_PAGE_SIZE) - 1);
  const start = page * SPEND_PAGE_SIZE;
  return <section className="card personal-spend-card personal-spend-transactions" aria-labelledby={id}>
    <header className="personal-spend-table-head">
      <div>
        <h2 id={id} title={label}>{label}</h2>
        <p className="muted" aria-live="polite">{count.toLocaleString()} {count === 1 ? "transaction" : "transactions"} · {period}</p>
      </div>
      <select aria-label="Sort spending transactions" value={sort} onChange={event => onSort(event.target.value as SpendSort)}>
        <option value="date_desc">Newest</option>
        <option value="date_asc">Oldest</option>
        <option value="amount_desc">Highest</option>
        <option value="amount_asc">Lowest</option>
      </select>
      <p className="muted personal-spend-list-total">{summary}</p>
    </header>
    <div className="personal-spend-list-frame">
      <div className="personal-spend-scroll" key={scrollKey}>
        {count ? <ul aria-label="Spending transactions" className="personal-spend-list">{children}</ul>
          : <p className="personal-spend-list-empty muted">{empty}</p>}
      </div>
    </div>
    {lastPage > 0 && <footer className="personal-spend-pages">
      <span className="num">{(start + 1).toLocaleString()}–{Math.min(count, start + SPEND_PAGE_SIZE).toLocaleString()} of {count.toLocaleString()}</span>
      <div>
        <button className="btn btn-xs" type="button" aria-label="Previous page" disabled={page === 0}
          onClick={() => onPage(page - 1)}><span aria-hidden="true">‹</span></button>
        <button className="btn btn-xs" type="button" aria-label="Next page" disabled={page === lastPage}
          onClick={() => onPage(page + 1)}><span aria-hidden="true">›</span></button>
      </div>
    </footer>}
    {footer}
  </section>;
}

export function SpendingChart({ rows, centerLabel, total, format, active, onSelect }: {
  rows: ChartSlice[];
  centerLabel: string;
  total: string;
  format: (row: ChartSlice) => string;
  active?: string;
  onSelect?: (id: string) => void;
}) {
  const positive = rows.filter(row => row.amount !== null && row.amount > 0);
  const positiveTotal = positive.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  const share = (row: ChartSlice) => positiveTotal ? Math.max(0, row.amount ?? 0) / positiveTotal : 0;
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
            onClick={() => onSelect?.(row.id)}><title>{row.name} · {format(row)}</title></circle>;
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
                <strong className={row.amount !== null && row.amount < 0 ? "pos" : undefined}>{format(row)}</strong>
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
