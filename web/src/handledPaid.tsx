import { useState } from "react";
import { handledProgress } from "../../worker/src/ledger";
import { Form, useLedger } from "./context";
import { entryPayers, memberName, minor, money, settlementEntry, type Expense, type Group } from "./data";

const decimal = (amount: number) => (amount / 100).toFixed(2);

/** Each person's line on a handled expense with recorded amounts: what they paid, their share now, what is left. */
export function HandledProgress({ entry, group }: { entry: Expense; group: Group }) {
  const progress = handledProgress(entry);
  if (!progress) return null;
  const currency = settlementEntry(entry).currency;
  return (
    <div>
      <h4 style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 8 }}>Already paid outside Split</h4>
      <div className="panel">
        {progress.map((line) => (
          <div className="row" key={line.memberID}>
            <span>
              <strong style={{ fontSize: 13.5, color: "var(--ink)" }}>{memberName(group, line.memberID)}</strong>
              <br />
              <small className="muted">
                Paid {money(line.alreadyPaid, currency)} · share {money(line.share, currency)}
              </small>
            </span>
            <b className="num" style={{ color: line.difference > 0 ? "var(--neg)" : line.difference < 0 ? "var(--pos)" : "var(--muted)" }}>
              {line.difference > 0 ? "Owes " + money(line.difference, currency)
                : line.difference < 0 ? "Gets back " + money(-line.difference, currency) : "Even"}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Confirms what each person already paid before an expense is marked handled, or corrects it afterwards.
 * It starts from the amounts on record, or from the current shares when there are none.
 */
export function PaidAmountsForm({ entry, group, close }: { entry: Expense; group: Group; close: () => void }) {
  const { save } = useLedger();
  const settled = settlementEntry(entry);
  const payers = entryPayers(settled);
  // With one payer, everyone else's amount is what they sent that person, who covers the rest.
  const payer = payers.length === 1 ? payers[0].memberID : undefined;
  const recorded = handledProgress({ ...entry, handled: true });
  const start = new Map<string, number>(recorded
    ? recorded.map((line) => [line.memberID, line.alreadyPaid])
    : [...payers.map((p) => [p.memberID, 0] as const), ...settled.splits.map((s) => [s.memberID, s.amount] as const)]);
  const people = [...start.keys()].filter((id) => id !== payer);
  const [amounts, setAmounts] = useState(() => Object.fromEntries(people.map((id) => [id, decimal(Math.max(start.get(id) ?? 0, 0))])));
  const total = people.reduce((sum, id) => {
    try { return sum + minor(amounts[id] || "0"); } catch { return NaN; }
  }, 0);
  const rest = settled.amount - total;
  const problem = Number.isNaN(total) ? "Enter amounts with up to two decimal places."
    : payer ? (rest < 0 ? "These amounts are more than the total." : "")
    : rest !== 0 ? `These amounts must add up to ${money(settled.amount, settled.currency)}.` : "";

  return (
    <Form
      label={entry.handled ? "Save amounts" : "Mark as handled"}
      cancel={close}
      submit={async () => {
        if (problem) throw new Error(problem);
        const paid = Object.fromEntries(people.map((id) => [id, minor(amounts[id] || "0")]));
        await save(`/v1/entries/${entry.id}/${entry.handled ? "handled-baseline" : "handled"}`, entry.handled ? { paid } : { handled: true, paid });
        close();
      }}
    >
      <p className="muted">
        What did each person already pay for this, in {settled.currency}? Split will only count the difference from their share.
      </p>
      <div className="expense-payer-amounts">
        {people.map((id) => (
          <div className="expense-payer-row" key={id}>
            <span>{memberName(group, id)}</span>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              aria-label={`Amount already paid by ${memberName(group, id)}`}
              value={amounts[id] ?? ""}
              onChange={(e) => setAmounts({ ...amounts, [id]: e.target.value })}
            />
          </div>
        ))}
      </div>
      {!problem && payer && (
        <p className="muted">
          {memberName(group, payer)} paid the bill and covers the remaining {money(rest, settled.currency)}.
        </p>
      )}
      {problem && <p className="muted" role="status">{problem}</p>}
    </Form>
  );
}
