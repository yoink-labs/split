import { useId, useState } from "react";
import { percents, type CategoryTotal } from "./analytics";
import { categoryMeta } from "./categories";
import { categoryChartColor } from "./chartColors";

interface DonutValue<ID extends string> {
  id: ID;
  label: string;
  amount: number | null;
  color: string;
  detail: string;
}

interface Selection<ID extends string> {
  active?: ID | "";
  onSelect?: (id: ID) => void;
}

export function BreakdownDonut<ID extends string>({ rows, label, total, format, active = "", onSelect }: Selection<ID> & {
  rows: DonutValue<ID>[];
  label: string;
  total: number | null;
  format: (amount: number) => string;
}) {
  const totalID = useId();
  const [hovered, setHovered] = useState("");
  const [focused, setFocused] = useState("");
  const selected = rows.find(row => row.id === (hovered || focused || active));
  const positive = rows.filter(row => (row.amount ?? 0) > 0);
  const weights = positive.map(row => row.amount ?? 0);
  const positiveTotal = weights.reduce((sum, amount) => sum + amount, 0);
  const shares = percents(weights);
  const percentages = new Map(positive.map((row, index) => [row.id, shares[index]]));
  const selectedShare = selected ? percentages.get(selected.id) : undefined;
  const amountText = (amount: number | null) => amount === null ? "Rate unavailable" : format(amount);
  const centerValue = amountText(selected ? selected.amount : total);
  const circumference = 2 * Math.PI * 83;
  let offset = 0;

  return (
    <div className="donut-layout" onKeyDown={event => {
      if (event.key === "Escape") { setHovered(""); setFocused(""); }
    }}>
      <p className="visually-hidden" id={totalID}>{label}: {amountText(total)}</p>
      <div className="donut-stage">
        <svg className="donut-svg" viewBox="0 0 200 200" width="200" height="200" aria-hidden="true">
          <circle cx="100" cy="100" r="83" fill="none" stroke="var(--surface-2)" strokeWidth="18" />
          {positive.map(row => {
            const length = (row.amount ?? 0) / positiveTotal * circumference;
            const gap = positive.length > 1 ? Math.min(2.2, length * 0.24) : 0;
            const start = offset + gap / 2;
            offset += length;
            return (
              <circle key={row.id} cx="100" cy="100" r="83" fill="none" stroke={row.color} strokeWidth="18"
                strokeDasharray={`${length - gap} ${circumference}`} strokeDashoffset={-start}
                transform="rotate(-90 100 100)" className={onSelect ? "donut-slice clickable" : "donut-slice"}
                data-dimmed={selected && selected.id !== row.id ? "true" : undefined}
                onPointerEnter={event => { if (event.pointerType !== "touch") setHovered(row.id); }}
                onPointerLeave={() => setHovered("")}
                onClick={() => onSelect?.(row.id)} />
            );
          })}
        </svg>
        <div className="donut-readout" aria-hidden="true">
          <span className="donut-readout-label">
            {selected && <i className="donut-swatch" style={{ background: selected.color }} />}
            <span>{selected?.label ?? label}</span>
          </span>
          <strong className="num" data-compact={centerValue.length > 13}>{centerValue}</strong>
          {selectedShare !== undefined && <small>{selectedShare}% of positive amounts</small>}
        </div>
      </div>

      {rows.length ? (
        <ul className="donut-list" aria-label={label} aria-describedby={totalID}>
          {rows.map(row => {
            const share = percentages.get(row.id);
            const content = <>
              <i className="donut-swatch" style={{ background: row.color }} aria-hidden="true" />
              <span className="donut-row-label">
                <strong>{row.label}</strong>
                <small>{row.detail}</small>
              </span>
              <span className="donut-row-val">
                <b className={row.amount !== null && row.amount < 0 ? "num pos" : "num"}>{amountText(row.amount)}</b>
                {share !== undefined && <small>{share}%</small>}
              </span>
              {share !== undefined && <span className="donut-share-rail" aria-hidden="true">
                <span style={{ inlineSize: `${share}%`, background: row.color }} />
              </span>}
            </>;
            return (
              <li key={row.id}>
                {onSelect ? (
                  <button type="button" className="donut-row" aria-pressed={active === row.id}
                    data-highlighted={selected?.id === row.id}
                    onPointerEnter={event => { if (event.pointerType !== "touch") setHovered(row.id); }}
                    onPointerLeave={() => setHovered("")}
                    onFocus={() => setFocused(row.id)} onBlur={() => setFocused("")}
                    onClick={() => onSelect(row.id)}>{content}</button>
                ) : <div className="donut-row">{content}</div>}
              </li>
            );
          })}
        </ul>
      ) : <p className="muted donut-empty">No priced expenses in this view.</p>}
    </div>
  );
}

export function CategoryDonut({ categories, total, format, active, onSelect, label = "Net spend" }: Selection<string> & {
  categories: CategoryTotal[];
  label?: string;
  total: number | null;
  format: (amount: number) => string;
}) {
  return <BreakdownDonut label={label} total={total} format={format} active={active} onSelect={onSelect}
    rows={categories.map(({ id, amount, count }) => ({
      id, label: categoryMeta(id).label, amount, color: categoryChartColor(id),
      detail: `${count} ${count === 1 ? "entry" : "entries"}`,
    }))} />;
}
