import type { Entry, HandledAmount } from "../../worker/src/ledger";
import { instantText, paymentStamp } from "./dates";
import { expenseTripPhase, tripPhaseLabels } from "../../worker/src/tripPhases";
import { Picker } from "./picker";
import { nightRate } from "../../worker/src/ledger";
import { DisputeControls } from "./disputes";
import { PaymentOptions } from "./paymentMethods";
import { entryIsEstimated, useHomeMoney } from "./homeMoney";
import { paymentRole, PendingPayments } from "./settlements";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { GroupAnalytics } from "./analyticsView";
import { groupPerspectiveMembers, groupPerspectiveParam, groupSuggestedTransfers } from "./groupPerspective";
import { MemberPerspectiveCard, PerspectivePicker } from "./memberPerspectiveCard";
import { LedgerSheet } from "./ledgerSheet";
import { categoryMeta } from "./categories";
import { Form, useLedger, value } from "./context";
import {
  buildGroupCSV,
  dateText,
  decimalAmount,
  paymentBalance,
  validatePayment,
  entryItems,
  entryPayers,
  memberName,
  memberPath,
  minor,
  money,
  moneyCompact,
  settlementEntry,
  shortDate,
  tripRangeText,
  type Expense,
  type ExpenseComment,
  type Group,
  type Person,
} from "./data";
import { convert, fx, rateText, sourceLabel, useRates, type Exchange } from "./fx";
import { CurrencySelect, RateField } from "./fxui";
import { MoneyFlowGraph } from "./moneyFlowGraph";
import { transferID } from "./moneyFlowLayout";
import { ReceiptsHub } from "./receiptsHub";
import { Avatar, AvatarStack, CategoryIcon } from "./ui";

import { GroupLedger } from "./groupLedger";
import { GroupOverview } from "./groupOverview";
import { PendingPanel, PendingSummary } from "./pending";
import { RefundForm } from "./refundForm";
import { HandledProgress, PaidAmountsForm, paidStepPeople } from "./handledPaid";
import { pendingView, refundRoom, refundsOf } from "../../worker/src/refundMath";
import { GroupMembers } from "./groupMembers";
import { GroupSettings } from "./groupSettings";
import { ChangeHistory } from "./changeHistory";
import "./groupWorkspace.css";

const tabs = ["overview", "analytics", "ledger", "transactions", "receipts", "settle", "members", "activity", "settings"] as const;
type Tab = typeof tabs[number];
const tabNames: Record<Tab, string> = {
  overview: "Overview", analytics: "Analytics", ledger: "Ledger", transactions: "Transactions",
  receipts: "Receipts", settle: "Settle up", members: "Members", activity: "Activity", settings: "Settings",
};

const splitLabels = {
  equal: "Split equally", exact: "Exact amounts", percent: "Split by percentage",
  shares: "Split by shares", adjustment: "Adjusted shares", nights: "Split by nights",
};

function EntryPeople({ g, entry, onClose }: { g: Group; entry: Expense; onClose: () => void }) {
  const homeMoney = useHomeMoney();
  function person(id: string) {
    const member = g.members.find(m => m.id === id);
    return <Link className="entry-person" to={memberPath(g, id)} onClick={onClose}>
      <Avatar name={member?.name ?? "?"} avatarURL={member?.avatarURL} size={26} />
      <strong>{memberName(g, id)}</strong>
    </Link>;
  }
  if (entry.kind === "settlement") return <div className="panel">
    <div className="row"><span className="muted">From</span>{person(entry.paidBy)}</div>
    <div className="row"><span className="muted">To</span>{person(entry.splits[0].memberID)}</div>
  </div>;

  const refund = entry.kind === "refund";
  const nights = entry.splits.some(split => split.nights !== undefined);
  const label = refund ? "Credit breakdown" : entry.bill ? "Split by item" : nights ? splitLabels.nights : splitLabels[entry.splitMode];
  const projected = homeMoney.project(entry);
  const amounts = projected ?? entry;
  const paid = new Map(entryPayers(amounts).map(part => [part.memberID, part.amount]));
  const shares = new Map(amounts.splits.map(part => [part.memberID, part]));
  const members = new Set([...paid.keys(), ...shares.keys()]);
  const format = (amount?: number) => amount === undefined ? "—" : projected
    ? homeMoney.format(amount, entryIsEstimated(entry, homeMoney.home)) : moneyCompact(amount, entry.currency);

  return <section>
    <h4 className="drawer-section-title">{label}</h4>
    {entry.spread && <p className="muted">First day {entry.spread.start} · End date {entry.spread.end} (excluded)</p>}
    <div className="panel entry-breakdown">
      <table aria-label={label}>
        <thead><tr>
          <th scope="col">Person</th>
          <th scope="col">{refund ? "Received" : "Paid"}</th>
          <th scope="col">{refund ? "Credit" : "Share"}</th>
        </tr></thead>
        {[...members].map(id => {
          const share = shares.get(id);
          return <tbody key={id}>
            <tr>
              <th scope="row">{person(id)}</th>
              <td className="num">{format(paid.get(id))}</td>
              <td className="num">{format(share?.amount)}</td>
            </tr>
            {share?.nights !== undefined && <tr><td colSpan={3} className="muted entry-stay">
              {share.stay && `${share.stay.start} to ${share.stay.end} · `}
              {share.nights} × {moneyCompact(nightRate(entry), entry.currency)}/night
            </td></tr>}
          </tbody>;
        })}
      </table>
    </div>
  </section>;
}

function ExpenseDrawer({
  g,
  entry,
  entries,
  onClose,
  onOpenReceipt,
  onInspect,
}: {
  g: Group;
  entry: Expense;
  entries: Expense[];
  onClose: () => void;
  onOpenReceipt: (id: string) => void;
  onInspect: (id: string) => void;
}) {
  const { request, save, user, data, demo } = useLedger();
  const dispute = data.disputes?.find(d => d.entryID === entry.id);
  const canDispute = !demo && entry.kind === "expense" && !entry.combinedCount && g.members.some(
    m => m.userID === user && !m.removed && entry.splits.some(s => s.memberID === m.id),
  );
  const homeMoney = useHomeMoney();
  const nav = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [comments, setComments] = useState<ExpenseComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [busy, setBusy] = useState(false);
  const [handledReport, setHandledReport] = useState<{ id: number; decision: string | null; canRespond: boolean } | null>(null);
  const [handledBusy, setHandledBusy] = useState(false);
  const [handledError, setHandledError] = useState("");
  const [refunding, setRefunding] = useState(false);
  const [confirmingPaid, setConfirmingPaid] = useState(false);
  const refund = entry.kind === "refund";
  const original = refund && entry.refundOf ? entries.find((e) => e.id === entry.refundOf) : undefined;
  const linked = entry.kind === "expense" ? refundsOf(entries, entry.id) : [];
  const room = entry.kind === "expense" && !entry.combinedCount ? refundRoom(entry, linked) : undefined;
  useEffect(() => {
    let alive = true;
    request<{ comments: ExpenseComment[] }>(`/v1/entries/${entry.id}/comments`)
      .then((res) => {
        if (alive) setComments(res.comments ?? []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [request, entry.id]);

  const canManageHandled = entry.kind === "expense" && !entry.combinedCount &&
    g.members.some((person) => person.userID === user && !person.removed);

  const canSetHandled = canManageHandled && !entry.pending;
  // Nobody to ask about when the single payer is the only person on the expense.
  const paidStep = paidStepPeople(entry).length > 0;
  // The step shows only while the expense can still be marked handled, so nothing stays hidden behind it.
  const askingPaid = confirmingPaid && canSetHandled && !entry.handledAmounts?.length;
  const handledResponsePath = `/v1/entries/${entry.id}/handled-response`;
  useEffect(() => {
    let alive = true;
    setHandledReport(null);
    if (!demo && canSetHandled && entry.handled) {
      request<{ report: typeof handledReport }>(handledResponsePath)
        .then(({ report }) => { if (alive) setHandledReport(report); })
        .catch(() => {});
    }
    return () => { alive = false; };
  }, [demo, canSetHandled, entry.handled, handledResponsePath, request]);

  async function changeHandled(action?: "approve" | "decline") {
    if (handledBusy) return;
    setHandledBusy(true);
    setHandledError("");
    try {
      if (action && handledReport) {
        await save(handledResponsePath, { report: handledReport.id, action });
        setHandledReport(action === "approve" ? { ...handledReport, decision: action, canRespond: false } : null);
      } else {
        await save(`/v1/entries/${entry.id}/handled`, { handled: !entry.handled });
      }
    } catch (error) {
      setHandledError(error instanceof Error ? error.message : "Could not update this expense.");
    } finally {
      setHandledBusy(false);
    }
  }
  const openCount = entry.bill?.items.filter((i) => !i.memberIDs.length).length ?? 0;

  async function toggleLike() {
    await save(`/v1/entries/${entry.id}/like`, {});
  }

  async function postComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim()) return;
    setBusy(true);
    try {
      const created = await request<ExpenseComment>(`/v1/entries/${entry.id}/comments`, {
        body: commentText.trim(),
      });
      setComments((c) => [...c, created]);
      setCommentText("");
    } finally {
      setBusy(false);
    }
  }

  async function deleteEntry(reason: string) {
    if (linked.length) {
      alert("Delete this expense’s refunds first. Its refunds would no longer have an original.");
      return;
    }
    const { editable: _ed, recurrence: _rec, commentCount: _cc, likeCount: _lc, likedByMe: _lm, receiptIDs: _ri, ...orig } = entry;
    await save(`/v1/entries/${entry.id}/delete`, { original: orig, reason });
    onClose();
  }

  const phase = expenseTripPhase(g, entry);

  async function setRecurrence(cadence: string) {
    await save(`/v1/groups/${g.id}/repeat`, { entryID: entry.id, cadence });
  }

  return (
    <LedgerSheet title={entry.title} onClose={onClose} heading={<>
      <p className="muted">
        {dateText(entry.createdAt)} {entry.category ? `· ${entry.category}` : ""}
        {entry.handled && " · Already handled"}
      </p>
      <div className="drawer-tags">
        {phase && phase !== "during" && <span className="tag">{tripPhaseLabels[phase]}</span>}
        {refund && <span className="tag tag-refund">{entry.refundOf ? "Refund" : "Credit"}</span>}
        {entry.pending && <span className="tag tag-pending">Pending</span>}
        {entry.paymentStatus === "approved" && <span className="tag tag-pos">Approved</span>}
        {original && <button type="button" className="ledger-refund-of" onClick={() => onInspect(original.id)}>Refund of {original.title}</button>}
        {refund && entry.refundOf && !original && <span className="muted" style={{ fontSize: 12 }}>Original expense deleted</span>}
      </div>
    </>}>
      <div className="ledger-group-sections">
          {deleting && <div className="card card-pad">
            <p>Delete {entry.title}? This updates everyone’s balances.</p>
            <Form label="Delete entry" destructive cancel={() => setDeleting(false)}
              submit={form => deleteEntry(value(form, "reason"))}>
              <label className="field">Reason for change (optional)<input name="reason" maxLength={500} /></label>
            </Form>
          </div>}
          {entry.combinedCount && g.members.some((m) => m.userID === user && !m.removed) ? (
            <div className="card card-pad">
              <p>Combined from {entry.combinedCount} expenses</p>
              <Form label="Restore original expenses" submit={async () => {
                await save(`/v1/entries/${entry.id}/uncombine`, {});
                onClose();
              }} />
            </div>
          ) : null}
          {/* Amount & FX summary */}
          <div className="card card-pad" style={{ background: "var(--bg)" }}>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
              <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.03em" }} className={"num" + (refund ? " pos" : "")}>
                {refund ? homeMoney.entry(entry).replace(/^(≈ )?/, "$1−") : homeMoney.entry(entry)}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-xs" onClick={toggleLike}>
                  {entry.likedByMe ? "♥" : "♡"} {entry.likeCount ?? 0}
                </button>
                {entry.kind === "expense" && !entry.combinedCount && !dispute?.canResolve && g.members.some(m => m.userID === user && !m.removed) && (
                  <button
                    className="btn btn-xs"
                    onClick={() => nav(`/g/${g.id}/e/${entry.id}/edit`)}
                  >
                    Edit
                  </button>
                )}
                {entry.editable && !dispute && (
                  <button className="btn btn-xs btn-danger" onClick={() => setDeleting(true)}>
                    Delete
                  </button>
                )}
              </div>
            </div>

            {canManageHandled && <HandledAmounts entry={entry} group={g} />}
            {canSetHandled && !entry.handledAmounts?.length && (
              askingPaid ? (
                <div style={{ marginTop: 12 }}>
                  <PaidAmountsForm entry={entry} group={g} close={() => setConfirmingPaid(false)} />
                </div>
              ) : (
                <>
                  <button className="btn btn-sm" style={{ marginTop: 10 }} disabled={handledBusy}
                    onClick={() => entry.handled || !paidStep ? void changeHandled() : setConfirmingPaid(true)}>
                    {entry.handled ? "Include in balances" : "Mark as handled"}
                  </button>
                  {entry.handled && paidStep && (
                    <button className="btn btn-sm" style={{ marginTop: 10, marginLeft: 8 }} onClick={() => setConfirmingPaid(true)}>
                      Edit what was paid
                    </button>
                  )}
                </>
              )
            )}
            {handledReport?.canRespond && (
              <div>
                <p className="muted">Was this expense handled outside Split?</p>
                <button className="btn btn-sm" disabled={handledBusy} onClick={() => void changeHandled("approve")}>Confirm handled</button>{" "}
                <button className="btn btn-sm" disabled={handledBusy} onClick={() => void changeHandled("decline")}>Deny and reopen</button>
              </div>
            )}
            {handledReport?.decision === "approve" && <p className="muted">You confirmed this expense was handled.</p>}
            {handledError && <p className="error-banner" role="alert">{handledError}</p>}
            {entry.kind === "expense" && !refunding && !askingPaid && room && room.total > 0 && (
              <button className="btn btn-sm" style={{ marginTop: 10, marginLeft: canSetHandled ? 8 : 0 }} onClick={() => setRefunding(true)}>
                Refund…
              </button>
            )}
            {entry.exchange?.statementAmount !== undefined && (
              <p className="muted">Original amount <b className="num">{money(entry.amount, entry.currency)}</b></p>
            )}
            {entry.exchange && (
              <p style={{ marginTop: 8, fontSize: 12.5, color: "var(--ink-2)" }}>
                {entry.exchange.statementAmount !== undefined ? "Actually charged (override)" : "Settles as"} <b className="num">{money(settlementEntry(entry).amount, entry.exchange.target)}</b>{" "}
                <span className="muted">
                  {entry.exchange.statementAmount === undefined ? "at" : "· Saved rate"} 1 {entry.currency} ≈ {rateText(entry.exchange.rateE8)} {entry.exchange.target} (
                  {sourceLabel(entry.exchange)}
                  {entry.exchange.date > entry.createdAt.slice(0, 10) ? " · latest available" : ""}
                  )
                </span>
              </p>
            )}

            {entry.notes && (
              <p style={{ marginTop: 10, fontSize: 13, color: "var(--ink-2)", paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                {entry.notes}
              </p>
            )}
          </div>

          {!refunding && !dispute && !entry.combinedCount && <PendingPanel g={g} entry={entry} entries={entries} />}

          {refunding && (
            <div className="card card-pad">
              <h4 style={{ fontSize: 13.5, marginBottom: 8 }}>Refund part or all of {entry.title}</h4>
              <RefundForm g={g} original={entry} entries={entries} onDone={() => setRefunding(false)} onCancel={() => setRefunding(false)} />
            </div>
          )}

          {linked.length > 0 && room && (
            <div className="card refund-links">
              <div className="card-head">
                <h3>Refunds</h3>
                <span className="muted" style={{ fontSize: 12 }}>
                  {money(entry.amount - room.total, entry.currency)} of {money(entry.amount, entry.currency)} refunded
                  {room.total > 0 ? ` · ${money(room.total, entry.currency)} left` : " · fully refunded"}
                </span>
              </div>
              {linked.map((r) => (
                <button type="button" className="row" key={r.id} onClick={() => onInspect(r.id)}>
                  <span>
                    <strong>{r.title}</strong>
                    <span className="muted" style={{ fontSize: 12 }}> · {shortDate(r.createdAt)} · to {r.splits.map((s) => memberName(g, s.memberID)).join(", ")}</span>
                    {r.pending && <span className="tag tag-pending">Pending</span>}
                  </span>
                  <b className="num pos">−{money(r.amount, r.currency)}</b>
                </button>
              ))}
            </div>
          )}

          {entry.bill && <div className="card card-pad">
            <strong>Items</strong>
            {entryItems(entry).map((item) => (
              <div key={item.id} className="expense-item-line">
                <div>
                  {item.title}
                  <div className="muted">
                    {item.portions.map((p) => `${memberName(g, p.memberID)} ${money(p.amount, entry.currency)}`).join(" · ")}
                  </div>
                </div>
                <b className="num">{money(item.gross, entry.currency)}</b>
              </div>
            ))}
          </div>}

          {/* Receipt callout */}
          {(entry.bill || (entry.receiptIDs && entry.receiptIDs.length > 0)) && (
            <div className="card card-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <div>
                <strong style={{ fontSize: 13.5 }}>
                  {entry.bill ? "Itemized receipt" : entry.receiptIDs?.length === 1 ? "Receipt photo" : "Receipt photos"}
                </strong>
                <p className="muted" style={{ fontSize: 12 }}>
                  {entry.bill
                    ? openCount > 0
                      ? `${openCount} unclaimed item${openCount === 1 ? "" : "s"}`
                      : entry.bill.closed
                        ? "Receipt closed"
                        : "All items claimed"
                    : `${entry.receiptIDs?.length} photo${entry.receiptIDs?.length === 1 ? "" : "s"}`}
                </p>
              </div>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => {
                  onClose();
                  onOpenReceipt(entry.id);
                }}
              >
                Open in Receipts Hub
              </button>
            </div>
          )}

          <HandledProgress entry={entry} group={g} />

          <EntryPeople g={g} entry={entry} onClose={onClose} />
          {entry.paymentStatus === "pending" && <PendingPayments group={g} paymentID={entry.id} onReverse={onClose} />}

          {/* Recurring schedule for ordinary fixed-currency expenses */}
          {entry.editable && entry.kind === "expense" && !entry.bill && !entry.exchange && !entry.spread && (
            <div className="card card-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <div>
                <strong style={{ fontSize: 13 }}>Repeat schedule</strong>
                <p className="muted" style={{ fontSize: 12 }}>Great for rent, utilities & subscriptions</p>
              </div>
              <Picker label="Recurrence"
                value={entry.recurrence ?? "off"}
                onChange={(selected) => void setRecurrence(selected)}
                 options={[{ value: "off", label: "Off" }, { value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }, { value: "yearly", label: "Yearly" }]} />
            </div>
          )}

          <ChangeHistory group={g} expense={entry.id} revision={entry} />

          <DisputeControls id={entry.id} eligible={canDispute} dispute={dispute} onChange={async () => {
            setComments((await request<{ comments: ExpenseComment[] }>(`/v1/entries/${entry.id}/comments`)).comments);
          }} />
          {/* Comments */}
          <div>
            <h4 className="drawer-section-title">
              Comments ({comments.length})
            </h4>
            <div className="comment-list" style={{ marginBottom: 10 }}>
              {comments.map((c) => (
                <div className="comment-item" key={c.id}>
                  <div className="comment-head">
                    <strong style={{ color: "var(--ink)" }}>{c.authorName}</strong>
                    <span>{instantText(c.createdAt)}</span>
                  </div>
                  <p>{c.body}</p>
                </div>
              ))}
              {!comments.length && (
                <p className="muted" style={{ fontSize: 12.5 }}>
                  No comments yet. Ask a question or leave a note for the group.
                </p>
              )}
            </div>
            <form onSubmit={postComment} style={{ display: "flex", gap: 8 }}>
              <input
                type="text"
                placeholder="Write a comment…"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                style={{ flex: 1 }}
              />
              <button className="btn btn-sm btn-primary" type="submit" disabled={busy || !commentText.trim()}>
                Post
              </button>
            </form>
          </div>
      </div>
    </LedgerSheet>
  );
}

/** An upper bound on what `from` owes `to` from confirmed entries only. */
function HandledAmounts({ entry, group }: { entry: Expense; group: Group }) {
  const { request, save, user } = useLedger();
  type Report = HandledAmount & { id: string; decision: string | null; canRespond: boolean };
  type Details = { options: HandledAmount[]; reports: Report[] };
  const [details, setDetails] = useState<Details>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const reportID=useRef(crypto.randomUUID());
  const path=`/v1/entries/${entry.id}/handled-amounts`;
  useEffect(() => {
    let live=true;
    request<Details>(path).then(data=>{ if (live) setDetails(data); }).catch(e=>{ if (live) setError(e.message); });
    return ()=>{ live=false; };
  },[path,request,entry.handledAmounts,entry.handled,entry.amount,entry.splits,revision]);
  const member=(id: string)=>group.members.find(m=>m.id===id)?.name ?? id;
  const me=group.members.find(m=>m.userID===user)?.id;
  if (!details && !error) return null;
  const reports=details?.reports.filter(r=>r.debtor===me || r.creditor===me) ?? [];
  if (!details?.options.length && !reports.length && !error) return null;
  return <details className="form-stack" open={reports.some(r=>r.canRespond) || undefined}>
    <summary>Handle my share</summary>
    {error && <p role="alert">{error}</p>}
    {details?.options.map(line=><Form key={line.creditor + ":" + line.amount} label="Record handled amount" submit={async form=>{
      await save(path,{action:"report",report:reportID.current,creditor:line.creditor,currency:line.currency,amount:minor(value(form,"amount"))});
      reportID.current=crypto.randomUUID();
      setRevision(previous=>previous+1);
    }}>
      <label className="field">
        You owe {member(line.creditor)} {money(line.amount,line.currency)} on this expense
        <input name="amount" inputMode="decimal" required defaultValue={(line.amount/100).toFixed(2)} />
      </label>
    </Form>)}
    {details?.options.length ? <p className="muted">Use this for an amount handled outside Split. A repayment already in the group ledger is counted there.</p> : null}
    {reports.map(report=><div key={report.id}>
      <p>{member(report.debtor)} → {member(report.creditor)} · {money(report.amount,report.currency)} · {
        report.decision==="approve" ? "Confirmed" : report.decision==="decline" ? "Denied" : "Awaiting confirmation"
      }</p>
      {report.canRespond && <Form label="Submit response" submit={async form=>{
        await save(path,{action:value(form,"decision"),report:report.id});
        setRevision(previous=>previous+1);
      }}>
        <label className="field">Response<select name="decision"><option value="approve">Confirm amount</option><option value="decline">Deny amount</option></select></label>
      </Form>}
    </div>)}
  </details>;
}

function groupConfirmed(confirmedOnly: Record<string, number>, from: string, to: string) {
  const owe = Math.max(0, -(confirmedOnly[from] ?? 0)), owed = Math.max(0, confirmedOnly[to] ?? 0);
  return Math.min(owe, owed);
}

function SettlePaymentForm({
  g,
  from: suggestedFrom,
  to: suggestedTo,
  amount: owed,
  currency: owedIn,
  converted,
  onDone,
}: {
  g: Group;
  from?: string;
  to?: string;
  amount?: number;
  currency: string;
  converted: Entry[];
  onDone: () => void;
}) {
  const { save, user } = useLedger();
  const people = g.members.filter((m) => !m.removed);
  const [from, setFrom] = useState(suggestedFrom ?? people.find((m) => m.userID === user)?.id ?? "");
  const [to, setTo] = useState(suggestedTo ?? "");
  const [currency, setCurrency] = useState(owedIn);
  const homeMoney = useHomeMoney();
  useRates([currency], homeMoney.home);
  const [text, setText] = useState(owed === undefined ? "" : decimalAmount(owed));
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const [day] = useState(() => paymentStamp(new Date()));
  const [paymentID] = useState(() => crypto.randomUUID());
  const { converts, target, pending } = paymentBalance(g.currency, currency, converted);

  let typed: number | null = null;
  try {
    typed = minor(text);
  } catch {
    typed = null;
  }

  return (
    <div className="payment-form">
      <Form
        label="Report payment"
        submit={async () => {
          if (!from || !to || from === to) throw new Error("Choose two different group members.");
          const amount = minor(text);
          if (converts && !exchange)
            throw new Error("Wait for the rate, or enter your own rate.");
          validatePayment(amount, target, converts ? exchange : null, owedIn, owed);
          if (pending && !confirm(`${pending} pending ${pending === 1 ? "entry" : "entries"} in ${target} may still change. This balance includes ${pending === 1 ? "it" : "them"}. Settle anyway?`)) return;
          await save("/v1/settlements", {
            id: paymentID,
            groupID: g.id,
            title: "Settle-up payment",
            amount,
            currency,
            paidBy: from,
            splits: [{ memberID: to, amount }],
            kind: "settlement",
            splitMode: "exact",
            createdAt: day,
            ...(converts && exchange ? { exchange } : {}),
          });
          onDone();
        }}
      >
        <p className="muted">Only report money already paid. Balances update immediately. The recipient or group creator can approve or reverse the payment.</p>
        {!suggestedFrom && (
          <div className="form-row">
            <label className="field">
              Paid by
              <select value={from} onChange={(e) => {
                setFrom(e.target.value);
                if (e.target.value === to) setTo("");
              }} required>
                <option value="">Choose payer</option>
                {people.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label className="field">
              Paid to
              <select value={to} onChange={(e) => setTo(e.target.value)} required>
                <option value="">Choose recipient</option>
                {people.filter((m) => m.id !== from).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          </div>
        )}
        {pending > 0 && (
          <p className="pending-warning" role="alert">
            <span className="tag tag-pending">Pending</span> {pending} {pending === 1 ? "entry" : "entries"} in {target} may still change. Settling now uses the balance that includes {pending === 1 ? "it" : "them"}.
          </p>
        )}
        <div className="form-row">
          <label className="field">
            Amount paid
            <input
              type="text"
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value)}
              required
            />
          </label>
          <CurrencySelect
            label="Paid in"
            value={currency}
            onChange={(c) => {
              setExchange(null);
              setCurrency(c);
              const q = c === owedIn ? null : fx.rate(owedIn, c);
              if (owed === undefined) return;
              setText(c === owedIn ? decimalAmount(owed) : q ? decimalAmount(convert(owed, q.rateE8)) : "");
              if (c !== owedIn) void fx.latest(owedIn, c);
            }}
          />
        </div>
        {typed !== null && typed > 0 && currency !== homeMoney.home && (
          <small className="muted">{homeMoney.totalText({ [currency]: typed })}</small>
        )}
        {converts && (
          <RateField
            key={currency}
            from={currency}
            to={g.currency}
            amount={typed}
            date={day.slice(0, 10)}
            tripRate={g.tripRates?.[currency]}
            onChange={setExchange}
          />
        )}
      </Form>
    </div>
  );
}

export function GroupWorkspace() {
  const { data } = useLedger();
  const { gid, eid } = useParams();
  const g = data.groups.find((x) => x.id === gid);
  return g ? <Workspace key={g.id} g={g} expenseID={eid} /> : <p>Group unavailable.</p>;
}

function Workspace({ g, expenseID }: { g: Group; expenseID?: string }) {
  const { data, user } = useLedger();
  const nav = useNavigate();
  const [query, setQuery] = useSearchParams();

  const selectedTab = query.get("tab") ?? "";
  const categoryParam = query.get("cat")?.trim() ?? "";
  const legacyTransactions = selectedTab === "ledger"
    && (query.get("view") === "transactions" || (!query.has("view") && query.has("cat")));
  const tab = expenseID || legacyTransactions ? "transactions" : selectedTab === "people" ? "members"
    : selectedTab === "rates" ? "settings" : tabs.find((item) => item === selectedTab) ?? "overview";
  const homeMoney = useHomeMoney();

  const [inspectID, setInspectID] = useState<string | null>(null);
  const [crediting, setCrediting] = useState(false);
  const groupActions = useRef<HTMLDetailsElement>(null);
  const receiptFocusID = query.get("receipt");

  const me = g.members.find((m) => m.userID === user);
  const [settlingKey, setSettlingKey] = useState<string | null>(() =>
    tab === "settle" && query.has("to") && query.has("currency") && me && !me.removed
      ? [query.get("currency"), me.id, query.get("to")].join(":")
      : null,
  );
  const [flowFocus, setFlowFocus] = useState<{ groupID: string; currency: string; id: string }>();

  const entries = useMemo(
    () =>
      data.entries
        .filter((e) => e.groupID === g.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [data.entries, g.id],
  );
  const perspectivePeople = useMemo(() => groupPerspectiveMembers(g, entries), [g, entries]);
  const perspective = perspectivePeople.find((member) => member.id === query.get(groupPerspectiveParam));
  const perspectiveID = perspective?.id ?? "";
  const [overviewDailyScope, setOverviewDailyScope] = useState({ perspectiveID, memberID: perspectiveID });
  if (overviewDailyScope.perspectiveID !== perspectiveID) {
    setOverviewDailyScope({ perspectiveID, memberID: perspectiveID });
  }

  function selectPerspective(id: string) {
    const params = new URLSearchParams(query);
    if (id) params.set(groupPerspectiveParam, id);
    else params.delete(groupPerspectiveParam);
    setQuery(params, { replace: true });
  }

  const converted = useMemo(() => entries.map(settlementEntry), [entries]);
  const codes = useMemo(
    () => [...new Set([g.currency, ...converted.map((e) => e.currency)])],
    [g.currency, converted],
  );
  const suggestions = useMemo(() => groupSuggestedTransfers(g, entries), [g, entries]);
  const reviewCount = (data.settlementRequests ?? []).filter(e => e.groupID === g.id && paymentRole(g, e, user)).length;
  const recorded = entries.filter(e => e.kind === "settlement" && e.paymentStatus !== "pending");
  const visibleSuggestions = perspective
    ? suggestions.filter((t) => t.from === perspective.id || t.to === perspective.id)
    : suggestions;
  const openReceiptsCount = entries.filter((e) => e.bill && !e.bill.closed && e.bill.items.some((i) => !i.memberIDs.length)).length;
  const openItemsCount = entries.reduce(
    (sum, e) => sum + (e.bill && !e.bill.closed ? e.bill.items.filter((i) => !i.memberIDs.length).length : 0),
    0,
  );

  const inspected = entries.find((e) => e.id === (expenseID ?? inspectID));

  function tabParams(next: Tab, extra?: Record<string, string>) {
    const params = new URLSearchParams({ tab: next, ...extra });
    const demo = query.get("demo");
    if (demo !== null) params.set("demo", demo);
    if (perspective) params.set(groupPerspectiveParam, perspective.id);
    return params;
  }

  function setTab(next: Tab, extra?: Record<string, string>) {
    const params = tabParams(next, extra);
    if (expenseID) nav(`/g/${g.id}?${params}`, { replace: true });
    else setQuery(params, { replace: true });
  }

  function transactionParams() {
    const params = new URLSearchParams(query);
    if (params.get("tab") === "ledger") params.delete("view");
    params.set("tab", "transactions");
    return params;
  }

  function selectTransactionCategory(category?: string) {
    const params = transactionParams();
    if (category) params.set("cat", category);
    else params.delete("cat");
    setQuery(params, { replace: true });
  }

  function clearTransactionFilters() {
    const params = transactionParams();
    params.delete("cat");
    params.delete(groupPerspectiveParam);
    setQuery(params, { replace: true });
  }

  if (expenseID && !inspected) return <p>Expense unavailable. <Link to={`/g/${g.id}?${transactionParams()}`}>Return to transactions</Link></p>;

  function exportCSV() {
    const csv = buildGroupCSV(g, entries);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${g.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-ledger.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const range = g.kind === "trip" ? tripRangeText(g.startDate, g.endDate) : "";
  const activeMembers = g.members.filter((m) => !m.removed);

  return (
    <>
      {/* Workspace Header */}
      <header className="page-head group-head">
        <div>
          <div className="group-title-line">
            <h1 className="page-title">{g.name}</h1>
            <span className="tag">{g.kind === "trip" ? "Trip" : g.kind === "home" ? "Long-term" : "Friends"}</span>
            <span className="tag">{g.currency}</span>
            {range && <span className="tag">{range}</span>}
            {g.archived && <span className="tag tag-warn">Archived</span>}
          </div>
          <div className="page-sub">
            {g.description && <span>{g.description}</span>}
            <AvatarStack people={activeMembers} size={24} />
            <span>{activeMembers.length} active {activeMembers.length === 1 ? "person" : "people"}</span>
          </div>
        </div>
        <div className="head-actions">
          <details ref={groupActions} className="group-actions"
            onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
            onKeyDown={e => { if (e.key === "Escape") { e.currentTarget.open = false; e.currentTarget.querySelector("summary")?.focus(); } }}>
            <summary className="btn btn-sm">Group actions</summary>
            {/* Safari moves focus outside the menu before clicking links or buttons. Keep
                focus on the trigger during pointer activation so blur cannot close it early. */}
            <div onMouseDown={e => e.preventDefault()} onClick={() => { if (groupActions.current) groupActions.current.open = false; }}>
              <button type="button" onClick={() => setCrediting(true)}>Add credit</button>
              <button type="button" onClick={() => setTab("settle")}>Settle up</button>
              <button type="button" onClick={exportCSV}>Export CSV</button>
              <Link to={`/g/${g.id}/summary`}>Export PDF</Link>
            </div>
          </details>
          <Link className="btn btn-sm btn-primary" to={`/g/${g.id}/new`}>
            + Add expense
          </Link>
        </div>
      </header>

      {/* Workspace Tabs */}
      <div className="ws-tabs">
        <nav className="ws-tab-list" aria-label="Group sections">
          {tabs.map(id => <Link className="ws-tab" key={id} aria-current={tab === id ? "page" : undefined}
            to={`/g/${g.id}?${tabParams(id)}`}>
            {tabNames[id]}
            {id === "transactions" && <span className="ws-tab-badge">{entries.length}</span>}
            {id === "receipts" && openReceiptsCount > 0 && <span className="ws-tab-badge warn">{openReceiptsCount} open</span>}
            {id === "settle" && (reviewCount > 0
              ? <span className="ws-tab-badge warn">{reviewCount} to review</span>
              : suggestions.length > 0 && <span className="ws-tab-badge">{suggestions.length}</span>)}
          </Link>)}
        </nav>
        <div className="group-section-picker"><Picker label="Group section" value={tab}
          options={tabs.map(id => ({ value: id, label: tabNames[id] }))} onChange={id => setTab(id as Tab)} /></div>
        {perspectivePeople.length > 0 && ["overview", "transactions", "ledger", "analytics"].includes(tab) && (
          <PerspectivePicker people={perspectivePeople} value={perspective?.id ?? ""} onChange={selectPerspective} />
        )}
      </div>

      {perspective && (tab === "overview" || tab === "ledger" || tab === "transactions") && (
        <MemberPerspectiveCard
          group={g}
          entries={entries}
          member={perspective}
          isMe={perspective.id === me?.id}
          suggestions={suggestions}
          onClear={() => selectPerspective("")}
          onSelectCategory={
            tab === "overview"
              ? (cat) => setTab("overview", cat ? { cat } : undefined)
              : (cat) => selectTransactionCategory(cat)
          }
        />
      )}

      {tab === "overview" && (
        <GroupOverview group={g} entries={entries} account={me} perspective={perspective}
          category={categoryParam}
          onCategory={category => setTab("overview", category ? { cat: category } : undefined)}
          onInspect={setInspectID} inspectedID={inspected?.id}
          dailyMemberID={overviewDailyScope.memberID}
          onDailyMember={memberID => setOverviewDailyScope({ perspectiveID, memberID })}
          transactions={category => `/g/${g.id}?${tabParams("transactions", category ? { cat: category } : undefined)}`}
          detailPath={(entry, category) => `/g/${g.id}/e/${entry.id}?${tabParams("transactions", category ? { cat: category } : undefined)}`}
          analytics={`/g/${g.id}?${tabParams("analytics")}`}
          receipts={`/g/${g.id}?${tabParams("receipts")}`} openReceipts={openReceiptsCount} openItems={openItemsCount}
          balances={<section className="card personal-panel" aria-labelledby="overview-owes-title">
            <h2 id="overview-owes-title">{perspective ? `${perspective.name}’s transfers` : "Who owes whom"}</h2>
            <p className="muted">{visibleSuggestions.length
              ? `${visibleSuggestions.length} simplified ${visibleSuggestions.length === 1 ? "transfer" : "transfers"} to settle`
              : perspective ? `${perspective.name} is settled up.` : "Everyone is settled up."}</p>
            {!!visibleSuggestions.length && (
              <ul className="bounded-list overview-owes-list">
                {visibleSuggestions.map(t => (
                  <li className="personal-group-row" key={t.currency + "-" + t.from + "-" + t.to}>
                    <strong className="overview-transfer-names">
                      {memberName(g, t.from)} <span className="muted" aria-hidden="true">→</span>{" "}
                      <span className="visually-hidden">owes </span>{memberName(g, t.to)}
                    </strong>
                    <span className="num overview-transfer-amt">
                      <strong>{homeMoney.totalText({ [t.currency]: t.amount })}</strong>
                      {t.currency !== homeMoney.home && <small>Pay {money(t.amount, t.currency)}</small>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link className="btn btn-xs" to={`/g/${g.id}?${tabParams("settle")}`}>Open money flow</Link>
          </section>} />
      )}

      {tab === "analytics" && (
        <GroupAnalytics g={g} entries={entries} demo={query.get("demo")} member={perspective}
          onMemberChange={selectPerspective} inspectedID={inspected?.id} onInspect={setInspectID} />
      )}

      {(tab === "ledger" || tab === "transactions") && (
        <GroupLedger
          g={g} entries={entries} memberID={me?.id} perspective={perspective}
          onClearPerspective={() => selectPerspective("")}
          onClearFilters={clearTransactionFilters}
          view={tab === "ledger" ? "summary" : "transactions"}
          category={categoryParam ? categoryMeta(categoryParam).id : ""}
          onSelectCategory={selectTransactionCategory}
          inspectedID={inspected?.id}
          onInspect={setInspectID}
        />
      )}

      {/* TAB 3: RECEIPTS HUB */}
      {tab === "receipts" && (
        <ReceiptsHub key={receiptFocusID} g={g} entries={entries} initialEntryID={receiptFocusID} />
      )}

      {/* TAB 4: SETTLE UP & MONEY FLOW GRAPH */}
      {tab === "settle" && (
        <div className="form-stack" style={{ gap: 20 }}>
          <header className="workspace-section-head">
            <h2>Settle up</h2>
            <div className="head-actions">
              <Link className="btn btn-sm btn-ghost" to={`/g/${g.id}?${tabParams("activity", {type:"settlement"})}`}>Payment history</Link>
              {me && !me.removed && g.members.filter((m) => !m.removed).length >= 2 && (
                <button type="button" className="btn btn-sm btn-primary" aria-expanded={settlingKey === "report"}
                  onClick={() => setSettlingKey(settlingKey === "report" ? null : "report")}>
                  {settlingKey === "report" ? "Close payment form" : "Report a payment"}
                </button>
              )}
            </div>
          </header>
          {settlingKey === "report" && me && !me.removed && <section className="card card-pad">
            <SettlePaymentForm g={g} currency={g.currency} converted={converted} onDone={() => setSettlingKey(null)} />
          </section>}
          <PendingPayments group={g} />
          {codes.map((currency) => {
            const transfers = suggestions.filter((transfer) => transfer.currency === currency);
            const payments = recorded.filter(e => (e.exchange?.target ?? e.currency) === currency);
            const pendingHere = pendingView(converted, currency);
            const pendingRaw = entries.filter((e) => pendingHere.pending.some((p) => p.id === e.id));
            return (
              <div key={g.id + ":" + currency} className="form-stack" style={{ gap: 14 }}>
              <PendingSummary g={g} pending={pendingRaw} withPending={pendingHere.withPending}
                confirmedOnly={pendingHere.confirmedOnly} currency={currency} me={me?.id} />
              <div className="grid-sidebar-r settlement-layout">
                <MoneyFlowGraph
                  g={g} entries={entries} currency={currency} suggested={transfers}
                  focus={flowFocus?.groupID === g.id && flowFocus.currency === currency ? flowFocus : undefined}
                />

                <div className="card">
                  <div className="card-head suggested-heading">
                    <h3>Suggested payments · {currency}</h3>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {transfers.length} transfer{transfers.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  {!transfers.length ? (
                    <div className="card-pad">
                      <p className="pos" style={{ fontWeight: 600 }}>Everyone is square in {currency}.</p>
                    </div>
                  ) : (
                    <div>
                      {transfers.map((t) => {
                        const key = currency + ":" + t.from + ":" + t.to;
                        const recipient = g.members.find((m) => m.id === t.to);
                        const payer = g.members.find((m) => m.id === t.from);
                        const canSettle = me && !me.removed && payer && !payer.removed && recipient && !recipient.removed;
                        const isOpen = canSettle && settlingKey === key;
                        return (
                          <div key={key} className="suggested-payment">
                            <div className="suggested-route">
                              <span><strong>{memberName(g, t.from)}</strong> owes <strong>{memberName(g, t.to)}</strong></span>
                              <strong className="suggested-amount num">{money(t.amount, currency)}</strong>
                            </div>
                            {pendingHere.pending.length > 0 && (() => {
                              const firm = groupConfirmed(pendingHere.confirmedOnly, t.from, t.to);
                              return <div className="muted suggested-estimate">Includes pending · confirmed only {firm ? `up to ${money(firm, currency)}` : "nothing owed"}</div>;
                            })()}
                            {currency !== homeMoney.home && (
                              <div className="muted suggested-estimate">{homeMoney.totalText({ [currency]: t.amount })} in {homeMoney.home}</div>
                            )}
                            <div className="suggested-actions">
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`Show ${memberName(g, t.from)} to ${memberName(g, t.to)} on graph`}
                                onClick={() => setFlowFocus({ groupID: g.id, currency, id: transferID(t) })}
                              >
                                Show on graph
                              </button>
                              {canSettle && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  aria-expanded={isOpen}
                                  onClick={() => setSettlingKey(isOpen ? null : key)}
                                >
                                  {isOpen ? "Close" : "Report payment"}
                                </button>
                              )}
                            </div>

                            {canSettle && t.from === me.id && <PaymentOptions person={recipient} amount={t.amount} currency={currency} />}

                            {isOpen && (
                              <SettlePaymentForm
                                g={g}
                                from={t.from}
                                to={t.to}
                                amount={t.amount}
                                currency={currency}
                                converted={converted}
                                onDone={() => setSettlingKey(null)}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                {payments.length > 0 && <section className="card recorded-payments">
                  <div className="card-head"><h3>Recorded payments · {currency}</h3></div>
                  <div className="bounded-list">
                    {payments.map(payment => (
                      <button type="button" className="row recorded-payment" key={payment.id} onClick={() => setInspectID(payment.id)}>
                        <span>
                          <strong>{memberName(g, payment.paidBy)} paid {memberName(g, payment.splits[0].memberID)}</strong>
                          <small className="muted">{dateText(payment.createdAt)}{payment.paymentStatus === "approved" && " · Approved"}</small>
                        </span>
                        <span className="num">
                          <strong>{money(settlementEntry(payment).amount, currency)}</strong>
                          {payment.currency !== currency && <small className="muted">Sent {money(payment.amount, payment.currency)}</small>}
                          {currency !== homeMoney.home && payment.currency !== homeMoney.home && <small className="muted">{homeMoney.entry(payment)}</small>}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>}
              </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "members" && <GroupMembers key={g.id} group={g} entries={entries} />}
      {tab === "activity" && <ChangeHistory group={g} liveIDs={new Set(entries.map(entry => entry.id))} revision={entries} />}
      {tab === "settings" && <GroupSettings key={g.id} g={g} showRates={selectedTab === "rates"} />}

      {crediting && (
        <div className="drawer-backdrop" onClick={() => setCrediting(false)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()} aria-label="Record a credit"
            onKeyDown={(event) => { if (event.key === "Escape") setCrediting(false); }}>
            <div className="drawer-head">
              <h3 style={{ fontSize: 15, fontWeight: 700 }}>Record a credit</h3>
              <button className="btn btn-sm btn-ghost" onClick={() => setCrediting(false)} aria-label="Close">✕</button>
            </div>
            <div className="drawer-body">
              <RefundForm g={g} entries={entries} onDone={() => setCrediting(false)} onCancel={() => setCrediting(false)} />
              <p className="muted" style={{ fontSize: 12.5 }}>To refund a specific expense, open it and choose Refund….</p>
            </div>
          </aside>
        </div>
      )}

      {/* Slide-over Expense Inspector */}
      {inspected && (
        <ExpenseDrawer
          key={inspected.id}
          g={g}
          entry={inspected}
          entries={entries}
          onInspect={(id) => {
            if (expenseID) nav(`/g/${g.id}/e/${id}?${transactionParams()}`, { replace: true });
            else setInspectID(id);
          }}
          onClose={() => {
            setInspectID(null);
            if (expenseID) nav(`/g/${g.id}?${transactionParams()}`, { replace: true });
          }}
          onOpenReceipt={(id) => {
            setInspectID(null);
            setTab("receipts", { receipt: id });
          }}
        />
      )}

    </>
  );
}
