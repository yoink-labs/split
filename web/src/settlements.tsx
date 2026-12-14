import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useLedger } from "./context";
import { dateText, memberName, money, type Expense, type Group } from "./data";
import { instantText } from "./dates";
import { useHomeMoney } from "./homeMoney";

export function paymentRole(group: Group, entry: Expense, user: string) {
  const me = group.members.find(member => member.userID === user && !member.removed);
  if (!me) return;
  if (me.id === entry.splits[0]?.memberID) return "recipient";
  if (group.isCreator) return "creator";
}

export function PendingPayments({ group, paymentID, onReverse }: { group?: Group; paymentID?: string; onReverse?: () => void }) {
  const { data, save, user } = useLedger();
  const homeMoney = useHomeMoney();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [reversing, setReversing] = useState<string>();
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(""), 5000);
    return () => window.clearTimeout(timer);
  }, [result]);
  const groups = group ? [group] : data.groups;
  const requests = (data.settlementRequests ?? []).flatMap((entry) => {
    if (paymentID && paymentID !== entry.id) return [];
    const g = groups.find((item) => item.id === entry.groupID);
    return g ? [{ entry, g, role: paymentRole(g, entry, user) }] : [];
  });
  if (!requests.length) return result ? <p className="muted" role="status">{result}</p> : null;

  async function decide(entry: Expense, g: Group, action: "approve" | "decline") {
    if (busy) return;
    const { id } = entry;
    setBusy(id);
    setError("");
    setResult("");
    try {
      await save(`/v1/settlements/${id}/${action}`, {});
      if (action === "decline") onReverse?.();
      setReversing(undefined);
      const payment = `${money(entry.amount, entry.currency)} from ${memberName(g, entry.paidBy)} to ${memberName(g, entry.splits[0].memberID)}`;
      setResult(action === "approve" ? `Approved ${payment}.` : `Reversed ${payment}. Balances updated.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update this payment.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="card payment-review">
      <div className="card-head">
        <div>
          <h3>{paymentID ? "Awaiting approval" : "Payments awaiting approval"}</h3>
          <p className="muted">Already included in balances. The recipient or group creator can approve or reverse a payment.</p>
        </div>
      </div>
      {result && <p className="card-pad muted" role="status">{result}</p>}
      {error && <p className="error-banner" role="alert">{error}</p>}
      {requests.map(({ entry, g, role }) => {
        const payer = g.members.find(member => member.id === entry.paidBy);
        const recipient = memberName(g, entry.splits[0].memberID);
        const route = `${payer?.userID === user ? "You" : payer?.name ?? "A member"} paid ${role === "recipient" ? "you" : recipient}`;
        return (
          <div className="row payment-review-row" key={entry.id}>
            <div className="payment-review-info">
              {!paymentID && <strong>{route}</strong>}
              <div className="muted">
                {!group && <><Link to={`/g/${g.id}?tab=settle`}>{g.name}</Link> · </>}
                {entry.reporterMemberID && `Reported by ${memberName(g, entry.reporterMemberID)} · `}
                {entry.reportedAt ? instantText(entry.reportedAt) : dateText(entry.createdAt)}
              </div>
              {!paymentID && entry.notes && <p>{entry.notes}</p>}
            </div>
            {(!paymentID || entry.currency !== homeMoney.home) && <div className="payment-review-amount num">
              <strong>{money(entry.amount, entry.currency)}</strong>
              {!paymentID && entry.currency !== homeMoney.home && <div className="muted">{homeMoney.entry(entry)}</div>}
            </div>}
            {role && <div className="payment-actions" role="group" aria-label={route}>
              {reversing === entry.id ? (
                <>
                  <button className="btn btn-sm" disabled={!!busy} onClick={() => setReversing(undefined)}>Cancel</button>
                  <button className="btn btn-sm btn-danger" disabled={!!busy} onClick={() => void decide(entry, g, "decline")}>Reverse payment</button>
                </>
              ) : (
                <>
                  <button className="btn btn-sm" disabled={!!busy} onClick={() => setReversing(entry.id)}>Reverse…</button>
                  <button className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => void decide(entry, g, "approve")}>
                    {role === "recipient" ? "Confirm received" : "Approve payment"}
                  </button>
                </>
              )}
            </div>}
            {role && reversing === entry.id && <p role="alert" className="payment-reversal">
              Reversing removes this payment from balances. The reversal stays in group activity.
            </p>}
          </div>
        );
      })}
    </section>
  );
}
