import { tripPhaseLabels, type TripPhase } from "../../worker/src/tripPhases";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Form, useLedger } from "./context";
import { memberName, memberPath, money, shortDate, type Group } from "./data";
import { activityDayLabel, historyBounds, instantDate, instantText, localDay, shiftDay } from "./dates";
import { Picker } from "./picker";
import { Avatar } from "./ui";
import "./changeHistory.css";

type Change = { before: unknown; after: unknown };
type Event = {
  id: number; actor: string | null; actorName: string | null; member: string | null;
  timestamp: string; type: string; entity: string; expense: string | null;
  action: string; title: string | null; reason: string | null;
  currency: string | null; chargedCurrency: string | null;
  payment?: { from: string; to: string; amount: number; creator: boolean };
  changes: Record<string, Change>;
};
type Page = { events: Event[]; next: number | null };

const types = {
  expense: "Expenses", receipt: "Receipts", refund: "Refunds", credit: "Credits",
  settlement: "Payments", member: "Members", group: "Group settings",
};
const actions: Record<string, string> = {
  add: "added", edit: "updated", delete: "deleted", restore: "restored", remove: "removed",
  link: "linked", unlink: "unlinked", rename: "renamed", record: "recorded", approve: "approved",
  decline: "declined", cancel: "canceled", combine: "combined", "undo-combine": "undid the combination of",
  close: "closed", reopen: "reopened", claim: "changed the claims on", unclaim: "unclaimed items on",
  "receipt-people": "updated the people on", pair: "paired", move: "moved", detach: "detached", schedule: "updated the schedule for",
  dispute: "disputed", "dispute-edit": "resolved the dispute by editing",
  "dispute-dismiss": "dismissed the dispute on", "dispute-withdraw": "withdrew the dispute on",
  "handle-amount": "reported a handled amount on", "handle-amount-approve": "confirmed a handled amount on",
  "handle-amount-decline": "denied a handled amount on",
  recurring: "recorded", resolve: "resolved", "payment-methods": "updated group payment methods for",
};
const labels: Record<string, string> = {
  paidBy: "Payer", payers: "Payers", splits: "Shares", createdAt: "Date", chargedAmount: "Charged amount",
  chargedCurrency: "Charged currency", splitMode: "Split method", bill: "Receipt items",
  sources: "Original expenses", kind: "Group type", phase: "Trip phase", canonicalMember: "Linked member",
  linkedAccount: "Linked account", handled: "Outside settlement",
};
const preferredFields = ["amount", "chargedAmount", "payers", "paidBy", "category", "name", "title", "status", "handled",
  "splitMode", "splits", "participants", "createdAt", "bill", "phase"];
const filterKeys = ["expense", "member", "type", "from", "to"];
const rangeOptions = [
  {value:"",label:"Any time"}, {value:"today",label:"Today"}, {value:"week",label:"Last 7 days"},
  {value:"month",label:"Last 30 days"}, {value:"custom",label:"Custom dates"},
];

function readableKey(field: string) {
  if (labels[field]) return labels[field];
  return field.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, letter => letter.toUpperCase());
}

function memberLabel(group: Group, value: unknown) {
  if (typeof value !== "string") return "None";
  return group.members.some(member => member.id === value) ? memberName(group, value) : "Former member";
}

function format(field: string, side: "before" | "after", event: Event, group: Group): string {
  const value = event.changes[field]?.[side];
  if (field === "phase") return value == null ? "Automatic" : tripPhaseLabels[value as TripPhase] ?? String(value);
  if (value == null) return "None";
  if (field === "kind" && event.type === "group") {
    const names: Record<string,string> = {trip:"Trip",home:"Long-term / Home",friend:"Friends tab"};
    return names[String(value)] ?? String(value).replaceAll("_", " ");
  }
  if (field === "sources" && Array.isArray(value)) return `${value.length} ${value.length === 1 ? "expense" : "expenses"}`;
  const currency = String(event.changes.currency?.[side] ?? event.currency ?? group.currency);
  const name = (id: unknown) => memberLabel(group, id);
  if (typeof value === "number" && (field === "amount" || field === "chargedAmount")) {
    const code = field === "chargedAmount" ? String(event.changes.chargedCurrency?.[side] ?? event.chargedCurrency ?? currency) : currency;
    return money(value, code);
  }
  if (["paidBy", "canonicalMember"].includes(field)) return name(value);
  if (field === "linkedAccount") return group.members.find(member => member.userID === value)?.name ?? "Linked account";
  if (field === "status" && event.type === "settlement") {
    if (value === "approved" && event.action === "record") return "Settled";
    const paymentStatuses: Record<string, string> = {
      pending: "Awaiting approval", approved: "Approved", declined: "Reversed", cancelled: "Canceled",
    };
    return paymentStatuses[String(value)] ?? String(value);
  }
  if (field === "handled") return value ? "Handled" : "Open";
  if (typeof value === "string") {
    if (["createdAt", "startDate", "endDate"].includes(field)) return shortDate(value);
    if (["archivedAt", "removedAt", "reportedAt", "resolvedAt"].includes(field)) return instantText(value);
  }
  if (field === "participants" && Array.isArray(value)) return value.map(name).join(", ") || "None";
  if ((field === "splits" || field === "payers") && Array.isArray(value)) {
    return value.map((p: { memberID: string; amount: number; nights?: number; stay?: {start: string; end: string} }) => {
      const stay = p.stay ? ", " + p.stay.start + " to " + p.stay.end : "";
      const nights = p.nights === undefined ? "" : " (" + p.nights + " nights" + stay + ")";
      return name(p.memberID) + " " + money(p.amount, currency) + nights;
    }).join(", ") || "None";
  }
  if (field === "bill" && typeof value === "object" && "items" in value && Array.isArray(value.items)) {
    const bill = value as { closed: boolean; tax: number; tip: number; items: {title: string; amount: number; memberIDs: string[]; shares?: Record<string, number>}[] };
    const items = bill.items.map(i => i.title + " " + money(i.amount, currency) +
      " (" + (i.memberIDs.map(id => name(id) + (i.shares?.[id] ? " ×" + i.shares[id] / 100 : "")).join(", ") || "unclaimed") + ")");
    return [bill.closed ? "Closed" : "Open", ...items, "Tax " + money(bill.tax, currency), "Tip " + money(bill.tip, currency)].join(" · ");
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return field === "status" ? String(value).replaceAll("_", " ") : String(value);
}

function eventCategory(event: Event) {
  if (event.action === "handled" || event.type === "settlement") return "payment";
  if (event.type === "refund" || event.type === "credit") return "credit";
  if (event.type === "member" || event.type === "receipt" || event.type === "group") return event.type;
  return "expense";
}

const glyphs: Record<string, string> = {
  credit:"M7 7h9a3 3 0 0 1 0 6h-4m-1-10L7 7l4 4",
  receipt:"M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6",
  payment:"M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4",
  member:"M16 20v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m10-12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm5 2v6m-3-3h6",
  group:"M5 6h14M5 12h14M5 18h14M9 4v4m6 2v4m-4 2v4",
  expense:"M12 4H5v15h15v-7M16 5l3 3m-9 6 1-4 6-6 3 3-6 6-4 1",
};
function EventIcon({ kind }: { kind: string }) {
  return <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.65"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[kind] ?? glyphs.expense} /></svg>;
}

function sentence(event: Event, item: ReactNode, group: Group): {text:ReactNode; primary?:string} {
  const changed = (key: string) => event.changes[key]?.before != null && event.changes[key]?.after != null;
  if (["edit", "update", "reopen"].includes(event.action)) {
    if (changed("paidBy")) {
      return {text:<>changed the payer on {item} from {format("paidBy","before",event,group)} to {format("paidBy","after",event,group)}</>,primary:"paidBy"};
    }
    if (event.changes.payers && event.type === "expense") return {text:<>changed who paid for {item}</>,primary:"payers"};
    if (changed("amount")) return {text:<>changed the amount on {item}</>,primary:"amount"};
    if (changed("chargedAmount")) return {text:<>changed the card charge on {item}</>,primary:"chargedAmount"};
    if (changed("category")) return {text:<>changed the category on {item}</>,primary:"category"};
    if (event.changes.splits) return {text:<>changed the split on {item}</>,primary:"splits"};
  }
  if (event.type === "settlement") {
    if (event.action === "record") return {text:<>reported {item}</>};
    if (event.action === "approve") return {text:<>approved {item}</>};
    if (event.action === "decline") return {text:<>reversed {item}</>};
  }
  switch (event.action) {
    case "handled": return {text:event.changes.handled?.after ? <>marked {item} as paid outside Split</> : <>reopened {item} for settlement</>};
    default: return {text:<>{actions[event.action] ?? "updated"} {item}</>};
  }
}

function values(event: Event, group: Group, field: string) {
  const before = format(field,"before",event,group);
  const after = format(field,"after",event,group);
  const compare = event.changes[field].before != null || (field === "phase" && event.action === "edit");
  return compare ? <><span>{before}</span><span className="history-arrow" aria-label="changed to">→</span><span>{after}</span></> : <span>{after}</span>;
}

function groupedDays(events: Event[]) {
  const days = new Map<string, Event[]>();
  for (const event of events) {
    const instant = instantDate(event.timestamp);
    const key = instant ? localDay(instant) : "";
    const list = days.get(key) ?? [];
    if (!days.has(key)) days.set(key,list);
    list.push(event);
  }
  return [...days];
}

function dateRange(value: string, now: Date) {
  const to = localDay(now);
  return { from: shiftDay(to, value === "week" ? -6 : value === "month" ? -29 : 0), to };
}

function DateFields({ from, to, onApply, onClose }: {
  from: string; to: string; onApply: (from: string,to: string) => void; onClose: () => void;
}) {
  const [error,setError] = useState("");
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const start = String(data.get("from") ?? ""), end = String(data.get("to") ?? "");
    if (start && end && start>end) { setError("Choose an end date on or after the start date."); return; }
    onApply(start,end);
    onClose();
  }
  return <form className="history-date-form" onSubmit={apply} aria-label="Custom activity dates">
    <label>From<input type="date" name="from" defaultValue={from} autoComplete="off" /></label>
    <label>Through<input type="date" name="to" defaultValue={to} autoComplete="off" /></label>
    <div className="history-date-actions">
      <button type="submit" className="btn btn-sm">Apply dates</button>
      <button type="button" className="history-text-button" onClick={onClose}>Cancel</button>
    </div>
    {error && <p role="alert" className="history-date-error">{error}</p>}
  </form>;
}

export function ChangeHistory({ group, expense, liveIDs, revision }: {
  group: Group; expense?: string; liveIDs?: ReadonlySet<string>; revision?: object;
}) {
  const {request,save,user,demo} = useLedger();
  const [params,setParams] = useSearchParams();
  const now = new Date();
  const [result,setResult] = useState<{key:string;page?:Page;error?:string}>();
  const [retry,setRetry] = useState(0);
  const [loadingMore,setLoadingMore] = useState(false);
  const [moreError,setMoreError] = useState("");
  const [editingDates,setEditingDates] = useState(false);
  const pendingMore = useRef<object>(null);
  const detailID = useId();
  const activity = "/g/" + group.id + "?tab=activity";
  const filter = new URLSearchParams(expense ? {expense} : filterKeys.flatMap(key => {
    if (key === "from" || key === "to") return [];
    const value = params.get(key);
    return value ? [[key,value]] : [];
  }));
  const preset = expense ? "" : params.get("range") ?? "";
  const selectedDates = ["today", "week", "month"].includes(preset) ? dateRange(preset, now) : undefined;
  const safeDay = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && shiftDay(value, 0) === value ? value : "";
  const from = expense ? "" : selectedDates?.from ?? safeDay(params.get("from"));
  const to = expense ? "" : selectedDates?.to ?? safeDay(params.get("to"));
  for (const [key, value] of Object.entries(historyBounds(from, to))) filter.set(key, value);
  const endpoint = "/v1/groups/" + group.id + "/history?" + filter;
  const current = result?.key === endpoint ? result : undefined;
  const page = current?.page;
  const expenseFilter = expense ? null : filter.get("expense");
  const range = selectedDates ? preset : from || to ? "custom" : "";
  const currentRange = editingDates ? "custom" : range;

  useEffect(() => {
    let active = true;
    pendingMore.current = null;
    setLoadingMore(false);
    setMoreError("");
    setResult(undefined);
    request<Page>(endpoint).then(value => {
      if (active) setResult({key:endpoint,page:value});
    }).catch((e: unknown) => {
      if (active) setResult({key:endpoint,error:e instanceof Error ? e.message : "Try loading activity again."});
    });
    return () => { active = false; pendingMore.current = null; };
  }, [demo,endpoint,request,retry,revision]);

  function update(values: Record<string, string>, keepEvent = false) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (!keepEvent) next.delete("event");
      for (const [key,value] of Object.entries(values)) {
        if (value) next.set(key,value);
        else next.delete(key);
      }
      return next;
    }, {replace:true});
  }

  function updateRange(value: string) {
    setEditingDates(value==="custom");
    if (value!=="custom") update({range:value,from:"",to:""});
  }

  async function more() {
    if (!page?.next || pendingMore.current) return;
    const loading = {};
    pendingMore.current = loading;
    setLoadingMore(true);
    setMoreError("");
    const query = new URLSearchParams(filter);
    query.set("before",String(page.next));
    try {
      const next = await request<Page>("/v1/groups/" + group.id + "/history?" + query);
      if (pendingMore.current !== loading) return;
      setResult(current => current?.page === page ? {
        key:endpoint,page:{events:[...page.events,...next.events.filter(event=>!page.events.some(old=>old.id===event.id))],next:next.next},
      } : current);
    } catch (e) {
      if (pendingMore.current === loading) setMoreError(e instanceof Error ? e.message : "Try loading earlier changes again.");
    } finally {
      if (pendingMore.current === loading) {
        pendingMore.current = null;
        setLoadingMore(false);
      }
    }
  }

  const title = expense ? "History" : "Activity";
  const typeFilter = filter.get("type") ?? "";
  const memberFilter = filter.get("member") ?? "";
  const lifecycle = expenseFilter && page?.events.find(event=>event.type==="expense" && event.entity===expenseFilter &&
    ["add","delete","restore","combine","undo-combine"].includes(event.action));
  const filtered = !expense && [...filter.keys()].length>0;
  return (
    <section className="card card-pad change-history" aria-label={title}>
      <header className="history-header"><h4>{title}</h4></header>
      {!expense && <div className="history-toolbar" role="group" aria-label="Activity filters">
        <div className="history-pick"><span>Person</span><Picker label="Person" value={memberFilter} onChange={value=>update({member:value})}
          search={group.members.length>8} options={[{value:"",label:"Everyone"},...group.members.map(person=>({value:person.id,label:person.name})),
            ...(memberFilter && !group.members.some(person=>person.id===memberFilter) ? [{value:memberFilter,label:"Former member"}] : [])]} /></div>
        <div className="history-pick"><span>Type</span><Picker label="Type" value={typeFilter} onChange={value=>update({type:value})}
          options={[{value:"",label:"All changes"},...Object.entries(types).map(([value,label])=>({value,label})),
            ...(typeFilter && !Object.hasOwn(types,typeFilter) ? [{value:typeFilter,label:"Selected type"}] : [])]} /></div>
        <div className="history-pick"><span>Date range</span><Picker label="Date range" value={currentRange} onChange={updateRange}
          options={rangeOptions} /></div>
        {expenseFilter && <button type="button" className="history-text-button history-filter-reset" onClick={()=>update({expense:""})}>Show all expenses</button>}
        {editingDates && <DateFields key={from+"|"+to} from={from} to={to} onApply={(start,end)=>update({range:"",from:start,to:end})}
          onClose={()=>setEditingDates(false)} />}
        {!editingDates && range==="custom" && <p className="history-date-caption">
          {from && to ? <>{shortDate(from)} through {shortDate(to)}</> : from ? <>From {shortDate(from)}</> : <>Through {shortDate(to)}</>}
        </p>}
      </div>}
      <div className="history-feed" aria-busy={!page && !current?.error}>
        {current?.error ? <div className="history-state">
          <p role="alert">{current.error}</p>
          <button type="button" className="btn btn-sm" onClick={()=>setRetry(key=>key+1)}>Try again</button>
        </div> : !page ? <div className="history-state" role="status"><p>Loading {expense ? "history" : "activity"}…</p></div>
          : page.events.length===0 ? <div className="history-state">
            <strong>{filtered ? "No matching changes" : "No changes yet"}</strong>
            <p>{filtered ? "Try a different person, type, or date range."
              : demo ? "Changes you make in the sample group appear here."
              : expense ? "Changes to this expense will appear here." : "Changes to this group will appear here."}</p>
            {filtered && <button type="button" className="btn btn-sm" onClick={()=>{
              setEditingDates(false);
              update(Object.fromEntries([...filterKeys,"range"].map(key=>[key,""])));
            }}>Clear filters</button>}
          </div> : groupedDays(page.events).map(([day,events])=><section key={day} className="history-day" aria-labelledby={detailID+"-"+day}>
            <h5 id={detailID+"-"+day} className="history-date">
              {day ? <time dateTime={day}>{activityDayLabel(day, now)}</time> : "Date unavailable"}
            </h5>
            <ol className="history-day-items">{events.map(event=>{
              const person = group.members.find(member=>member.id===event.member || (event.actor && member.userID===event.actor));
              const name = event.actorName ?? person?.name ?? (event.actor ? "Group member" : "Split");
              const category = eventCategory(event);
              const fallback = category==="payment" ? "the payment"
                : category==="credit" ? "the refund" : category==="receipt" ? "the receipt" : category==="member" ? "a member" : "the expense";
              const label = event.payment
                ? `a payment of ${money(event.payment.amount, event.currency ?? group.currency)} from ${memberLabel(group, event.payment.from)} to ${memberLabel(group, event.payment.to)}`
                : event.title ?? (event.type==="group" ? group.name : fallback);
              const linkedID = liveIDs?.has(event.entity) ? event.entity : event.expense;
              const href = linkedID
                ? liveIDs?.has(linkedID) ? "/g/"+group.id+"/e/"+linkedID : activity+"&expense="+encodeURIComponent(linkedID)
                : event.type==="member" ? group.members.some(member=>member.id===event.entity)
                  ? memberPath(group,event.entity) : "/g/"+group.id+"?tab=members"
                : event.type==="receipt" ? "/g/"+group.id+"?tab=receipts" : "/g/"+group.id+"?tab=settings";
              const item = expense ? <span className="history-item-name">{label}</span> : <Link to={href}>{label}</Link>;
              const summary = sentence(event,item,group);
              const hasPayerSentence = summary.primary==="paidBy";
              const fields = Object.keys(event.changes);
              const primary = hasPayerSentence ? undefined : summary.primary ?? preferredFields.find(field=>fields.includes(field));
              const change = primary ? event.changes[primary] : undefined;
              const compactField = change && (change.before!=null || change.after!=null) ? primary : undefined;
              const detail = Boolean(event.reason) || fields.some(field => !event.payment || field !== "status");
              const expanded = detail && params.get("event")===String(event.id);
              const eventID = detailID+"-event-"+event.id;
              const restorable = !expense && lifecycle && event.id===lifecycle.id && event.action==="delete" &&
                event.actor===user && !liveIDs?.has(event.entity);
              return <li key={event.id} className="history-entry" data-kind={category}>
                <div className="history-marker" aria-hidden="true">
                  <Avatar size={28} name={name} avatarURL={person?.avatarURL} />
                  <span className="history-kind"><EventIcon kind={category} /></span>
                </div>
                <div className="history-entry-content">
                  <p className="history-sentence"><strong>{name}</strong>{event.payment?.creator && " (group creator)"} {summary.text}.</p>
                  {!expanded && (compactField || event.reason) && <div className="history-compact">
                    {compactField && <p className="history-delta"><span>{readableKey(compactField)}</span>{values(event,group,compactField)}</p>}
                    {event.reason && <p className="history-note">{event.reason}</p>}
                  </div>}
                  {detail && <button type="button" className="history-text-button history-detail-button" aria-expanded={expanded}
                    aria-controls={expanded ? eventID : undefined} onClick={()=>update({event:expanded ? "" : String(event.id)},true)}>
                    <span aria-hidden="true">›</span>{expanded ? "Hide details" : "Details"}
                  </button>}
                  {expanded && detail && <div className="history-details" id={eventID}>
                    {event.reason && <p className="history-full-note"><strong>Reason</strong> {event.reason}</p>}
                    {fields.length>0 && <dl>{fields.map(field=><div key={field}>
                      <dt>{readableKey(field)}</dt><dd>{values(event,group,field)}</dd>
                    </div>)}</dl>}
                  </div>}
                  {restorable && <div className="history-restore"><Form label="Restore expense" submit={async ()=>{
                    await save("/v1/entries/"+event.entity+"/restore",{});
                    setResult({key:endpoint,page:await request<Page>(endpoint)});
                  }} /></div>}
                </div>
                {day && <time className="history-time" dateTime={event.timestamp}>{instantText(event.timestamp, {hour:"numeric", minute:"2-digit", timeZoneName:"short"})}</time>}
              </li>;
            })}</ol>
          </section>)}
      </div>
      {page?.next && <footer className="history-footer">
        <button type="button" className="btn btn-sm" disabled={loadingMore} onClick={()=>void more()}>
          {loadingMore ? "Loading earlier changes…" : "Load earlier changes"}
        </button>
        {moreError && <p role="alert">{moreError}</p>}
      </footer>}
    </section>
  );
}
