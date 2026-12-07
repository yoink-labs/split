import { useMemo } from "react";
import { categoryMeta } from "./categories";
import { categoryChartColor } from "./chartColors";
import { memberName, money, type Expense, type Group, type Person } from "./data";
import { buildMemberPerspective, type PerspectiveTransfer } from "./groupPerspective";
import { useHomeMoney } from "./homeMoney";
import { Picker } from "./picker";
import { Avatar } from "./ui";

export function MemberPerspectiveCard({
  group,
  entries,
  member,
  isMe,
  suggestions,
  onClear,
  onSelectCategory,
}: {
  group: Group;
  entries: Expense[];
  member: Person;
  isMe: boolean;
  suggestions: PerspectiveTransfer[];
  onClear: () => void;
  onSelectCategory?: (category: string) => void;
}) {
  const home = useHomeMoney();
  const summary = useMemo(
    () => buildMemberPerspective(group, entries, member, home.project, home.home, suggestions),
    [group, entries, member, home.project, home.home, suggestions],
  );

  const net = home.total(summary.balances);
  const settled = Object.values(summary.balances).every((value) => value === 0);
  const netKnown = !settled && !net.missing.length && net.amount !== 0;
  const netTone = !netKnown ? "" : net.amount > 0 ? "pos" : "neg";
  const netLabel = settled
    ? "Settled up"
    : !netKnown
      ? "Net balance"
      : net.amount > 0
        ? (isMe ? "You’re owed" : "Owed")
        : (isMe ? "You owe" : "Owes");
  const formatMetric = (cents: number) =>
    summary.excluded > 0 && summary.pricedCount === 0
      ? "Rate unavailable"
      : home.format(cents, summary.estimated);

  const topCategories = summary.categories.filter((item) => item.amount > 0).slice(0, 5);
  const hasTransfers = summary.owes.length > 0 || summary.owedBy.length > 0;

  return (
    <section className="card pov-card" aria-labelledby="pov-summary-title">
      <header className="pov-head">
        <div className="pov-identity">
          <Avatar name={member.name} avatarURL={member.avatarURL} size={32} />
          <div>
            <h2 id="pov-summary-title">{isMe ? "Your view" : `${member.name}’s view`}</h2>
            <p className="muted">
              {summary.entryCount} {summary.entryCount === 1 ? "spending entry" : "spending entries"} · Net of refunds in {home.home}
              {summary.excluded > 0 && ` · ${summary.excluded} without a rate`}
            </p>
          </div>
        </div>
        <button type="button" className="btn btn-xs btn-ghost" onClick={onClear}>
          View as everyone
        </button>
      </header>

      <dl className="pov-metrics">
        <div>
          <dt>{isMe ? "You paid" : "Paid"}</dt>
          <dd className="num">{formatMetric(summary.paid)}</dd>
        </div>
        <div>
          <dt>{isMe ? "Your share" : "Share of spend"}</dt>
          <dd className="num">{formatMetric(summary.share)}</dd>
        </div>
        <div>
          <dt>{netLabel}</dt>
          <dd className={`num ${netTone}`}>
            {settled
              ? "All square"
              : net.missing.length
                ? "Rate unavailable"
                : home.format(Math.abs(net.amount), !!net.quotes.length)}
          </dd>
        </div>
      </dl>

      <div className="pov-details">
        <div className="pov-block">
          <h3>Pairwise balances</h3>
          {!hasTransfers ? (
            <p className="muted pov-empty">
              {isMe ? "You’re all settled up in this group." : `${member.name} is all settled up in this group.`}
            </p>
          ) : (
            <ul className="pov-list">
              {summary.owes.map((transfer) => (
                <li key={`owes-${transfer.currency}-${transfer.to}`} className="pov-transfer">
                  <span>
                    {isMe ? "You owe" : `${member.name} owes`}{" "}
                    <strong>{memberName(group, transfer.to)}</strong>
                  </span>
                  <span className="num neg">
                    <strong>{home.totalText({ [transfer.currency]: transfer.amount })}</strong>
                    {transfer.currency !== home.home && <small>{money(transfer.amount, transfer.currency)}</small>}
                  </span>
                </li>
              ))}
              {summary.owedBy.map((transfer) => (
                <li key={`owed-${transfer.currency}-${transfer.from}`} className="pov-transfer">
                  <span>
                    <strong>{memberName(group, transfer.from)}</strong>{" "}
                    {isMe ? "owes you" : `owes ${member.name}`}
                  </span>
                  <span className="num pos">
                    <strong>{home.totalText({ [transfer.currency]: transfer.amount })}</strong>
                    {transfer.currency !== home.home && <small>{money(transfer.amount, transfer.currency)}</small>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="pov-block">
          <h3>Spending by category</h3>
          {!topCategories.length ? (
            <p className="muted pov-empty">No category spending yet.</p>
          ) : (
            <ul className="pov-cats">
              {topCategories.map((cat) => {
                const meta = categoryMeta(cat.id);
                const color = categoryChartColor(cat.id);
                const content = (
                  <>
                    <span className="pov-cat-head">
                      <span className="pov-cat-name">
                        <i style={{ background: color }} aria-hidden="true" />
                        <span>{meta.label}</span>
                      </span>
                      <span className="num pov-cat-val">
                        <strong>{home.format(cat.amount, summary.estimated)}</strong>
                        <small className="muted">{cat.percent}%</small>
                      </span>
                    </span>
                    <span className="statement-meter" aria-hidden="true">
                      <span style={{ inlineSize: `${cat.percent}%`, background: color }} />
                    </span>
                  </>
                );
                return (
                  <li key={cat.id}>
                    {onSelectCategory ? (
                      <button type="button" className="pov-cat-btn" onClick={() => onSelectCategory(cat.id)}>
                        {content}
                      </button>
                    ) : (
                      <div className="pov-cat-row">{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/** The group header's "View as" picker; Everyone clears it. */
export function PerspectivePicker({ people, value, onChange }: {
  people: Person[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="ws-perspective">
      <span className="muted">View as</span>
      <Picker
        label="View as"
        value={value}
        onChange={onChange}
        search={people.length > 8}
        options={[
          { value: "", label: "Everyone" },
          ...people.map((person) => ({
            value: person.id,
            label: person.name,
            icon: <Avatar name={person.name} avatarURL={person.avatarURL} size={21} />,
          })),
        ]}
      />
    </div>
  );
}
