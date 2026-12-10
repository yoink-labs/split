import { useState } from "react";
import { handledProgress } from "../../worker/src/ledger";
import { Form, useLedger } from "./context";
import { decimalAmount, entryPayers, memberName, minor, money, settlementEntry, type Expense, type Group } from "./data";

/** With one payer, everyone else's amount is what they sent that person, who covers the rest. */
const singlePayer = (entry: Expense) => {
  const payers = entryPayers(settlementEntry(entry));
  return payers.length === 1 ? payers[0].memberID : undefined;
};

/**
 * What the "already paid" step starts from: the amounts on record (also the ones a reopened expense
 * kept), or each person's current share when there are none or they no longer fit the expense.
 */
function paidStartingAmounts(entry: Expense): Map<string, number> {
  const recorded = handledProgress({ ...entry, handled: true });
  if (recorded?.every((line) => line.alreadyPaid >= 0)) return new Map(recorded.map((line) => [line.memberID, line.alreadyPaid]));
  const settled = settlementEntry(entry);
  return new Map([...entryPayers(settled).map((p) => [p.memberID, 0] as const), ...settled.splits.map((s) => [s.memberID, s.amount] as const)]);
}

/** The people the step asks about. Empty when the single payer is the only person on the expense. */
export const paidStepPeople = (entry: Expense) => [...paidStartingAmounts(entry).keys()].filter((id) => id !== singlePayer(entry));

/** Each person's line on a handled expense with recorded amounts: what they paid, their share now, what is left. */
export function HandledProgress({ entry, group }: { entry: Expense; group: Group }) {
  const progress = handledProgress(entry);
  if (!progress) return null;
  const currency = settlementEntry(entry).currency;
  return (
    <div>
      <h4 className="drawer-section-title">Already paid outside Split</h4>
      <div className="panel">
        {progress.map((line) => (
          <div className="row" key={line.memberID}>
            <span>
              <strong className="drawer-row-name">{memberName(group, line.memberID)}</strong>
              <br />
              <small className="muted">
                Paid {money(line.alreadyPaid, currency)} · share {money(line.share, currency)}
              </small>
            </span>
            <b className={"num " + (line.difference > 0 ? "neg" : line.difference < 0 ? "pos" : "muted")}>
              {line.difference > 0 ? "Owes " + money(line.difference, currency)
                : line.difference < 0 ? "Gets back " + money(-line.difference, currency) : "Settled"}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Confirms what each person already paid before an expense is marked handled, or corrects it afterwards. */
export function PaidAmountsForm({ entry, group, close }: { entry: Expense; group: Group; close: () => void }) {
  const { save } = useLedger();
  const settled = settlementEntry(entry);
  const payer = singlePayer(entry);
  const people = paidStepPeople(entry);
  const [amounts, setAmounts] = useState(() => {
    const start = paidStartingAmounts(entry);
    return Object.fromEntries(people.map((id) => [id, decimalAmount(start.get(id) ?? 0)]));
  });
  // An empty field counts as nothing paid.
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
        // The problem is already on screen below the amounts.
        if (problem) return;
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
      {problem ? <p className="error-banner" role="alert">{problem}</p> : payer && (
        <p className="muted">
          {memberName(group, payer)} paid the bill and covers the remaining {money(rest, settled.currency)}.
        </p>
      )}
    </Form>
  );
}
