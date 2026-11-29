import { useMemo, useState } from "react";
import { categoryMeta } from "./categories";
import { categoryChartColor } from "./chartColors";
import { dailyCostPortions, dailySeries, filterDailyCategories, type CostDay, type DailyCostBasis } from "./dailySeries";
import { entryPayers, moneyCompact, type Expense, type Group } from "./data";
import { useHomeMoney } from "./homeMoney";
import { Picker } from "./picker";
import "./dailyCostView.css";

const dateLabel = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const asDate = (iso: string) => new Date(iso + "T00:00:00Z");
const basisLabels = { share: "Share", paid: "Paid" } as const;

function shiftMonth(month: string, delta: number) {
  const date = asDate(month + "-01");
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

function DailyPlot({ series, month, rangeMonths, currency, from, to, basisLabel, hidden, onToggle, onInspect }: {
  series?: Map<string, CostDay>; month: string; rangeMonths: number; currency: string; from: string; to: string;
  basisLabel?: string;
  hidden: ReadonlySet<string>; onToggle: (category: string) => void; onInspect: (id: string) => void;
}) {
  const [hover, setHover] = useState("");
  const [selected, setSelected] = useState("");
  const [focusedDay, setFocusedDay] = useState("");
  const start = +asDate(shiftMonth(month, 1 - rangeMonths) + "-01");
  const next = asDate(month + "-01");
  const end = next.setUTCMonth(next.getUTCMonth() + 1);
  const count = (end - start) / 86400000;
  const { days, categories, totals } = useMemo(() => {
    const source = Array.from({ length: count }, (_, index) => {
      const date = new Date(start + index * 86400000).toISOString().slice(0, 10);
      return series?.get(date) ?? { date, amount: 0, items: [] };
    }).filter(day => (!from || day.date >= from) && (!to || day.date <= to));
    return filterDailyCategories(source, hidden);
  }, [count, start, series, from, to, hidden]);
  const multipleMonths = days[0]?.date.slice(0, 7) !== days.at(-1)?.date.slice(0, 7);
  const high = Math.max(0, ...days.map(day => day.positive));
  const low = Math.min(0, ...days.map(day => day.negative));
  const span = high - low || 1;
  const zero = -low / span * 100;
  const inspected = days.find(day => day.date === selected);
  const hovered = days.find(day => day.date === hover);
  const activeDays = days.filter(day => day.items.length);
  const selectableDays = days.filter(day => day.items.length || day.date === selected);
  const fmt = (value: number) => moneyCompact(value, currency);
  return <>
    <div className="daily-summary">
      <strong>{fmt(days.reduce((sum, day) => sum + day.amount, 0))}</strong>
      <span>{basisLabel && `${basisLabel} total · `}{currency} · {activeDays.length} {activeDays.length === 1 ? "day" : "days"} with activity</span>
    </div>
    {categories.length > 0 && <ul className="analytics-legend tchart-legend daily-legend" aria-label="Filter daily costs by category">
      {categories.map(id => <li key={id}><button type="button" aria-pressed={!hidden.has(id)} onClick={() => onToggle(id)}>
        <i aria-hidden="true" style={{ background: categoryChartColor(id) }} />{categoryMeta(id).label}{" "}
        <span className="daily-legend-total">{fmt(totals.get(id) ?? 0)}</span>
      </button></li>)}
    </ul>}
    {activeDays.length > 0 ?
      <div className="daily-plot" onMouseLeave={() => setHover("")}>
        <div className="daily-axis" aria-hidden="true">
          <i>{fmt(high)}</i><i>{fmt(low)}</i>
          {high > 0 && <span style={{ top: 0 }}>{fmt(high)}</span>}
          {low < 0 && <span style={{ bottom: 0 }}>{fmt(low)}</span>}
          {(low === 0 || high === 0 || (zero > 12 && zero < 88)) &&
            <span style={high === 0 && low < 0 ? { top: 0 } : { bottom: zero + "%" }}>0</span>}
        </div>
        <div className="daily-columns" role="group" aria-label="Daily amounts, use arrow keys to move between days">
          <div className="daily-zero" style={{ bottom: zero + "%" }} />
          {days.map((day, i) => <button type="button" key={day.date}
            className="daily-column"
            aria-label={dateLabel.format(asDate(day.date)) + ", " + fmt(day.amount)}
            tabIndex={day.date === (focusedDay || activeDays[0]?.date) ? 0 : -1}
            aria-pressed={selected === day.date} data-active={hover === day.date || undefined}
            onMouseEnter={() => setHover(day.date)} onFocus={() => { setHover(day.date); setFocusedDay(day.date); }} onBlur={() => setHover("")}
            onClick={() => { setSelected(day.date); setHover(""); }}
            onKeyDown={event => {
              const sibling = event.key === "ArrowLeft" ? event.currentTarget.previousElementSibling
                : event.key === "ArrowRight" ? event.currentTarget.nextElementSibling : null;
              if (sibling instanceof HTMLButtonElement) { event.preventDefault(); sibling.focus(); }
              if (event.key === "Escape") setHover("");
            }}>
            {day.segments.map(segment => <span key={segment.id} className="daily-bar" aria-hidden="true"
              style={{ background: categoryChartColor(segment.id), top: (high - segment.top) / span * 100 + "%",
                height: Math.abs(segment.amount) / span * 100 + "%" }} />)}
            {(multipleMonths ? day.date.endsWith("-01") || i === 0 : i === 0 || i === days.length - 1 || (i % 5 === 0 && days.length - i > 2)) &&
              <span className="daily-tick" aria-hidden="true">{multipleMonths ? asDate(day.date).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }) : Number(day.date.slice(-2))}</span>}
          </button>)}
        </div>
        {hovered && <div className="daily-tooltip" role="tooltip"
          style={{ [days.indexOf(hovered) > days.length / 2 ? "left" : "right"]: "0.65rem" }}>
          <strong>{dateLabel.format(asDate(hovered.date))} <b>{fmt(hovered.amount)}</b></strong>
          {hovered.items.slice(0, 4).map(item => <span key={item.id}><i className="donut-swatch" style={{ background: categoryChartColor(categoryMeta(item.category).id) }} aria-hidden="true" /><span>{categoryMeta(item.category).label} · {item.title}</span><b>{fmt(item.amount)}</b></span>)}
          {hovered.items.length > 4 && <small>+{hovered.items.length - 4} more</small>}
          {!hovered.items.length && <small>No expenses</small>}
        </div>}
      </div>
      : <p className="daily-empty">{categories.length ? "Select a category to show its daily costs." : "No daily costs in this period and currency."}</p>}
    {selectableDays.length > 0 &&
      <div className="daily-day-picker"><Picker label="Day to inspect" value={selected} onChange={setSelected}
        options={[{ value: "", label: "Choose a day…" }, ...selectableDays.map(day => ({
          value: day.date, label: dateLabel.format(asDate(day.date)) + " · " + fmt(day.amount),
        }))]} /></div>}
    {inspected ? <section className="daily-detail" aria-label="Expenses for selected day" aria-live="polite">
      <div className="daily-detail-head"><h4>{dateLabel.format(asDate(inspected.date))}</h4><strong>{fmt(inspected.amount)}</strong></div>
      {inspected.items.map(item => <button type="button" className="daily-expense" key={item.id} onClick={() => onInspect(item.id)}>
        <span><strong>{item.title}</strong><small>{categoryMeta(item.category).label}</small></span><b>{fmt(item.amount)} ›</b>
      </button>)}
      {!inspected.items.length && <p>No expenses on this day.</p>}
    </section> : activeDays.length > 0 && <p className="daily-hint">Select a day to see its expenses.</p>}
  </>;
}

export function DailyCostView({ g, entries, memberID: scope, onMemberChange, from = "", to = "", onInspect }: {
  g: Group; entries: Expense[]; memberID: string; onMemberChange: (id: string) => void; from?: string; to?: string; onInspect: (id: string) => void;
}) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  function onToggle(category: string) {
    setHidden(previous => {
      const next = new Set(previous);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }
  const [requestedMonth, setMonth] = useState("");
  const [rangeMonths, setRangeMonths] = useState(1);
  const [preferredCurrency, setCurrency] = useState("");
  const [converted, setConverted] = useState(false);
  const [memberBasis, setMemberBasis] = useState<DailyCostBasis>("share");
  const basis = scope ? memberBasis : "share";
  const { home, project } = useHomeMoney();
  const reports = useMemo(() => {
    function build(basis: DailyCostBasis) {
      const relevant = entries.filter(entry => dailyCostPortions(entry, scope, basis).length);
      const priced = converted ? relevant.map(project) : relevant;
      const available = priced.filter((entry): entry is Expense => entry !== null);
      return { dates: dailySeries(available, scope, from, to, basis), missing: priced.length - available.length };
    }
    const share = build("share");
    return { share, paid: scope ? build("paid") : share };
  }, [entries, scope, converted, project, from, to]);
  const report = reports[basis];
  const periods = [reports.share.dates, reports.paid.dates];
  const defaultDates = reports.share.dates.size ? reports.share.dates : reports.paid.dates;
  const months = Array.from(new Set(Array.from(defaultDates.values()).flatMap(days =>
    Array.from(days.keys(), day => day.slice(0, 7))))).sort();
  const min = from.slice(0, 7);
  const max = to.slice(0, 7);
  const fallback = months.at(-1) || max || min || g.startDate?.slice(0, 7) || new Date().toISOString().slice(0, 7);
  const month = requestedMonth && (!min || requestedMonth >= min) && (!max || requestedMonth <= max) ? requestedMonth : fallback;
  const codes = [...new Set(periods.flatMap(dates => [...dates.keys()]))].sort();
  const startMonth = shiftMonth(month, 1 - rangeMonths);
  const codesInPeriod = codes.filter(code => periods.some(dates => [...(dates.get(code)?.keys() ?? [])].some(day => {
    const dayMonth = day.slice(0, 7);
    return dayMonth >= startMonth && dayMonth <= month;
  })));
  const availableCodes = codesInPeriod.length ? codesInPeriod : codes;
  const currency = availableCodes.includes(preferredCurrency) ? preferredCurrency
    : availableCodes.includes(g.currency) ? g.currency : availableCodes[0] || (converted ? home : g.currency);
  const people = g.members.filter(m => !m.removed || entries.some(e =>
    e.splits.some(s => s.memberID === m.id) || entryPayers(e).some(payer => payer.memberID === m.id)));
  return <section className="card daily-card" aria-label="Daily costs">
    <header className="daily-head"><h3>Daily costs</h3>
      <Picker label="Daily costs for" value={scope} onChange={onMemberChange} search={people.length > 8}
        options={[{ value: "", label: "Whole group" }, ...people.map(m => ({ value: m.id, label: m.name }))]} />
    </header>
    <div className="daily-controls">
      {scope && <div className="seg" role="group" aria-label="Daily cost basis">
        {(["share", "paid"] as const).map(value => <button type="button" key={value}
          aria-pressed={basis === value} onClick={() => setMemberBasis(value)}>{basisLabels[value]}</button>)}
      </div>}
      <div className="daily-month">
        <button type="button" aria-label="Previous month" disabled={month <= (min || "0001-01")} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <input title={rangeMonths === 1 ? "Chart month" : "Three months ending in"} type="month" aria-label="Chart month" value={month} min={min || "0001-01"} max={max || "9999-12"}
            onChange={e => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value); }} />
        <button type="button" aria-label="Next month" disabled={month >= (max || "9999-12")} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      <div className="daily-period"><Picker label="Chart period" value={String(rangeMonths)} onChange={value => setRangeMonths(Number(value))}
        options={[{ value: "1", label: "1 month" }, { value: "3", label: "3 months" }]} /></div>
      <div className="daily-money-controls">
        {!converted && availableCodes.length > 1 && <Picker label="Chart currency" value={currency} onChange={setCurrency}
          options={availableCodes.map(code => ({ value: code, label: code }))} />}
        <label className="check"><input type="checkbox" checked={converted} onChange={e => setConverted(e.target.checked)} />Convert to {home}</label>
      </div>
    </div>
    {scope && <p className="daily-note">{basis === "share"
      ? "Assigned costs, with lodging shown by stay night."
      : "Amounts paid or refunded on the recorded expense date."}</p>}
    {converted && <p className="daily-note">Converted to {home} using exchange rates or the recorded card charge.</p>}
    {report.missing > 0 && <p role="status">{report.missing} {report.missing === 1 ? "expense omitted" : "expenses omitted"} because a rate is unavailable.</p>}
    <DailyPlot key={[g.id, scope, month, rangeMonths, currency, converted, from, to].join("|")} series={report.dates.get(currency)}
      basisLabel={scope ? basisLabels[basis] : undefined}
      {...{ month, rangeMonths, currency, from, to, hidden, onToggle, onInspect }} />
  </section>;
}
