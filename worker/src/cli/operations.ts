import type { Args, Group, Member } from './operationTypes';
import { makeExpense, makeRefund, minor, paidAmounts, weight, shareMap, timestamp } from './entryDrafts';
import { entryBalanceDelta, previewGroupWrite, type ImpactInput } from './reviewedWrites';
import { processReceipt, reverseHandledAmount } from './expenseCorrections';
import { expenseTripPhase, groupKind, tripPhases } from '../tripPhases';
import type { openDisputes } from '../disputes';
import { historyDatabase, reviewedRequests } from '../history';
import {settlementEntry} from '../exchange';
import {convert, FxCache} from '../fx';
import { breakdown, consumptionReport, entryItems, grossItems } from '../items';
import { exportSettlements } from '../financeExport';
import { exportGroup } from './export';
import { deleteGroup } from '../social';
import { importGroupID, parseSplitwise, type SplitwiseGroup } from '../splitwiseCsv';
import { tools, reviewedWrites } from '../../../cli/lib/catalog.mjs';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation/types';
import { fingerprint, HTTPError } from '../http';
import { allocate, balanceLine, balances, dailyCosts, Entry, entryPayers, expenseBalanceChanges, handledProgress, InputError, nightRate, simplify, validateEntry } from '../ledger';


type SnapshotEntry = Entry & { editable: boolean; recurrence: string | null; commentCount: number; likeCount: number; likedByMe: boolean };
export type LedgerHandler = (r: Request, env: Env, user: string) => Promise<Response>;
const provider = new CfWorkerJsonSchemaValidator();
const validators = new Map(tools.map(tool => [tool.name, provider.getValidator<Args>(tool.inputSchema as JsonSchemaType)]));
const multipliers = (shares?: Record<string,number>) => shares ? Object.fromEntries(Object.entries(shares).map(([id, w]) => [id, w / 100])) : undefined;
const clearable = (v?: string) => v === undefined ? undefined : v === 'none' ? null : v;
const nameKey = (s: string) => s.trim().toLowerCase();
async function dailyEntriesInCurrency(entries: Entry[], currency: string): Promise<Entry[]> {
  const today = timestamp().slice(0, 10);
  const cache = new FxCache({ get: () => null, set: () => {} }, Date.now,
    url => fetch(url, {signal: AbortSignal.timeout(5000)}));
  const sources = entries.map(entry => entry.exchange?.statementAmount === undefined ? entry : settlementEntry(entry));
  const pairs = new Map<string, {base: string; date: string}>();
  const key = (entry: Entry) => entry.currency + ':' + entry.createdAt.slice(0, 10);
  for (const entry of sources) {
    if (entry.currency !== currency && entry.exchange?.target !== currency)
      pairs.set(key(entry), {base: entry.currency, date: entry.createdAt.slice(0, 10)});
  }
  if (pairs.size > 50) throw new InputError('Too many exchange rates for this report. Choose a member or use original currencies.');
  const rates = new Map<string, number>();
  const quotes = [...pairs];
  for (let i = 0; i < quotes.length; i += 8) {
    await Promise.all(quotes.slice(i, i + 8).map(async ([id, {base, date}]) => {
      try {
        rates.set(id, (await cache.forDate(base, currency, date, today)).rateE8);
      } catch {
        throw new InputError('An exchange rate is unavailable. Try again or use original currencies.');
      }
    }));
  }
  return sources.map(entry => {
    if (entry.currency === currency) return entry;
    if (entry.exchange?.target === currency) return settlementEntry(entry);
    const amount = convert(entry.amount, rates.get(key(entry))!);
    const shares = amount === 0 ? entry.splits.map(() => 0)
      : allocate(amount, entry.splits.map(s => s.amount), Number.MAX_SAFE_INTEGER);
    return {...entry, amount, currency, splits: entry.splits.map((s, i) => ({...s, amount: shares[i]}))};
  });
}
function base64(bytes:Uint8Array) {
  let raw='';
  for(const byte of bytes) raw+=String.fromCharCode(byte);
  return btoa(raw);
}
/** Full entry ID for a typed ID or a unique prefix of an expense or refund. Unknown IDs pass through. */
function entryID(entries: Entry[], typed: string) {
  if (entries.some(e => e.id === typed)) return typed;
  const matches = entries.filter(e => e.kind !== 'settlement' && e.id.startsWith(typed));
  if (matches.length > 1) throw new InputError('This expense ID prefix matches multiple expenses. Use a longer prefix or the full ID.');
  return matches[0]?.id ?? typed;
}
export async function operate(name: string, input: unknown, env: Env, user: string, handle: LedgerHandler) {
  const validate = validators.get(name);
  if (!validate) throw new HTTPError(404, 'Unknown Split command.');
  const checked = validate(input);
  if (!checked.valid) throw new InputError(checked.errorMessage);
  if (name==='payments_record') name='settle_up';
  const a = checked.data;
  const reviewing = reviewedWrites.has(name)
    && (!['expenses_handled-amounts','expenses_handled-response'].includes(name) || a.action)
    && (name!=='expenses_handled-baseline' || a.paid || a.clear);
  let check: {group:string; version:number} | undefined;
  let revision: string | undefined;
  const {yes, revision: supplied, preview: _preview, ...intent} = a;
  async function review(groupID: string, invited=false) {
    const version = await env.DB.prepare(`SELECT COALESCE(MAX(id),0) AS version FROM change_history
      WHERE group_id=? AND (? OR EXISTS(SELECT 1 FROM members WHERE group_id=? AND user_id=? AND removed_at IS NULL))`)
      .bind(groupID,invited ? 1 : 0,groupID,user).first<number>('version') ?? 0;
    check = {group:groupID,version};
    revision = await fingerprint([user,name,groupID,version,Object.entries(intent).sort(([x],[y])=>x.localeCompare(y))]);
  }
  async function ledger<T>(path: string, data?: unknown): Promise<T> {
    const req = new Request(env.APP_URL + path, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (data !== undefined && check) reviewedRequests.set(req,check);
    return (await handle(req, env, user)).json<T>();
  }
  if (name === 'history') {
    const query = new URLSearchParams();
    // History keeps deleted expenses, so an ID the snapshot does not know is passed through as typed.
    if (a.expense) a.expense = entryID((await ledger<{entries:Entry[]}>('/v1/snapshot')).entries.filter(e=>e.groupID===a.group), a.expense);
    for (const key of ['expense', 'member', 'before'] as const) if (a[key]) query.set(key, a[key]!);
    return ledger('/v1/groups/' + a.group + '/history?' + query);
  }
  async function importPlan(a: Args, parsed: SplitwiseGroup, people: { name: string; me?: boolean; memberID?: string }[],
    currencies: Record<string, number>, currency: string) {
    const days = parsed.rows.map(r => r.day).sort();
    const base = {
      preview: true, group: parsed.name, members: parsed.members, rows: parsed.rows.length, skipped: parsed.skipped,
      expenses: parsed.rows.filter(r => !r.payment).length, payments: parsed.rows.filter(r => r.payment).length,
      currencies, dates: days.length ? { from: days[0], to: days[days.length - 1] } : undefined
    };
    let target: { id: string; name: string; currency: string; members: Member[] } | undefined;
    if (a.group) {
      const snap = await ledger<{ groups: Group[] }>('/v1/snapshot');
      target = snap.groups.find(g => g.id === a.group);
      if (!target) throw new HTTPError(404, 'Group not found.');
    }
    const roster = target?.members ?? [];
    const mine = roster.find(m => m.userID === user);
    for (const p of people) if (p.memberID && !roster.some(m => m.id === p.memberID))
      throw new InputError(target ? 'Map ' + p.name + ' to a member ID from members list for ' + target.name + '.' : 'Mapping needs an existing group. Add group, or omit mapping to create placeholders.');
    if (!a.me && !a.group) return { ...base, target: target ? { id: target.id, name: target.name } : 'new group',
      next: 'Tell Split which name is you: run this again with me set to one of ' + parsed.members.join(', ') + '.' };
    // Suggestions are exact, unique name matches against members nobody else maps to. They are never applied for you.
    const taken = new Set(people.flatMap(p => p.memberID ? [p.memberID] : []));
    const suggestions: Record<string, string> = {}, ambiguous: Record<string, string[]> = {};
    for (const p of people) {
      if (p.me || p.memberID || !target) continue;
      const matches = roster.filter(m => !m.removed && m.id !== mine?.id && !taken.has(m.id) && nameKey(m.name) === nameKey(p.name));
      if (matches.length === 1) suggestions[p.name] = matches[0].id;
      else if (matches.length > 1) ambiguous[p.name] = matches.map(m => m.id);
    }
    const nameOf = (id: string) => roster.find(m => m.id === id)?.name ?? id;
    const plan = people.map(p => p.me ? { name: p.name, becomes: target ? 'you (' + (mine?.name ?? 'your seat') + ')' : 'you' }
      : p.memberID ? { name: p.name, becomes: 'existing member ' + nameOf(p.memberID), memberID: p.memberID }
      : { name: p.name, becomes: 'new placeholder' + (suggestions[p.name] ? ' (possible match: ' + nameOf(suggestions[p.name]) + ')' : ambiguous[p.name] ? ' (several members share this name)' : '') });
    const mismatch = target && Object.keys(currencies).some(c => c !== target!.currency);
    return { ...base, target: target ? { id: target.id, name: target.name } : { name: (a.name ?? parsed.name).slice(0, 80), kind: a.kind ?? 'trip', currency },
      people: plan,
      ...(Object.keys(suggestions).length ? { suggestedMapping: { ...a.mapping, ...suggestions } } : {}),
      ...(Object.keys(ambiguous).length ? { ambiguous } : {}),
      ...(mismatch ? { note: 'Some entries are not in ' + target!.currency + '. They keep their own currency.' } : {}),
      next: 'Nothing is saved yet. To import, run the same request without preview.' +
        (Object.keys(suggestions).length ? ' To link possible matches instead of creating placeholders, pass suggestedMapping as mapping.' : '') };
  }
  if (name === 'groups_create') {
    const groupID = crypto.randomUUID();
    const members = [a.self, ...(a.placeholders ?? [])].map((label,i) => ({
      id: crypto.randomUUID(), groupID, name: label, userID: i === 0 ? user : null
    }));
    await ledger('/v1/groups', { id: groupID, name: a.name, kind: a.kind, currency: a.currency ?? 'USD', members,
      description: clearable(a.description) ?? undefined, startDate: clearable(a.start) ?? undefined, endDate: clearable(a.end) ?? undefined });
    return { id: groupID, members };
  }
  if (name === 'join') {
    let token = a.invite;
    if (token.includes('/')) {
      let url;
      try { url = new URL(token); } catch { throw new InputError('Enter a Split invitation link.'); }
      if (url.origin !== new URL(env.APP_URL).origin || !/^\/join\/[^/]+$/.test(url.pathname)) throw new InputError('Enter a link from this Split server.');
      token = url.pathname.slice(6);
    }
    if (reviewing) {
      const seat=await ledger<{groupID:string;memberID:string|null}>('/v1/join',{token,preview:true});
      await review(seat.groupID,true);
      if (!yes) return {preview:true,revision,...seat,action:seat.memberID ? 'Claim the invited seat and its history.' : 'Join the group.'};
      if (supplied!==revision) throw new HTTPError(409,'Review a fresh preview before confirming.');
    }
    return ledger('/v1/join', { token });
  }
  if (name === 'profile_avatar') return ledger('/v1/profile/avatar', { avatarURL: a.avatar === 'none' ? null : a.avatar });
  if (name === 'import_splitwise') {
    let parsed;
    try { parsed = await parseSplitwise(a.csv!, a.file ?? 'splitwise.csv'); } catch (e) { throw new InputError(e instanceof Error ? e.message : 'Could not read this Splitwise file.'); }
    const names = parsed.members;
    if (a.me && !names.includes(a.me)) throw new InputError('Choose your name from: ' + names.join(', ') + '.');
    for (const n of Object.keys(a.mapping ?? {})) if (!names.includes(n)) throw new InputError(n + ' is not in this file.');
    // The plan and the import share this list, so the preview shows exactly what will be saved.
    const people = names.map(n => n === a.me ? { name: n, me: true } : a.mapping?.[n] ? { name: n, memberID: a.mapping[n] } : { name: n });
    const counts = new Map<string, number>();
    for (const r of parsed.rows) counts.set(r.currency, (counts.get(r.currency) ?? 0) + 1);
    const currency = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'USD';
    await review(a.group ?? await importGroupID(parsed.fingerprint,user));
    const plan = await importPlan(a,parsed,people,Object.fromEntries(counts),currency);
    if (!a.me && !a.group) return {...plan,revision};
    if (!yes || a.preview) return {...plan,revision,next:'Review this plan, then apply with --yes --revision ' + revision};
    if (supplied !== revision) throw new HTTPError(409,'Review a fresh preview before confirming.');
    const body = a.group ? { groupID: a.group, people, rows: parsed.rows }
      : { group: { id: await importGroupID(parsed.fingerprint, user), name: (a.name ?? parsed.name).slice(0, 80), kind: a.kind ?? 'trip', currency }, people, rows: parsed.rows };
    return ledger('/v1/import/splitwise', body);
  }
  if (name === 'members_known') return ledger('/v1/people/known');
  if (name === 'friends_shared') return ledger('/v1/people/shared');
  if (name === 'friends_list') return ledger('/v1/friends');
  if (name === 'friends_request') return ledger('/v1/friends/requests', { email: a.email, userID: a.user });
  if (name === 'friends_remove') return ledger('/v1/friends/' + encodeURIComponent(a.user!) + '/remove', {});
  if (name === 'invitations_list') return ledger('/v1/invitations');
  if (name==='invitations_accept' && reviewing) {
    const {invitations}=await ledger<{invitations:{id:string;groupID:string;kind:string}[]}>('/v1/invitations');
    const invitation=invitations.find(i=>i.id===a.invitation);
    if (!invitation) throw new HTTPError(404,'Invitation unavailable.');
    await review(invitation.groupID,true);
    if (!yes) return {preview:true,revision,invitation};
    if (supplied!==revision) throw new HTTPError(409,'Review a fresh preview before confirming.');
  }
  if (name === 'invitations_accept' || name === 'invitations_decline')
    return ledger(`/v1/invitations/${a.invitation}/${name === 'invitations_accept' ? 'accept' : 'decline'}`, {});
  if (name === 'profile_discoverable') return a.discoverable === undefined
    ? ledger('/v1/profile/discoverable') : ledger('/v1/profile/discoverable', { discoverable: a.discoverable === 'on' });
  if (name === 'groups_list') {
    return (await env.DB.prepare(`SELECT g.id,g.name,g.kind,g.currency,g.start_date AS startDate,g.end_date AS endDate,g.created_at AS createdAt FROM groups g
      JOIN members m ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.created_at DESC`).bind(user).all<Group>()).results
      .map(g => ({ ...g, kind: groupKind(g) }));
  }
  if (name === 'disputes_list' || name === 'disputes_history') {
    const path = name === 'disputes_list' ? '/v1/disputes' : '/v1/disputes/activity';
    return ledger(path + (a.group ? '?group=' + encodeURIComponent(a.group) : ''));
  }
  if (reviewing || ['expenses_edit','expenses_delete','expenses_combine','groups_delete'].includes(name)) await review(a.group);
  const snapshot = await ledger<{groups: Group[]; entries: SnapshotEntry[]; settlementRequests?: (Entry & { reporterMemberID: string | null; reportedAt: string })[]; paymentMethods?: unknown[]; disputes?: Awaited<ReturnType<typeof openDisputes>>}>('/v1/snapshot');
  if (name === 'profile_payment') {
    if (a.methods === undefined) return { methods: snapshot.paymentMethods ?? [] };
    await ledger('/v1/profile/payment-methods', { methods: a.methods });
    return { methods: a.methods };
  }
  if (name === 'activity') {
    if (a.group && !snapshot.groups.some(g => g.id === a.group)) throw new HTTPError(404, 'Group not found.');
    const {events} = await ledger<{events: {at:string;groupID:string;[key:string]:unknown}[]}>(
      '/v1/disputes/activity' + (a.group ? '?group=' + encodeURIComponent(a.group) : ''));
    return [...snapshot.entries, ...events.map(event => ({...event, kind:'dispute', createdAt:event.at}))]
      .filter(e => !a.group || e.groupID === a.group)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }
  const group = snapshot.groups.find(g => g.id === a.group);
  if (!group) throw new HTTPError(404, 'Group not found.');
  const { members } = group;
  const nameOf = (id: string) => members.find(m => m.id === id)?.name ?? id;
  const expenseDetails = (entry: Entry) => ({
    phase: expenseTripPhase(group, entry),
    date: new Date(entry.createdAt).toISOString().slice(0,10),
    payerNames: entryPayers(entry).map(p => ({...p, name: nameOf(p.memberID)})),
    ...(entry.splits.some(s => s.nights !== undefined) ? {splitMode: 'nights', nightRate: nightRate(entry)} : {}),
    ...(entry.exchange ? { settlementAmount: settlementEntry(entry).amount } : {})
  });
  const entries = snapshot.entries.filter(e=>e.groupID===group.id);
  if (a.expense) a.expense = entryID(entries, a.expense);
  const target = entries.find(e=>e.id===(a.expense ?? a.settlement));
  function impact(plan: ImpactInput) {
    const currency=plan.currency ?? group!.currency;
    const net=balances(entries,currency);
    return {...plan,currency,people:Object.entries(plan.balanceChanges).filter(([,change])=>change!==0)
      .map(([memberID,change])=>({memberID,name:nameOf(memberID),before:net[memberID] ?? 0,change,after:(net[memberID] ?? 0)+change}))};
  }
  const reviewReceipt=reviewing && !yes && ['receipts_people','items_assign','items_close','items_claim'].includes(name);
  if (reviewing) {
    if (!members.some(m=>m.userID===user && !m.removed)) throw new HTTPError(404,'Group unavailable.');
    if (yes && supplied !== revision) throw new HTTPError(409,'Review a fresh preview before confirming.');
    if (a.expense && !target) throw new HTTPError(404,'Entry not found.');
    if (name==='expenses_unsettle' && target && a.report) {
      const {reports}=await ledger<{reports:{id:string;actor:string;creditor:string;debtor:string;amount:number;currency:string;reversed:boolean;decision:string|null}[]}>(
        '/v1/entries/'+target.id+'/handled-amounts');
      const report=reports.find(r=>r.id===a.report);
      if (!report || report.reversed || report.decision==='decline') throw new HTTPError(409,'Choose an active handled amount.');
      const viewer=members.find(m=>m.userID===user && !m.removed)!.id;
      if (report.actor!==user && viewer!==report.creditor) throw new HTTPError(403,'Only the reporter or creditor can undo this amount.');
      if (!yes) return impact({preview:true,revision,expense:target.id,title:target.title,report:a.report,currency:report.currency,
        balanceChanges:report.debtor===report.creditor || (target.handled && !target.handledBaseline)
          ? {} : {[report.debtor]:-report.amount,[report.creditor]:report.amount}});
      await reverseHandledAmount(env,user,group.id,target.id,a.report,check!);
      return {expense:target.id,report:a.report,reversed:true};
    }
    if (name==='expenses_unsettle' && (!target?.handled || target.kind!=='expense'))
      throw new InputError('Choose an expense marked handled outside Split, or specify a handled amount with --report.');
    if (!yes && !reviewReceipt)
      return previewGroupWrite({ name, a, intent, group, entries, target, user, env, revision, ledger, impact });
  }
  if (name==='receipts_process') {
    await processReceipt(env,user,group.id,a.expense);
    return {expense:a.expense,processed:true};
  }
  if(name==='groups_default_split') {
    if(a.weights.length!==a.participants?.length) throw new InputError('Supply one weight per member.');
    return ledger('/v1/groups/'+group.id+'/default-split',{weights:Object.fromEntries(a.participants.map((id,i)=>[id,a.weights[i]]))});
  }
  if(name==='members_payment') {
    if(a.reset && (a.methods || a.paypal || a.venmo || a.mercado || a.alias)) throw new InputError('Use reset on its own to go back to your account payment methods.');
    return ledger('/v1/groups/'+group.id+'/payment-profile',a.reset ? {methods:null} : a);
  }
  if(name==='groups_rate') {
    let rateE8: number|null = null;
    if(a.rate!=='none') {
      const [whole, fraction=''] = a.rate!.split('.');
      rateE8 = Number(whole)*1e8 + Number(fraction.padEnd(8,'0'));
    }
    await ledger('/v1/groups/'+group.id+'/trip-rate',{currency:a.currency,target:group.currency,rateE8});
    return { group: group.id, currency: a.currency, target: group.currency, rate: rateE8 === null ? null : a.rate };
  }
  if (name === 'expenses_dispute' || name === 'disputes_dismiss' || name === 'disputes_withdraw') {
    const entry = snapshot.entries.find(e => e.groupID === group.id && e.id === a.expense);
    if (!entry) throw new HTTPError(404,'Expense not found.');
    return ledger('/v1/entries/' + entry.id + '/dispute', {
      action: name === 'expenses_dispute' ? 'open' : name === 'disputes_dismiss' ? 'dismiss' : 'withdraw',
      comment: a.comment,
    });
  }
  if(name==='expenses_handled' || name==='expenses_unsettle') {
    const e = snapshot.entries.find(x => x.groupID === group.id && x.id === a.expense);
    if(!e) throw new HTTPError(404,'Expense not found.');
    const handled = name==='expenses_handled' && a.state !== 'unhandled';
    await ledger('/v1/entries/'+e.id+'/handled',{handled,...(a.paid ? {paid:paidAmounts(a.paid)} : {})});
    return { id: e.id, handled };
  }
  if (name==='expenses_handled-baseline') {
    const e = entries.find(x => x.id === a.expense);
    if (!e) throw new HTTPError(404,'Expense not found.');
    if (a.paid && a.clear) throw new InputError('Supply amounts already paid, or clear them, not both.');
    if (a.paid || a.clear) {
      await ledger('/v1/entries/'+e.id+'/handled-baseline',a.clear ? {clear:true} : {paid:paidAmounts(a.paid!)});
      return { id: e.id, ...(a.clear ? {cleared:true} : {paid:a.paid}) };
    }
    return { expense: e.id, title: e.title, currency: settlementEntry(e).currency, handled: Boolean(e.handled),
      progress: (handledProgress(e) ?? []).map(p => ({ ...p, name: nameOf(p.memberID) })) };
  }
  if (name==='expenses_handled-amounts') {
    const e=entries.find(e=>e.id===a.expense);
    if (e?.kind==='refund') throw new InputError('A refund cannot be handled.' + (e.refundOf ? ' Use the original expense ' + e.refundOf + '.' : ''));
    if (!e || e.kind!=='expense') throw new HTTPError(404,'Expense not found.');
    return ledger('/v1/entries/'+e.id+'/handled-amounts',a.action ? {
      action:a.action,report:a.report,amount:a.amount===undefined ? undefined : minor(a.amount),creditor:a.receiver,currency:a.currency,
    } : undefined);
  }
  if (name==='expenses_handled-response') {
    const e = snapshot.entries.find(x => x.groupID === group.id && x.id === a.expense);
    if (!e) throw new HTTPError(404,'Expense not found.');
    if ((a.action === undefined) !== (a.report === undefined)) throw new InputError('Supply both the report ID and action to respond.');
    return ledger('/v1/entries/'+e.id+'/handled-response',a.action ? {report:Number(a.report),action:a.action} : undefined);
  }
  if(name==='expenses_pending') {
    const e = snapshot.entries.find(x => x.groupID === group.id && x.id === a.expense);
    if(!e) throw new HTTPError(404,'Expense not found.');
    const pending = a.state !== 'confirmed';
    await ledger('/v1/entries/'+e.id+'/pending',{pending,...(a.note!==undefined?{note:a.note}:{})});
    return { id: e.id, pending, ...(pending && (a.note ?? e.pendingNote) ? { note: a.note ?? e.pendingNote } : {}) };
  }
  if(name==='expenses_resolve' || name==='refunds_add') {
    const groupEntries = entries;
    const original = a.expense ? groupEntries.find(x => x.id === a.expense) : undefined;
    if(a.expense && (!original || original.kind !== 'expense')) throw new HTTPError(404,'Expense not found.');
    if(name==='refunds_add') {
      const refund = makeRefund(a, group, groupEntries, original);
      await ledger('/v1/entries', {...refund, reason: a.reason});
      return { ...refund, receiverName: nameOf(refund.paidBy), credits: refund.splits.map(s => ({ ...s, name: nameOf(s.memberID) })) };
    }
    if(!original!.pending && a.action !== 'confirm') throw new InputError('This expense is not pending. Use refunds add or expenses edit.');
    if(a.action==='confirm') { await ledger('/v1/entries/'+original!.id+'/resolve',{action:'confirm'}); return { id: original!.id, pending: false }; }
    if(!a.amount) throw new InputError(a.action==='adjust' ? 'Enter the new total.' : 'Enter the refunded amount.');
    if(a.action==='adjust') {
      const result = await ledger<{amount:number}>('/v1/entries/'+original!.id+'/resolve',{action:'adjust',amount:minor(a.amount)});
      return { id: original!.id, pending: false, amount: result.amount };
    }
    const refund = makeRefund(a, group, groupEntries, original);
    await ledger('/v1/entries/'+original!.id+'/resolve',{action:'refund',refund,reason:a.reason});
    return { id: original!.id, pending: false, refund: { ...refund, receiverName: nameOf(refund.paidBy) } };
  }
  if (name === 'expenses_combine') {
    const mode = a.mode ?? 'equal';
    const participants = a.participants ?? members.filter(m => !m.removed).map(m => m.id);
    if (mode === 'equal' ? a.values !== undefined : a.values?.length !== participants.length)
      throw new InputError('Supply one value per participant for a custom split.');
    const values = a.values?.map(value => {
      if (mode !== 'adjustment' && /^[+-]/.test(value)) throw new InputError('Use unsigned values for this split mode.');
      return value.startsWith('-') ? -minor(value.slice(1)) : minor(value.replace(/^\+/, ''));
    });
    if (a.yes && !a.revision) throw new InputError('Review a combine preview and supply its revision before confirming.');
    const result = await ledger<{expense: Entry}>('/v1/groups/'+group.id+'/combine', {
      preview: !a.yes, revision: a.yes ? a.revision : undefined,
      entryIDs:a.expenses, title:a.title, splitMode:mode,
      parts:participants.map((memberID, index) => ({memberID, amount:values?.[index] ?? 1})),
    });
    return { ...result, payerNames: entryPayers(result.expense).map(p => ({...p, name:nameOf(p.memberID)})),
      splitNames: result.expense.splits.map(p => ({...p, name:nameOf(p.memberID)})) };
  }
  if (name === 'expenses_uncombine') {
    if (!snapshot.entries.some(e => e.id === a.expense && e.groupID === group.id && e.combinedCount))
      throw new HTTPError(404, 'Combined expense not found.');
    return ledger('/v1/entries/'+a.expense+'/uncombine', {});
  }
  if (name === 'expenses_suggestions') return ledger('/v1/groups/'+group.id+'/combine-suggestions');
  if (name === 'expenses_combination_activity') return ledger('/v1/groups/'+group.id+'/combine-activity');
  if(name==='expenses_repeat') return ledger('/v1/groups/'+group.id+'/repeat',{entryID:a.expense,cadence:a.cadence});
  if (name === 'groups_show') return group;
  if (name === 'groups_update') return ledger('/v1/groups/'+group.id+'/update', {
    kind: a.kind, name: a.name, description: clearable(a.description), startDate: clearable(a.start), endDate: clearable(a.end),
    simplify: a.simplify === undefined ? undefined : a.simplify === 'on', currency: a.currency, reason: a.reason });
  if (name === 'groups_archive') return ledger('/v1/groups/'+group.id+'/archive', { archived: a.action !== 'restore' });
  if (name === 'groups_delete') {
    // Preview and confirm with the same creator rule the delete route enforces.
    if (!group.canDelete) throw new HTTPError(403, 'Only the active group creator can delete this group.');
    const history = snapshot.entries.filter(e => e.groupID === group.id)
      .map(e => { const { likeCount, likedByMe, commentCount, ...rest } = e as Entry & { editable: boolean; likeCount?: number; likedByMe?: boolean; commentCount?: number }; return rest; });
    const revision = await fingerprint(['groups_delete', group, history,check?.version]);
    const preview = { preview: true, action: 'Delete ' + group.name + ' and its history for every member. This cannot be undone.',
      group: group.id, name: group.name, members: members.filter(m => !m.removed).map(m => m.name),
      expenses: history.filter(e => e.kind === 'expense').length, settlements: history.filter(e => e.kind === 'settlement').length,
      receipts: history.reduce((n, e) => n + (e.receiptIDs?.length ?? 0), 0), revision,
      next: 'Export the group first if you want a copy. Confirm with yes and this revision.' };
    if (!a.yes) return preview;
    if (a.revision !== revision) throw new HTTPError(409, 'This group changed or the preview is missing. Review a fresh preview before deleting.');
    await deleteGroup({ ...env, DB: historyDatabase(env.DB, {actor:user,action:'delete',reason:null},check) }, group.id, user, { name: group.name, members: members.filter(m => !m.removed).map(m => ({ id: m.id, name: m.name })),
      expenses: preview.expenses, settlements: preview.settlements, receipts: preview.receipts });
    return { deleted: true, id: group.id, name: group.name };
  }
  if (name === 'settlements_respond')
    return ledger(`/v1/settlements/${a.settlement}/${a.action}?group=${group.id}`, {});
  if (name === 'settlements_pending') {
    const seat = members.find(m => m.userID === user && !m.removed)?.id;
    return (snapshot.settlementRequests ?? []).filter(e => e.groupID === group.id).map(e => {
      const recipient = e.splits[0].memberID;
      const canDo: string[] = [];
      if (seat === recipient) canDo.push('approve', 'decline');
      return {
        id: e.id, status: 'pending', amount: e.amount, currency: e.currency, createdAt: e.createdAt,
        reportedAt: e.reportedAt, reporter: e.reporterMemberID ? { id: e.reporterMemberID, name: nameOf(e.reporterMemberID) } : null,
        from: { id: e.paidBy, name: nameOf(e.paidBy) }, to: { id: recipient, name: nameOf(recipient) },
        youAre: seat === recipient ? 'recipient' : seat === e.paidBy ? 'payer' : 'observer', canDo
      };
    });
  }
  if (name === 'groups_leave') return ledger('/v1/groups/'+group.id+'/leave', {});
  if (name === 'members_remove') return ledger('/v1/groups/'+group.id+'/members/'+a.member+'/remove', { mode: a.mode ?? 'archive' });
  if (name === 'members_update') return ledger(`/v1/groups/${group.id}/members/${a.member}/email`, { email: clearable(a.email) });
  if (name === 'invites_list') return ledger('/v1/groups/'+group.id+'/invites');
  if (name === 'invites_revoke') return ledger('/v1/groups/'+group.id+'/invites/'+a.invite+'/revoke', {});
  if (name === 'members_list') return members;
  if (name === 'members_add') {
    return ledger(`/v1/groups/${group.id}/members`, {
      id: crypto.randomUUID(), name: a.name, userID: a.user, email: a.email, phone: a.phone
    });
  }
  if (name === 'members_link') return ledger(`/v1/groups/${group.id}/members/${a.member}/link`, { userID: a.user });
  if (name === 'members_links') return ledger(`/v1/groups/${group.id}/member-links`);
  if (name === 'members_invite') return ledger(`/v1/groups/${group.id}/invites/direct`, { userID: a.user, memberID: a.member });
  if (name === 'invite') return ledger(`/v1/groups/${group.id}/invites`, { memberID: a.member, name: a.name, email: a.email });
  if (name === 'expenses_add' || name === 'settle_up') {
    const entry = name === 'expenses_add' ? makeExpense(a,group) : validateEntry({
      id: crypto.randomUUID(), groupID: group.id, title: 'Settlement', amount: minor(a.amount!), currency: a.currency ?? group.currency,
      paidBy: a.from, splits: [{ memberID: a.to, amount: minor(a.amount!) }], kind: 'settlement', splitMode: 'exact', createdAt: timestamp()
    }, members.map(m => m.id));
    const photos = name === 'expenses_add' && a.photos?.length
      ? a.photos.map(data => ({ id: crypto.randomUUID(), data }))
      : undefined;
    const result = await ledger<{status?: string}>(name === 'settle_up' ? '/v1/settlements' : '/v1/entries', photos ? { ...entry, photos } : entry);
    if (name === 'settle_up') {
      const pending = snapshot.entries.filter(e => e.groupID === group.id && e.pending && (e.exchange?.target ?? e.currency) === entry.currency);
      return { ...entry, status: result.status, ...(pending.length ? { warning: `${pending.length} pending ${pending.length === 1 ? 'entry' : 'entries'} in ${entry.currency} may still change. Balances include them.` } : {}) };
    }
    const warning = !entry.exchange && entry.currency !== group.currency
      ? `Saved in ${entry.currency} with a separate balance. Use --rate to convert to ${group.currency}.`
      : undefined;
    return { ...entry, exchange: entry.exchange ?? null, ...expenseDetails(entry), warning,
      ...(photos ? { receiptIDs: photos.map(p => p.id) } : {}) };
  }
  if (name === 'expenses_edit' || name === 'expenses_delete') {
    const before = snapshot.entries.find(e => e.groupID === group.id && e.id === a.expense);
    if (!before || ((name === 'expenses_delete' || before.kind !== 'expense') && !before.editable))
      throw new HTTPError(404,'Expense not found.');
    if (name === 'expenses_edit' && !group.members.some(member => member.userID === user && !member.removed))
      throw new HTTPError(403,'You are not an active member of this group.');
    if (before.combinedCount) throw new HTTPError(409,'Split this expense back into its originals first.');
    const resolving = snapshot.disputes?.some(d => d.entryID === before.id && d.canResolve);
    const categoryOnly = name === 'expenses_edit' && a.category !== undefined && !resolving &&
      Object.keys(a).every(key => ['group','expense','category','reason','yes','revision'].includes(key));
    if (before.kind === 'settlement' || (before.kind === 'refund' && name === 'expenses_edit' && !categoryOnly))
      throw new InputError(before.kind === 'refund' ? 'Only the category can be edited on a refund.' : 'Select an expense.');
    const original = { ...before, phase: before.phase ?? null };
    const draft = name !== 'expenses_edit' ? null : categoryOnly
      ? {...before,category:a.category!.trim()}
      : makeExpense(resolving ? {...a,pending:false} : a, group, before);
    const editPayload = draft && { original, entry: { ...draft, phase: a.phase === 'auto' ? null : draft.phase }, reason:a.reason, disputeReply:a.disputeReply };
    const checked = editPayload && await ledger<{entry:Entry;balanceChanges:Record<string,number>}>(`/v1/entries/${before.id}/edit-preview`,editPayload);
    const after = checked ? checked.entry : null;
    const revision = await fingerprint([name,before,after,a.reason ?? null,a.disputeReply ?? null,check?.version]);
    // Keep the stored representation in the revision, and present nights and member names as in expenses_show.
    const editDetails = (entry: Entry) => ({
      ...entry, ...expenseDetails(entry), phaseOverride: entry.phase,
      splitNames: entry.splits.map(p => ({...p, name: nameOf(p.memberID)})),
    });
    const balanceChanges=after ? Object.entries(expenseBalanceChanges(before,after)).map(([memberID,amount])=>({memberID,name:nameOf(memberID),amount})) : [];
    const edit = after && {
      before: editDetails(before),
      ...(balanceChanges.length ? {balanceChanges} : {}),
      after: editDetails({ ...after, receiptIDs: before.receiptIDs }),
    };
    if (!a.yes) {
      if (!edit) {
        const currency=before.exchange?.target ?? before.currency;
        const balanceChanges=Object.entries(balances([before],currency)).filter(([,n])=>n!==0)
          .map(([memberID,amount])=>({memberID,name:nameOf(memberID),amount:-amount}));
        return {preview:true,before,after:null,currency,balanceChanges,revision};
      }
      // These fields are stored outside the editable entry payload.
      const { recurrence, editable, commentCount, likeCount, likedByMe } = before;
      return { preview: true, before: edit.before,
        after: { ...edit.after, recurrence, editable, commentCount, likeCount, likedByMe }, balanceChanges:edit.balanceChanges, revision };
    }
    if (a.revision !== revision) throw new HTTPError(409,'Review a fresh preview before confirming.');
    const action = after ? 'edit' : 'delete';
    await ledger(`/v1/entries/${before.id}/${action}`, editPayload ?? {original,reason:a.reason});
    return { applied: true, id: a.expense, category: after?.category, phase: after && expenseTripPhase(group,after), ...edit };
  }
  if (name === 'groups_export') {
    const comments = a.format === 'json' ? Object.fromEntries(await Promise.all(entries.filter(e => (e as {commentCount?:number}).commentCount)
      .map(async e => [e.id, (await ledger<{comments:unknown[]}>('/v1/entries/'+e.id+'/comments')).comments]))) : {};
    const settlements = a.format === 'json' ? await exportSettlements(env.DB, user, entries, group.id) : [];
    const viewer = group.members.find(member => member.userID === user)!.id;
    return exportGroup(viewer, group, entries, a.format ?? 'ledger', comments, settlements);
  }
  if (['expenses_show','expenses_like','comments_list','comments_add','comments_delete','receipts_add'].includes(name)) {
    const e = entries.find(e => e.id === a.expense);
    if (!e) throw new HTTPError(404, 'Expense not found.');
    const path = '/v1/entries/' + e.id;
    if (name === 'expenses_show') {
      const progress = handledProgress(e);
      return { ...e, ...expenseDetails(e),
        ...(progress ? { handledProgress: progress.map(p => ({ ...p, name: nameOf(p.memberID) })) } : {}),
        splitNames: e.splits.map(p => ({ ...p, name: nameOf(p.memberID) })),
        items: entryItems(e).map(i => ({ id: i.id, title: i.title, gross: i.gross, members: i.portions.filter(p => !i.open).map(p => nameOf(p.memberID)), shares: multipliers(e.bill?.items.find(item => item.id === i.id)?.shares), open: i.open, portions: i.portions })),
        comments: (await ledger<{comments:unknown[]}>(path + '/comments')).comments };
    }
    if (name === 'expenses_like') return ledger(path + '/like', {});
    if (name === 'comments_list') return (await ledger<{comments:unknown[]}>(path + '/comments')).comments;
    if (name === 'comments_add') return ledger(path + '/comments', { body: a.text });
    if (name === 'comments_delete') return ledger(path + '/comments/' + a.comment, {});
    const before = entries.find(x => x.id === e.id && x.editable);
    if (!before) throw new HTTPError(403, 'Only the person who recorded this expense can attach photos.');
    if ((before.receiptIDs?.length ?? 0) + a.photos!.length > 4) throw new InputError('An expense can hold up to four receipt photos.');
    const photos = a.photos!.map(data => ({ id: crypto.randomUUID(), data }));
    await ledger(path + '/edit', { original: before, entry: before, photos });
    return { attached: photos.map(p => p.id) };
  }
  if (name === 'groups_daily') {
    if (a.member && !members.some(m => m.id === a.member)) throw new InputError('Choose a group member.');
    const people = members.filter(m => !a.member || m.id === a.member);
    const selected = entries.filter(e => e.kind !== 'settlement' && (!a.member || e.splits.some(s => s.memberID === a.member)));
    const report = a.currency ? await dailyEntriesInCurrency(selected, a.currency) : selected;
    return people.map(m => ({memberID: m.id, name: m.name, ...(a.currency ? {convertedTo: a.currency} : {}),
      days: dailyCosts(report, m.id)}));
  }
  if(name==='groups_breakdown') {
    if(a.member && !members.some(m=>m.id===a.member)) throw new InputError('Choose a group member.');
    return [...new Set([group.currency,...entries.map(e=>e.exchange?.target??e.currency)])].map(currency=>{
      const settled=entries.map(settlementEntry);
      const report=breakdown(settled,members,currency);
      const phases=groupKind(group)==='trip' ? Object.fromEntries(tripPhases.map(phase => {
        const rows=settled.filter(e => e.currency===currency && expenseTripPhase(group,e)===phase &&
          (!a.member || entryPayers(e).some(p => p.memberID===a.member) || e.splits.some(s => s.memberID===a.member)));
        const amount=rows.reduce((sum,e) => sum+(a.member ? e.splits.find(s => s.memberID===a.member)?.amount ?? 0 : e.amount),0);
        return [phase,{ count:rows.length,amount }];
      })) : undefined;
      return a.member ? {...report,phases,members:report.members.filter(m=>m.id===a.member),expenses:entries.filter(e=>(e.exchange?.target??e.currency)===currency && e.kind==='expense' && (entryPayers(e).some(p=>p.memberID===a.member) || e.splits.some(s=>s.memberID===a.member)))} : {...report,phases};
    });
  }
  if(name==='receipts_inbox') return (await ledger<{receipts:{uploadedBy:string}[]}>('/v1/groups/'+group.id+'/receipts')).receipts
    .map(r=>({...r,uploadedByName:nameOf(r.uploadedBy)}));
  if(name==='receipts_upload') {
    const uploaded:string[]=[];
    for(const data of a.photos!) {
      const id=crypto.randomUUID();
      await ledger('/v1/groups/'+group.id+'/receipts',{id,data,...(a.note?{note:a.note}:{})});
      uploaded.push(id);
    }
    return {uploaded};
  }
  if(name==='receipts_pair') return ledger('/v1/groups/'+group.id+'/receipts/'+a.photo+'/pair',{entryID:a.expense});
  if(name==='receipts_delete') return ledger('/v1/groups/'+group.id+'/receipts/'+a.photo+'/delete',{});
  if(name==='receipts_get' && !a.expense) {
    const res=await handle(new Request(env.APP_URL+'/v1/groups/'+group.id+'/receipts/'+a.photo),env,user);
    return {mimeType:'image/jpeg',data:base64(new Uint8Array(await res.arrayBuffer()))};
  }
  if(name==='items_report') {
    if(a.member && !members.some(m=>m.id===a.member)) throw new InputError('Choose a group member.');
    return [...new Set([group.currency,...entries.map(e=>e.exchange?.statementAmount===undefined ? e.currency : e.exchange.target)])].map(currency=>consumptionReport(entries,currency)).filter(r=>r.people.length)
      .map(r=>({...r,people:r.people.filter(p=>!a.member || p.memberID===a.member).map(p=>({...p,name:nameOf(p.memberID),
        lines:p.lines.map(l=>({...l,expenseTitle:entries.find(e=>e.id===l.entryID)?.title}))}))}));
  }
  if(name==='items_open') return entries.filter(e=>e.bill).flatMap(e=>grossItems(e.bill!).filter(i=>!i.memberIDs.length).map(i=>({expense:e.id,expenseTitle:e.title,currency:e.currency,...i})));
  if(name.startsWith('receipts_') || name.startsWith('items_')) {
    const e=entries.find(e=>e.id===a.expense);
    if(!e) throw new HTTPError(404,'Expense not found.');
    const path='/v1/entries/'+e.id;
    const receiptChange=async (action:string, data:object) => {
      if (!reviewReceipt) return ledger(path+'/'+action,data);
      const result=await ledger<{entry?:Entry}>(path+'/'+action,{...data,preview:true});
      return impact({preview:true,revision,expense:e.id,title:e.title,currency:e.exchange?.target ?? e.currency,
        balanceChanges:result.entry ? entryBalanceDelta([e],[{...result.entry,handledAmounts:e.handledAmounts}],e.exchange?.target ?? e.currency) : {}});
    };
    if(name==='receipts_reopen') return ledger(path+'/reopen',{});
    if(name==='receipts_people') return receiptChange('receipt-people',{add:a.add??[],remove:a.remove??[]});
    if(name==='receipts_list') return {expense:e.id,title:e.title,receiptIDs:e.receiptIDs??[]};
    if(name==='items_list') {
      return {expense:e.id,title:e.title,currency:e.currency,payer:e.paidBy,closed:e.bill?.closed ?? true,tax:e.bill?.tax ?? 0,tip:e.bill?.tip ?? 0,receiptIDs:e.receiptIDs??[],
        items:entryItems(e).map(i=>({id:i.id,title:i.title,amount:i.amount,gross:i.gross,memberIDs:i.open ? [] : i.portions.map(p=>p.memberID),shares:multipliers(e.bill?.items.find(item=>item.id===i.id)?.shares),open:i.open,portions:i.portions}))};
    }
    if(name==='receipts_get') {
      const res=await handle(new Request(env.APP_URL+path+'/receipts/'+a.photo),env,user);
      return {mimeType:'image/jpeg',data:base64(new Uint8Array(await res.arrayBuffer()))};
    }
    if(name==='receipts_move') return ledger(path+'/receipts/'+a.photo+'/move',{entryID:a.to==='inbox' ? null : a.to});
    if(name==='items_close') return receiptChange('close',{memberIDs:a.participants??members.filter(m=>!m.removed).map(m=>m.id)});
    const item=e.bill?.items.find(i=>i.id===a.item);
    if(!item) throw new HTTPError(404,'Item not found.');
    if(name==='items_assign') {
      const ids=a.participants ?? [];
      const shares=shareMap(ids,a.shares);
      const reset=Object.fromEntries(ids.map(id=>[id,100]));
      return receiptChange('claim',{itemID:item.id,original:item.memberIDs,memberIDs:ids,shares:shares??reset});
    }
    const claimant=a.member??members.find(m=>m.userID===user)!.id;
    const ids=a.action==='remove' ? item.memberIDs.filter(id=>id!==claimant) : [...new Set([...item.memberIDs,claimant])];
    if(a.action==='remove' && a.share!==undefined) throw new InputError('Shares apply when adding a claimant.');
    const shares=a.action!=='remove' && a.share!==undefined ? {[claimant]:weight(a.share)} : undefined;
    return receiptChange('claim',{itemID:item.id,original:item.memberIDs,memberIDs:ids,mergeEdits:true,...(shares?{shares}:{})});
  }
  if (name === 'expenses_list') {
    const expenses = entries.filter(e => e.kind === 'expense' || e.kind === 'refund');
    const prefixes = new Map<string,number>();
    for (const e of expenses) {
      const prefix = e.id.slice(0,8);
      prefixes.set(prefix, (prefixes.get(prefix) ?? 0) + 1);
    }
    return expenses.filter(e => !a.phase || expenseTripPhase(group,e) === a.phase).map(e => {
      const prefix = e.id.slice(0,8);
      return { ...e, ...expenseDetails(e), shortID: prefixes.get(prefix) === 1 ? prefix : e.id };
    });
  }
  if (name === 'balances' && a.member) {
    if (!members.some(m => m.id === a.member)) throw new InputError('Choose a group member.');
    const titles = new Map(entries.map(e => [e.id, e.title]));
    const people = (ids: string[]) => [...new Set(ids)].map(id => ({ id, name: nameOf(id) }));
    const lines = [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).flatMap(e => {
      const line = balanceLine(e, a.member);
      if (!line.amount) return [];
      const paidAlready = handledProgress(e)?.find(p => p.memberID === a.member);
      return [{
        ...(paidAlready ? { alreadyPaid: paidAlready.alreadyPaid, share: paidAlready.share } : {}),
        id: e.id, title: e.title, kind: e.kind, ...line, date: e.createdAt,
        from: people((e.kind === 'refund' || e.kind === 'settlement' ? entryPayers(e) : e.splits).map(p => p.memberID)),
        to: people((e.kind === 'refund' || e.kind === 'settlement' ? e.splits : entryPayers(e)).map(p => p.memberID)),
        ...(e.refundOf ? { refundOf: e.refundOf, originalTitle: titles.get(e.refundOf) } : {}),
        ...(e.pending ? { pending: true } : {}),
      }];
    });
    return [...new Set([group.currency, ...entries.map(e => settlementEntry(e).currency)])].map(currency => ({
      currency, member: { id: a.member, name: nameOf(a.member) },
      net: balances(entries, currency)[a.member] ?? 0, lines: lines.filter(line => line.currency === currency),
    }));
  }
  if (name === 'balances') {
    const disputes = (snapshot.disputes ?? []).filter(d => d.canResolve && d.groupID === group.id);
    return [...new Set([group.currency, ...entries.map(e=>e.exchange?.target??e.currency)])].map(currency => {
      const net = balances(entries,currency);
      const pending = entries.filter(e => e.pending && !e.handled && (e.exchange?.target ?? e.currency) === currency);
      const needsAttention = disputes.filter(d => entries.some(e => e.id === d.entryID && (e.exchange?.target ?? e.currency) === currency));
      const attention = needsAttention.length ? {disputesToResolve:needsAttention} : {};
      if (!pending.length) return { currency, net, settlements: simplify(net), ...attention };
      const confirmedNet = balances(entries,currency,{includePending:false});
      return { currency, net, settlements: simplify(net), ...attention, confirmedNet, confirmedSettlements: simplify(confirmedNet),
        pending: pending.map(e => ({ id: e.id, title: e.title, kind: e.kind, amount: e.amount, currency: e.currency, ...(e.pendingNote ? { note: e.pendingNote } : {}) })) };
    });
  }
  throw new HTTPError(404,'Unknown Split command.');
}
