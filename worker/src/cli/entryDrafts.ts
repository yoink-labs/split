import { groupKind } from '../tripPhases';
import { impliedRate, rateE8 as parseRate, type Exchange } from '../fx';
import { itemRefund, itemSplit, type Bill } from '../items';
import { refundRoom, refundsOf } from '../refundMath';
import { optionalDay } from '../http';
import { allocate, type Entry, InputError, readStay, reviseNightSplit, spreadLength, type StayDates, validateEntry } from '../ledger';
import { decimal } from './export';
import type { Args, Group } from './operationTypes';

// Share multipliers travel as decimals; the ledger stores integer weights where 100 is one share.
export function weight(value: number|string) {
  const w = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(w) || w < 1 || w > 100_000) throw new InputError('Use share multipliers between 0.01 and 1000.');
  return w;
}
export function shareMap(ids: string[], shares?: number[]) {
  if (!shares) return undefined;
  if (shares.length !== ids.length) throw new InputError('Supply one share per claimant.');
  const weights = Object.fromEntries(ids.map((id, i) => [id, weight(shares[i])]));
  return Object.values(weights).some(w => w !== 100) ? weights : undefined;
}
export const timestamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
export function minor(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2,'0'));
}
/** {memberID: minor units} from the CLI's [{member, amount}] list of amounts already paid. */
export function paidAmounts(paid: {member:string;amount:string}[]) {
  if (new Set(paid.map(p=>p.member)).size!==paid.length) throw new InputError('List each person once.');
  return Object.fromEntries(paid.map(p=>[p.member,minor(p.amount)]));
}
export function makeExpense(a: Args, group: Group, old?: Entry): Entry {
  const ids = group.members.map(m => m.id);
  const activeIDs = group.members.filter(m => !m.removed).map(m => m.id);
  const payer = a.payer ?? old?.paidBy;
  let bill: Bill | undefined = old?.bill;
  if (a.bill) {
    if (old?.bill) throw new InputError('Use the item commands to edit an itemized receipt.');
    bill = {
      closed: false,
      tax: a.bill.tax ? minor(a.bill.tax) : 0,
      tip: a.bill.tip ? minor(a.bill.tip) : 0,
      items: a.bill.items.map((i, index) => {
        const memberIDs = i.memberIDs ?? [];
        const shares = shareMap(memberIDs, i.shares);
        return { id: old ? `item-${old.id.slice(0, 65)}-${index + 1}` : crypto.randomUUID(), title: i.title, amount: minor(i.amount), memberIDs, ...(shares ? { shares } : {}) };
      })
    };
  }
  const amount = bill && a.bill
    ? bill.items.reduce((s, i) => s + i.amount, bill.tax + bill.tip)
    : (a.amount === undefined ? old?.amount : minor(a.amount));
  if (!amount) throw new InputError('Enter a positive expense amount.');
  const start = a.spreadStart === 'none' ? null : optionalDay(a.spreadStart, 'spread start');
  const end = a.spreadEnd === 'none' ? null : optionalDay(a.spreadEnd, 'spread end');
  const spreadStart = start ?? old?.spread?.start;
  const spreadEnd = end ?? old?.spread?.end;
  const spread = start === null || end === null ? undefined : spreadStart && spreadEnd
    ? {start: spreadStart, end: spreadEnd} : undefined;
  if ((start || end) && !spread) throw new InputError('Supply both spread dates.');
  let splits = old?.splits;
  const defaults=!old && !bill && !a.mode && !a.values && !a.participants && !a.stays ? group.defaultWeights : undefined;
  const weighted=defaults && Object.keys(defaults).length>0;
  const mode = bill ? 'exact' : ((a.mode as 'equal'|'exact'|'percent'|'shares'|'nights'|undefined) ?? (old?.splits.some(s => s.nights !== undefined) ? 'nights' : old?.splitMode) ?? (a.stays ? 'nights' : weighted ? 'shares' : 'equal'));
  if ((a.stays || a.nightPrices) && mode !== 'nights') throw new InputError('Use stay dates with a nights split.');
  if (bill && a.bill) {
    if (!payer) throw new InputError('Choose a payer.');
    if ((a.amount !== undefined && minor(a.amount) !== amount) || (old && a.amount === undefined && old.amount !== amount)) throw new InputError('The amount must match the items, tax and tip.');
    if (a.mode || a.participants || a.values) throw new InputError('Use the bill’s item claimants to split an itemized expense.');
    splits = itemSplit(bill, payer);
  } else if (!old || a.mode || a.participants || a.values || a.stays || amount !== old.amount) {
    const participants = a.participants ?? old?.splits.map(s => s.memberID) ?? (weighted ? activeIDs.filter(id=>defaults[id]>0) : activeIDs);
    if (a.values && a.values.length !== participants.length) throw new InputError('Supply one value per participant.');
    let portions: number[];
    let nights: number[] | undefined;
    let stays: (StayDates | undefined)[] = [];
    if (mode === 'equal') {
      if (a.values) throw new InputError('Equal splits use participants only.');
      portions = allocate(amount, participants.map(() => 1));
    } else {
      let values: number[];
      if (mode === 'nights') {
        const changes = new Map<string, StayDates | undefined>();
        for (const stay of a.stays ?? []) {
          if (!participants.includes(stay.member) || changes.has(stay.member))
            throw new InputError('Choose each participating group member at most once.');
          changes.set(stay.member, stay.start === undefined && stay.end === undefined
            ? undefined : readStay({start: stay.start ?? '', end: stay.end ?? ''}, spread));
        }
        stays = participants.map(id => changes.has(id) ? changes.get(id) : old?.splits.find(s => s.memberID === id)?.stay);
        nights = participants.map((id, index) => {
          const stay = stays[index];
          if (stay) return spreadLength(readStay(stay, spread));
          const input = a.values?.[index] ?? String(old?.splits.find(s => s.memberID === id)?.nights ?? '');
          if (!/^\d+$/.test(input) || Number(input) < 1 || Number(input) > 366)
            throw new InputError('Supply dates or a whole night count from 1 through 366 for each participant.');
          return Number(input);
        });
        values = nights;
      } else {
        const inputs = a.values ?? (weighted ? participants.map(id=>String(defaults[id])) : undefined);
        if (!inputs) throw new InputError('Supply one allocation value per participant.');
        values = inputs.map(minor);
      }
      if (mode === 'percent' && values.reduce((n,v) => n+v,0) !== 10000) throw new InputError('Percentages must sum to 100.');
      portions = mode === 'exact' ? values : allocate(amount, values);
    }
    splits = participants.map((memberID,i) => ({ memberID, amount: portions[i], ...(nights ? { nights: nights[i] } : {}), ...(stays[i] ? {stay: stays[i]} : {}) }));
  }
  const date = optionalDay(a.date, 'expense date');
  const createdAt = date && date !== old?.createdAt.slice(0,10) ? date + 'T12:00:00Z' : old?.createdAt ?? timestamp();
  const currency = a.currency ?? old?.currency ?? group.currency;
  const previous = currency === old?.currency ? old.exchange : undefined;
  const clearing = a.chargedAmount === 'none';
  if (clearing && !old) throw new InputError('Use "none" only when editing an expense.');
  const charged = clearing ? undefined : a.chargedAmount === undefined ? previous?.statementAmount : minor(a.chargedAmount);
  const target = previous?.target ?? group.currency;
  if (charged !== undefined && currency === target) throw new InputError('A charged amount override requires a foreign expense.');
  const tripRate = currency !== group.currency && target === group.currency ? group.tripRates?.[currency] : undefined;
  const useTripRate = (!previous && (!old || charged !== undefined || currency !== old.currency))
    || (clearing && previous?.source === 'Statement');
  const rate = a.rate ? parseRate(a.rate) : useTripRate ? tripRate : undefined;
  if (a.rate && !rate) throw new InputError('Enter a positive exchange rate.');
  const day = createdAt.slice(0,10);
  let exchange: Exchange | undefined = rate ? {target,rateE8:rate,source:a.rate ? 'Manual' : 'Trip',date:day} : previous && {...previous};
  if (!exchange && charged !== undefined) {
    const implied = impliedRate(amount, charged);
    if (!implied) throw new InputError('Check the amount charged on your statement.');
    exchange = {target,rateE8:implied,date:day,source:'Statement'};
  }
  if (old?.exchange && currency !== old.currency && currency !== group.currency && !exchange)
    throw new InputError('Supply a new rate when changing a converted currency.');
  if (exchange) {
    if (clearing && exchange.source === 'Statement') exchange.source = 'Manual';
    exchange.statementAmount = charged;
  }
  let payers=old?.payers?.length ? (amount===old.amount ? old.payers
    : allocate(amount,old.payers.map(p=>p.amount)).map((value,i)=>({memberID:old.payers![i].memberID,amount:value}))) : undefined;
  if (a.payers) {
    payers = a.payers.map(p => ({ memberID: p.member, amount: minor(p.amount) }));
    if (payers.reduce((n, p) => n + p.amount, 0) !== amount) throw new InputError('The payer amounts must match the total exactly.');
    if (payers.length === 1) payers = undefined;
  }
  if (a.phase && groupKind(group)!=='trip') throw new InputError('Trip phases are available only in trip groups.');
  if (a.nightPrices && new Set(a.nightPrices.map(n=>n.day)).size!==a.nightPrices.length)
    throw new InputError('Supply each booked night only once.');
  const priced = mode==='nights' && splits ? reviseNightSplit(old,{amount,spread,splits},
    a.nightPrices && Object.fromEntries(a.nightPrices.map(n=>[n.day,minor(n.amount)]))) : {splits};
  return validateEntry({ id: old?.id ?? crypto.randomUUID(), groupID: group.id, title: a.title ?? old?.title,
    amount, currency, paidBy: a.payers && !a.payer ? a.payers[0].member : payer,
    exchange, bill, spread, category:a.category??old?.category, ...priced, kind: 'expense', splitMode: mode, createdAt,
    payers, notes: a.notes ?? old?.notes, handled: old?.handled, phase: a.phase === 'auto' ? null : a.phase ?? old?.phase,
    ...pendingFields(a, old) }, ids,old?.bill,{reconcileBill:true});
}
function pendingFields(a: Args, old?: Entry) {
  const pending = a.pending ?? old?.pending;
  return pending ? { pending: true, pendingNote: a.pendingNote ?? old?.pendingNote } : {};
}
export function makeRefund(a: Args, group: Group, entries: Entry[], original?: Entry, id = crypto.randomUUID(), refundItems?: string[]): Entry {
  if (a.items) {
    if (!original) throw new InputError('Choose the itemized expense whose items were refunded.');
    if (a.amount || a.participants || a.values) throw new InputError('An item refund credits each person for their items. Omit amount, participants and values.');
    const exact = itemRefund(original, a.items);
    const receiver = a.receiver ?? original.paidBy;
    const names = a.items.map(id => original.bill!.items.find(i => i.id === id)!.title).join(', ');
    return makeRefund({ ...a, items: undefined, amount: decimal(exact.amount), participants: exact.splits.map(s => s.memberID),
      values: exact.splits.map(s => decimal(s.amount)), title: a.title ?? ('Refund: ' + names).slice(0, 120), receiver }, group, entries, original, id, a.items);
  }
  if (!a.amount) throw new InputError('Enter a positive refund amount, or choose items to refund.');
  const amount = minor(a.amount!);
  if (!amount) throw new InputError('Enter a positive refund amount.');
  const receiver = a.receiver ?? original?.paidBy;
  if (!receiver) throw new InputError('Choose who received the money or is giving the credit.');
  const room = original ? refundRoom(original, refundsOf(entries, original.id)).members : undefined;
  const left = room ? new Map(Object.entries(room)) : undefined;
  const participants = a.participants ?? (left ? [...left].filter(([, n]) => n > 0).map(([m]) => m)
    : group.members.filter(m => !m.removed && m.id !== receiver).map(m => m.id));
  if (!participants.length) throw new InputError(original ? 'This expense has been fully refunded.' : 'Choose who gets the credit.');
  if (a.values && a.values.length !== participants.length) throw new InputError('Supply one value per participant.');
  const weights = participants.map(m => left ? Math.max(left.get(m) ?? 0, 0) : 1);
  const portions = a.values ? a.values.map(minor) : allocate(amount, weights.some(w => w > 0) ? weights : participants.map(() => 1));
  const date = optionalDay(a.date, 'refund date');
  const createdAt = date ? date + 'T12:00:00Z' : timestamp();
  const x = original?.exchange;
  const exchange = x ? { target: x.target, rateE8: x.rateE8, date: x.date <= createdAt.slice(0,10) ? x.date : createdAt.slice(0,10),
    source: x.source === 'Statement' ? 'Manual' as const : x.source } : undefined;
  return validateEntry({ id, groupID: group.id, kind: 'refund', title: a.title ?? (original ? 'Refund: ' + original.title : 'Credit').slice(0, 120),
    amount, currency: original?.currency ?? group.currency, paidBy: receiver, splitMode: a.values ? 'exact' : 'shares',
    splits: participants.map((memberID, i) => ({ memberID, amount: portions[i] })), createdAt,
    ...(original ? { refundOf: original.id } : {}), ...(refundItems ? { refundItems } : {}), ...(exchange ? { exchange } : {}), ...(original?.category ? { category: original.category } : {}),
    ...(a.notes ? { notes: a.notes } : {}), ...pendingFields(a) }, group.members.map(m => m.id));
}
