import { instantText } from "./dates";
import { useHomeMoney } from "./homeMoney";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useLedger } from "./context";
import { dateText, memberName, money, type Group } from "./data";

export function PendingPayments({ group }: { group?: Group }) {
  const { data, save, user } = useLedger();
  const homeMoney = useHomeMoney();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [denying, setDenying] = useState<string>();
  const groups = group ? [group] : data.groups;
  const requests = (data.settlementRequests ?? []).flatMap((entry) => {
    const g = groups.find((item) => item.id === entry.groupID);
    return g ? [{ entry, g }] : [];
  });
  if (!requests.length) return result ? <p className="muted" role="status">{result}</p> : null;

  async function decide(id: string, action: "approve" | "decline") {
    if (busy) return;
    setBusy(id);
    setError("");
    setResult("");
    try {
      await save(`/v1/settlements/${id}/${action}`, {});
      setDenying(undefined);
      setResult(action === "approve" ? "Receipt confirmed." : "Payment denied and reversed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update this payment.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h3>Payments awaiting receipt confirmation</h3>
          <p className="muted">These payments already count toward balances. A denial reverses the payment.</p>
        </div>
      </div>
      {result && <p className="card-pad muted" role="status">{result}</p>}
      {error && <p className="error-banner" role="alert">{error}</p>}
      {requests.map(({ entry, g }) => {
        const recipient = g.members.find((member) => member.id === entry.splits[0]?.memberID);
        const incoming = recipient?.userID === user && !recipient.removed;
        return (
          <div className="row" key={entry.id} style={{ flexWrap: "wrap", gap: 12 }}>
            <div>
              <strong>{`${memberName(g, entry.paidBy)} paid ${incoming ? "you" : recipient?.name ?? "a member"}`}</strong>
              <span className="num" style={{ marginLeft: 8 }}>{homeMoney.entry(entry)}</span>
              {entry.currency !== homeMoney.home && <div className="muted">Payment sent as {money(entry.amount, entry.currency)}</div>}
              <div className="muted" style={{ fontSize: 12 }}>
                {!group && <><Link to={`/g/${g.id}?tab=settle`}>{g.name}</Link> · </>}
                {entry.reportedAt ? instantText(entry.reportedAt) : dateText(entry.createdAt)}
                {entry.reporterMemberID && ` · Reported by ${memberName(g, entry.reporterMemberID)}`}
                {!incoming && !recipient?.userID && " · Waiting for recipient to join"}
              </div>
              {entry.notes && <p>{entry.notes}</p>}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {incoming && (denying === entry.id ? (
                <>
                  <button className="btn btn-sm" disabled={Boolean(busy)} onClick={() => setDenying(undefined)}>Keep payment</button>
                  <button className="btn btn-sm" disabled={Boolean(busy)} onClick={() => void decide(entry.id, "decline")}>Deny and reverse payment</button>
                </>
              ) : (
                <>
                  <button className="btn btn-sm" disabled={Boolean(busy)} onClick={() => setDenying(entry.id)}>Deny receipt</button>
                  <button className="btn btn-sm btn-primary" disabled={Boolean(busy)} onClick={() => void decide(entry.id, "approve")}>Confirm received</button>
                </>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
