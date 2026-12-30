import { tripPhases, type TripPhase } from './tripPhases';
import { Exchange, readExchange, settlementEntry } from './exchange';
import { Bill, itemSplit, readBill, reconcileBill } from './items';
import { currencies } from '../../cli/lib/currencies.mjs';
export { currencies };
export type SplitMode = 'equal' | 'exact' | 'percent' | 'shares' | 'adjustment' | 'nights';
export interface StayDates { start: string; end: string }
export interface Portion { memberID: string; amount: number; nights?: number; stay?: StayDates }
export interface Payer { memberID: string; amount: number }
/** kind 'refund': paidBy received the money back (from a vendor, or holds it for a credit) and splits are the credits
 * owed to each person. Its balance effect is the mirror image of an expense. refundOf links the original expense. */
export type EntryKind = 'expense' | 'settlement' | 'refund';
export type GroupCategory = { path: string; archived: boolean };
export interface HandledAmount { debtor: string; creditor: string; currency: string; amount: number }
export interface Entry { handledAmounts?: HandledAmount[]; handledBaseline?: HandledAmount[]; nightPrices?: Record<string,number>; phase?:TripPhase; spread?: StayDates; combinedCount?:number; handled?: boolean; pending?: boolean; pendingNote?: string; refundOf?: string; refundItems?: string[]; exchange?:Exchange; bill?:Bill; category?:string; receiptIDs?:string[]; payers?:Payer[]; notes?:string; recurrence?: string | null; id: string; groupID: string; title: string; amount: number; currency: string; paidBy: string; splits: Portion[]; kind: EntryKind; splitMode: SplitMode; createdAt: string }
export class InputError extends Error {}
/** Integer minor units as a two-decimal string, without floating point. */
export function decimalAmount(minor: number) {
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return (minor < 0 ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

export function allocate(total: number, weights: number[], maximumTotal = 100_000_000_000, maximumWeights = 50): number[] {
  if (!Number.isSafeInteger(total) || total <= 0 || total > maximumTotal || !weights.length || weights.length > maximumWeights || weights.some(w => !Number.isSafeInteger(w) || w < 0 || w > 100_000_000_000) || weights.every(w => w === 0)) throw new InputError('Enter valid amounts and at least one participant.');
  const sum = weights.reduce((a,b) => a + BigInt(b), 0n);
  const amounts = weights.map(w => Number(BigInt(total) * BigInt(w) / sum));
  const order = weights.map((w,i) => ({i,r:BigInt(total)*BigInt(w)%sum})).sort((a,b) => a.r === b.r ? a.i-b.i : a.r>b.r ? -1:1);
  for (let i=0, left=total-amounts.reduce((a,b)=>a+b,0); i<left;i++) amounts[order[i].i]++;
  return amounts;
}
function readPayers(value: unknown, memberIDs: string[], total: number, paidBy: string, kind: Entry['kind']): Payer[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) throw new InputError('Choose one to fifty payers.');
  const seen = new Set<string>();
  let sum = 0;
  const payers = value.map(p => {
    if (!p || typeof p !== 'object' || typeof p.memberID !== 'string' || !memberIDs.includes(p.memberID) ||
        seen.has(p.memberID) || !Number.isSafeInteger(p.amount) || p.amount <= 0)
      throw new InputError('Check who paid and how much.');
    seen.add(p.memberID);
    sum += p.amount;
    return {memberID:p.memberID, amount:p.amount};
  });
  if (sum !== total) throw new InputError('The payer amounts must match the total exactly.');
  if (!seen.has(paidBy)) throw new InputError('Choose the payer who recorded this expense.');
  if (kind === 'settlement' && (payers.length !== 1 || payers[0].memberID !== paidBy)) throw new InputError('Choose two different people.');
  return payers;
}
export function validateEntry(value: unknown, memberIDs: string[], previous?:Bill, options?:{reconcileBill:boolean}): Entry {
  if (!value || typeof value !== 'object') throw new InputError('Invalid entry.');
  const e = value as Entry;
  if (!validID(e.id) || !validID(e.groupID) || typeof e.title !== 'string' || !e.title.trim() || e.title.length > 120 || !Number.isSafeInteger(e.amount) || e.amount <= 0 || e.amount > 100_000_000_000 || !currencies.includes(e.currency as typeof currencies[number]) || !memberIDs.includes(e.paidBy) || !['expense','settlement','refund'].includes(e.kind) || !['equal','exact','percent','shares','adjustment','nights'].includes(e.splitMode) || typeof e.createdAt !== 'string' || !Number.isFinite(Date.parse(e.createdAt))) throw new InputError('Check the entry amount, currency, and payer.');
  if (!Array.isArray(e.splits) || !e.splits.length || e.splits.length > memberIDs.length || new Set(e.splits.map(s=>s?.memberID)).size !== e.splits.length || e.splits.some(s=>!s || !memberIDs.includes(s.memberID) || !Number.isSafeInteger(s.amount) || s.amount < 0) || e.splits.reduce((n,s)=>n+s.amount,0) !== e.amount) throw new InputError('The split must match the total exactly.');
  if (e.kind === 'settlement' && (e.splits.length !== 1 || e.splits[0].memberID === e.paidBy)) throw new InputError('Choose two different people.');
  const extras:Partial<Entry>={};
  if(e.phase!=null) {
    if(e.kind!=='expense' || !tripPhases.includes(e.phase)) throw new InputError('Choose a valid trip phase.');
    extras.phase=e.phase;
  }
  if (e.spread != null) {
    const count = spreadLength(e.spread);
    if (e.kind !== 'expense' || count < 1 || count > 366)
      throw new InputError('Choose a start date and a later end date, up to 366 days apart.');
    extras.spread = { start: e.spread.start, end: e.spread.end };
  }
  const usesNights = e.splitMode === 'nights' || (e.splitMode === 'shares' && e.splits.some(s => s.nights !== undefined || s.stay !== undefined));
  const stays = e.splits.map(s => s.stay === undefined ? undefined : readStay(s.stay, extras.spread));
  const nights = e.splits.map((s, i) => stays[i] ? spreadLength(stays[i]!) : s.nights);
  if (usesNights) {
    const limit = extras.spread ? spreadLength(extras.spread) : 366;
    if (e.kind !== 'expense' || nights.some(n => !Number.isSafeInteger(n) || n! < 1 || n! > limit))
      throw new InputError('Enter a whole number of nights per person within the stay.');
    const amounts = e.nightPrices === undefined ? allocate(e.amount, nights as number[]) : (() => {
      const roster = bookedNightRoster(extras.spread, e.splits.map((s,i)=>({...s,stay:stays[i],nights:nights[i]})));
      if (!roster) throw new InputError('Enter dates covering each booked night.');
      const prices = readNightPrices(e.nightPrices, roster, e.amount);
      extras.nightPrices = prices;
      return pricedNightShares(roster,prices,e.splits.length);
    })();
    if (e.splits.some((s, i) => s.amount !== amounts[i]))
      throw new InputError('Refresh the split by nights.');
  } else if (e.nightPrices !== undefined || nights.some(n => n !== undefined)) {
    throw new InputError('Night counts require a nights split.');
  }
  if(e.handled!==undefined) {
    if(typeof e.handled!=='boolean' || e.kind!=='expense') throw new InputError('Only expenses can be marked as already handled.');
    if(e.handled) extras.handled=true;
  }
  if(e.pending!==undefined) {
    if(typeof e.pending!=='boolean' || e.kind==='settlement') throw new InputError('Only expenses and refunds can be pending.');
    if(e.pending && extras.handled) throw new InputError('An expense that was already handled cannot be pending.');
    if(e.pending) extras.pending=true;
  }
  if(e.pendingNote!=null) {
    const note=typeof e.pendingNote==='string' ? e.pendingNote.trim() : '';
    if(typeof e.pendingNote!=='string' || note.length>500) throw new InputError('Write a pending note of up to 500 characters.');
    if(note && !extras.pending) throw new InputError('Only a pending entry can have a pending note.');
    if(note) extras.pendingNote=note;
  }
  if(e.kind==='refund') {
    if(e.payers!=null || e.bill!=null) throw new InputError('A refund goes back to one person and has no receipt items.');
    if(e.refundOf!=null && !validID(e.refundOf)) throw new InputError('Choose the expense this refund belongs to.');
    if(e.refundOf===e.id) throw new InputError('A refund cannot refund itself.');
    if(e.splits.every(s=>s.memberID===e.paidBy || s.amount===0)) throw new InputError('Credit the refund to someone other than the person who received it.');
    if(e.refundOf!=null) extras.refundOf=e.refundOf;
    if(e.refundItems!=null) {
      if(e.refundOf==null || !Array.isArray(e.refundItems) || !e.refundItems.length || e.refundItems.length>50 ||
         new Set(e.refundItems).size!==e.refundItems.length || e.refundItems.some(id=>!validID(id))) throw new InputError('Choose items from the original receipt to refund.');
      extras.refundItems=[...e.refundItems];
    }
  } else if(e.refundOf!=null || e.refundItems!=null) throw new InputError('Only refunds can refer to an original expense.');
  if(e.payers!=null) extras.payers=readPayers(e.payers,memberIDs,e.amount,e.paidBy,e.kind);
  if(e.notes!=null) {
    if(typeof e.notes!=='string') throw new InputError('Write a note of up to 2,000 characters.');
    const notes=e.notes.trim();
    if(!notes || notes.length>2000) throw new InputError('Write a note of up to 2,000 characters.');
    extras.notes=notes;
  }
  if(e.exchange!=null) extras.exchange=readExchange(e);
  if(e.category!=null) {
    if(e.kind==='settlement' || typeof e.category!=='string' || !e.category.trim() || e.category.length>120) throw new InputError('Choose a valid category.');
    extras.category=e.category.trim();
  }
  if(e.bill!=null) {
    if(e.kind!=='expense' || e.splitMode!=='exact') throw new InputError('Receipt items require an exact expense split.');
    // On writes that reconcile status, accept a stale client flag so edits can reopen the bill.
    extras.bill=readBill(e.bill,memberIDs,e.amount,previous,options?.reconcileBill);
    const portions=itemSplit(extras.bill,e.paidBy);
    if(portions.length!==e.splits.length || portions.some(p=>!e.splits.some(s=>p.memberID===s.memberID && p.amount===s.amount))) throw new InputError('Refresh the item split.');
  }
  // Encode nights as weighted shares with optional counts so older clients can still decode the ledger.
  // Whitelist the wire representation so callers cannot persist extra fields.
  const entry:Entry={id:e.id,groupID:e.groupID,title:e.title.trim(),amount:e.amount,currency:e.currency,paidBy:e.paidBy,splits:e.splits.map((s,i)=>({memberID:s.memberID,amount:s.amount,...(nights[i] === undefined ? {} : {nights:nights[i]}),...(stays[i] ? {stay:stays[i]} : {})})),kind:e.kind,splitMode:usesNights ? 'shares' : e.splitMode,createdAt:e.createdAt,...extras};
  if (options?.reconcileBill) {
    if (entry.bill && previous?.closed===false && entry.bill.tax===previous.tax && entry.bill.tip===previous.tip &&
        JSON.stringify(entry.bill.items)===JSON.stringify(previous.items)) entry.bill.closed=false;
    else reconcileBill(entry);
  }
  return entry;
}
export function validID(id: unknown): id is string { return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(id); }
/** Payers in canonical form. Older entries with a single payer keep their stored shape. */
export function entryPayers(e: Entry): Payer[] { return e.payers?.length ? e.payers : [{memberID:e.paidBy, amount:e.amount}]; }
/** +1 for expenses and payments, -1 for refunds and credits, which give money back. */
export function entrySign(e: Pick<Entry,'kind'>): 1 | -1 { return e.kind==='refund' ? -1 : 1; }
/**
 * Net balance per member. Pending entries count by default: their money has already moved, and
 * resolving one (confirm, adjust or refund) only changes the balance from there. Pass
 * includePending:false for the confirmed-only view.
 */
export function balances(entries: Entry[], currency: string, { includeHandled = false, includePending = true } = {}): Record<string,number> {
  const result: Record<string,number> = {};
  for (const entry of entries) {
    if (!includePending && entry.pending) continue;
    const e = settlementEntry(entry);
    if (e.currency !== currency || (!includeHandled && e.handled && !e.handledBaseline)) continue;
    const sign=entrySign(e);
    for (const p of entryPayers(e)) result[p.memberID]=(result[p.memberID]??0)+sign*p.amount;
    for (const s of e.splits) result[s.memberID]=(result[s.memberID]??0)-sign*s.amount;
    if (!includeHandled) for (const line of handledLines(e)) {
      if (line.currency !== currency) continue;
      result[line.debtor]=(result[line.debtor]??0)+line.amount;
      result[line.creditor]=(result[line.creditor]??0)-line.amount;
    }
  }
  return result;
}
/** Transfers already made outside Split that count against an entry: reported amounts, and the baseline while handled. */
export function handledLines(e: Pick<Entry,'handled'|'handledAmounts'|'handledBaseline'>): HandledAmount[] {
  return [...(e.handledAmounts ?? []), ...(e.handled ? e.handledBaseline ?? [] : [])];
}
/** Per-member change between two balance maps, without the members whose balance stays the same. */
export function balanceDelta(start: Record<string,number>, end: Record<string,number>): Record<string,number> {
  return Object.fromEntries([...new Set([...Object.keys(start),...Object.keys(end)])].flatMap(id=>{
    const change=(end[id] ?? 0)-(start[id] ?? 0);
    return change ? [[id,change]] : [];
  }));
}
export function entryBalanceDelta(before: Entry[], after: Entry[], currency: string) {
  return balanceDelta(balances(before,currency),balances(after,currency));
}
/** The signed contribution of one entry to a member’s outstanding balance. */
export function balanceLine(entry: Entry, memberID: string) {
  const currency = entry.exchange?.target ?? entry.currency;
  return { currency, amount: balances([entry], currency)[memberID] ?? 0 };
}
import { transferPlan } from './settle';
export { transferPlan as simplify };

export function expenseObligations(entry: Entry, includeHandled = false): HandledAmount[] {
  const currency = entry.exchange?.target ?? entry.currency;
  return transferPlan(balances([entry],currency,{includeHandled})).map(({from,to,amount}) =>
    ({debtor:from,creditor:to,amount,currency}));
}

/**
 * Turn "what each person already paid toward this expense" into baseline transfer lines.
 * Amounts are minor units of the settlement currency. With one payer, everyone else's amount is
 * what they sent the payer, who covers the rest. Listing a payer, or having several, means the
 * amounts must add up to the total so each payer's part is known.
 */
export function baselineFromPaid(entry: Entry, paid: Record<string,number>, memberIDs: string[]): HandledAmount[] {
  const values = Object.entries(paid);
  if (!values.length || values.some(([id,amount]) => !memberIDs.includes(id) || !Number.isSafeInteger(amount) || amount<0 || amount>100_000_000_000))
    throw new InputError('Enter what each person already paid as amounts for group members.');
  const settled = settlementEntry(entry), payers = entryPayers(settled);
  const balance: Record<string,number> = {};
  const move = (id: string, amount: number) => { balance[id]=(balance[id] ?? 0)+amount; };
  const sum = values.reduce((total,[,amount]) => total+amount,0);
  if (payers.length>1 || values.some(([id]) => id===payers[0].memberID)) {
    if (sum!==settled.amount) throw new InputError('The amounts already paid must add up to the total exactly when they include a payer or several people paid.');
  } else if (sum>settled.amount) throw new InputError('The amounts already paid cannot be more than the total.');
  else values.push([payers[0].memberID,settled.amount-sum]);
  for (const p of payers) move(p.memberID,p.amount);
  for (const [id,amount] of values) move(id,-amount);
  return transferPlan(balance).map(({from,to,amount}) => ({debtor:from,creditor:to,amount,currency:settled.currency}));
}


/** The baseline to store for these amounts. Paying exactly the current shares stores none: that is what handled already means. */
export function recordedBaseline(entry: Entry, paid: Record<string,number>, memberIDs: string[]): HandledAmount[] | undefined {
  const baseline = baselineFromPaid(entry,paid,memberIDs);
  return JSON.stringify(baseline)===JSON.stringify(expenseObligations(entry,true)) ? undefined : baseline;
}

/**
 * validateEntry drops the baseline, so a write that revalidates a stored entry puts it back. An
 * unsettled expense keeps its baseline unused, and settling it again applies it. A baseline that
 * no longer fits the expense (another settlement currency, a member who is gone) is dropped.
 */
export function carryBaseline<T extends Entry>(stored: Pick<Entry,'handledBaseline'>, next: T, memberIDs: string[]): T {
  const currency = next.exchange?.target ?? next.currency;
  return stored.handledBaseline?.every(line => line.currency===currency && memberIDs.includes(line.debtor) && memberIDs.includes(line.creditor))
    ? {...next,handledBaseline:stored.handledBaseline} : next;
}

/**
 * Per person on a handled expense with a baseline: what they already paid, their current share,
 * and the difference they still owe (positive) or get back (negative). The difference is exactly
 * the expense's effect on their balance.
 */
export function handledProgress(entry: Entry) {
  if (!entry.handled || !entry.handledBaseline) return undefined;
  const settled = settlementEntry(entry), net = balances([entry],settled.currency);
  const ids = [...new Set([...settled.splits.map(s => s.memberID),...entryPayers(settled).map(p => p.memberID),
    ...entry.handledBaseline.flatMap(line => [line.debtor,line.creditor])])];
  return ids.map(memberID => {
    const share = settled.splits.find(s => s.memberID===memberID)?.amount ?? 0, owed = -(net[memberID] ?? 0);
    return {memberID,alreadyPaid:share-owed,share,difference:owed};
  });
}



const millisecondsPerDay = 86_400_000;
function dayNumber(day: string): number {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day ? +date / millisecondsPerDay : NaN;
}
export function spreadLength(spread: NonNullable<Entry['spread']>): number {
  return dayNumber(spread.end) - dayNumber(spread.start) || 0;
}

export function readStay(stay: StayDates, spread?: StayDates): StayDates {
  if (!stay || spreadLength(stay) < 1)
    throw new InputError('Check-out must be after check-in.');
  if (!spread || stay.start < spread.start || stay.end > spread.end)
    throw new InputError('Each person’s stay dates must be inside the expense’s spread.');
  return { start: stay.start, end: stay.end };
}

function bookedNightRoster(spread: StayDates | undefined, splits: Portion[]) {
  if (!spread || !splits.length) return undefined;
  const count=spreadLength(spread);
  if (count < 1 || count > 366) return undefined;
  const stays=splits.map(s=>s.stay ?? (s.nights===count ? spread : undefined));
  if (stays.some(s=>!s)) return undefined;
  const days=Array.from({length:count},(_,i)=>new Date((dayNumber(spread.start)+i)*millisecondsPerDay).toISOString().slice(0,10));
  const roster=days.map(day=>({day, occupants:stays.flatMap((stay,i)=>stay!.start<=day && day<stay!.end ? [i] : [])}));
  return roster.every(n=>n.occupants.length) ? roster : undefined;
}
type NightRoster = NonNullable<ReturnType<typeof bookedNightRoster>>;

function readNightPrices(value: unknown, roster: NightRoster, total: number) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).length!==roster.length)
    throw new InputError('Enter a price for each booked night.');
  const raw=value as Record<string,number>;
  const prices=Object.fromEntries(roster.map(({day})=>[day,raw[day]]));
  if (Object.values(prices).some(p=>!Number.isSafeInteger(p) || p<0 || p>total) ||
    Object.values(prices).reduce((sum,p)=>sum+p,0)!==total)
    throw new InputError('Night prices must match the total exactly.');
  return prices;
}

function pricedNightShares(roster: NightRoster, prices: Record<string,number>, people: number) {
  const result=Array<number>(people).fill(0);
  for (const {day,occupants} of roster) {
    const price=prices[day], remainder=price%occupants.length;
    const base=(price-remainder)/occupants.length;
    occupants.forEach((seat,i)=>{ result[seat]+=base+Number(i<remainder); });
  }
  return result;
}

/** Preserve priced nights across occupancy edits, and retain counts-only allocation when dates are unknown. */
export function reviseNightSplit<T extends Pick<Entry,'amount'|'splits'|'spread'|'nightPrices'>>(
  before: Pick<Entry,'amount'|'splits'|'spread'|'nightPrices'> | undefined, after: T,
  explicitPrices?: Record<string,number>,
): T {
  const sameStay = before && before.amount===after.amount &&
    before.spread?.start===after.spread?.start && before.spread?.end===after.spread?.end &&
    JSON.stringify(before.splits.map(s=>[s.memberID,s.nights,s.stay?.start,s.stay?.end]))===
      JSON.stringify(after.splits.map(s=>[s.memberID,s.nights,s.stay?.start,s.stay?.end]));
  if (sameStay && !explicitPrices) return {...after,splits:before.splits,nightPrices:before.nightPrices};
  const previous=before && bookedNightRoster(before.spread,before.splits);
  const next=bookedNightRoster(after.spread,after.splits);
  if (!next || (!previous && !explicitPrices)) {
    if (explicitPrices || (before?.nightPrices && after.splits.some(s=>s.nights!==undefined)))
      throw new InputError('Save dates that cover each priced night.');
    return after;
  }
  let prices=explicitPrices;
  if (!prices && before && previous) {
    const cents=allocate(before.amount,previous.map(()=>1),100_000_000_000,366);
    const old=before.nightPrices ?? Object.fromEntries(previous.map(({day},i)=>[day,cents[i]]));
    prices=Object.fromEntries(next.map(({day})=>[day,old[day] ?? 0]));
    const added=next.filter(({day})=>!(day in old));
    const difference=after.amount-Object.values(prices).reduce((sum,p)=>sum+p,0);
    if (difference>0 && added.length===1 && after.amount>before.amount && difference===after.amount-before.amount)
      prices[added[0].day]=difference;
    // Carried prices follow a changed total in proportion; only prices the caller typed must match exactly.
    // A night that is new here starts from the average carried price so it is not left free.
    else if (difference!==0) {
      const kept=next.filter(({day})=>day in old).map(({day})=>old[day]);
      const average=kept.length ? Math.round(kept.reduce((sum,p)=>sum+p,0)/kept.length) : 0;
      const carried=next.map(({day})=>day in old ? old[day] : average), scaled=allocate(after.amount,carried.some(p=>p>0) ? carried : carried.map(()=>1),100_000_000_000,366);
      prices=Object.fromEntries(next.map(({day},i)=>[day,scaled[i]]));
    }
  }
  const canonical=readNightPrices(prices,next,after.amount);
  const shares=pricedNightShares(next,canonical,after.splits.length);
  return {...after,nightPrices:canonical,splits:after.splits.map((s,i)=>({...s,amount:shares[i]}))};
}

/** A preview shows the signed balance change independently of unallocated group payments. */
export function expenseBalanceChanges(before: Entry, after: Entry) {
  const currency=after.exchange?.target ?? after.currency;
  const start=balances([before],currency);
  const baseline=before.handled && after.handled && !before.handledBaseline
    ? balances([before],currency,{includeHandled:true}) : {};
  const end=balances([{...after,handledAmounts:before.handledAmounts,handledBaseline:after.handled ? before.handledBaseline : undefined}],
    currency,{includeHandled:Boolean(before.handled && after.handled && !before.handledBaseline)});
  if (before.handled && after.handled && !before.handledBaseline)
    for (const [id,amount] of Object.entries(baseline)) end[id]=(end[id] ?? 0)-amount;
  return balanceDelta(start,end);
}

/** Display rate in minor units rounded to the nearest cent. Portions keep their exact allocation. */
export function nightRate(entry: Entry): number {
  const nights = entry.splits.reduce((sum, s) => sum + (s.nights ?? 0), 0);
  return nights ? Number((BigInt(entry.amount) + BigInt(nights) / 2n) / BigInt(nights)) : 0;
}

export interface DailyCost {
  day: string;
  currency: string;
  amount: number;
  items: { id: string; title: string; amount: number }[];
}

/** Keep the original currencies and attribute refunds to the day they were received. */
export function dailyCosts(entries: Entry[], memberID: string): DailyCost[] {
  const days = new Map<string, DailyCost>();
  for (const entry of entries) {
    if (entry.kind === 'settlement') continue;
    const portion = entry.splits.find(s => s.memberID === memberID);
    if (!portion) continue;
    const range = entry.spread && spreadLength(entry.spread);
    const count = range ? Math.min(portion.nights ?? range, range) : 1;
    const roster = entry.nightPrices && bookedNightRoster(entry.spread,entry.splits);
    let allocations: {day:string;amount:number}[];
    if (roster && entry.nightPrices) {
      const seat = entry.splits.indexOf(portion), priced=entry.nightPrices;
      const nights = roster.filter(n=>n.occupants.includes(seat));
      const weights=nights.map(({day,occupants})=>{
        const remainder=priced[day]%occupants.length;
        return (priced[day]-remainder)/occupants.length+Number(occupants.indexOf(seat)<remainder);
      });
      const amounts=portion.amount ? allocate(portion.amount,weights,100_000_000_000,366) : weights.map(()=>0);
      allocations=nights.map(({day},i)=>({day,amount:amounts[i]}));
    } else {
      const remainder = portion.amount % count;
      const unit = (portion.amount - remainder) / count;
      allocations=Array.from({length:count},(_,index)=>({
        day: range ? new Date((dayNumber(portion.stay?.start ?? entry.spread!.start) + index) * millisecondsPerDay).toISOString().slice(0, 10)
          : entry.createdAt.slice(0,10),
        amount: unit + Number(index<remainder),
      }));
    }
    for (const {day,amount:share} of allocations) {
      const amount = entrySign(entry) * share;
      const key = day + ':' + entry.currency;
      let daily = days.get(key);
      if (!daily) {
        daily = {day, currency: entry.currency, amount: 0, items: []};
        days.set(key, daily);
      }
      daily.amount += amount;
      daily.items.push({id: entry.id, title: entry.title, amount});
    }
  }
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day) || a.currency.localeCompare(b.currency));
}
