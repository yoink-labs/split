import { groupAliases } from '../refunds';
import { resolveEntry } from '../people';
import { HTTPError } from '../http';
import { balances, entryBalanceDelta, expenseBalanceChanges, type handledProgress, InputError, type Entry } from '../ledger';
import { adjustedEntry } from '../refundMath';
import { makeExpense, makeRefund, minor, paidAmounts } from './entryDrafts';
import type { Args, Group } from './operationTypes';

export type ImpactInput = { currency?:string; balanceChanges:Record<string,number>; [field:string]:unknown };

interface PreviewContext {
  name: string;
  a: Args;
  intent: Omit<Args,'yes'|'revision'|'preview'>;
  group: Group;
  entries: Entry[];
  target?: Entry;
  user: string;
  env: Env;
  revision?: string;
  ledger: <T>(path:string,data?:unknown)=>Promise<T>;
  impact: (plan:ImpactInput)=>ImpactInput;
}

type Progress = NonNullable<ReturnType<typeof handledProgress>>;
export const namedProgress = (progress: Progress, nameOf: (id:string)=>string) => progress.map(p=>({...p,name:nameOf(p.memberID)}));

/** Path and body for marking an expense handled or changing what was already paid on it. */
export function handledRequest(name: string, a: Args, expense: string, preview=false): [string, object] {
  const paid={...(a.paid ? {paid:paidAmounts(a.paid)} : {}),...(a.clear ? {clear:true} : {}),...(preview ? {preview} : {})};
  return name==='expenses_handled-baseline' ? ['/v1/entries/'+expense+'/handled-baseline',paid]
    : ['/v1/entries/'+expense+'/handled',{handled:name==='expenses_handled' && a.state!=='unhandled',...paid}];
}

export async function previewGroupWrite({name,a,intent,group,entries,target,user,env,revision,ledger,impact}:PreviewContext) {
  const {members}=group;
  const nameOf=(id:string)=>members.find(m=>m.id===id)?.name ?? id;
  const {photos, ...args} = intent;
  const plan = {preview:true,operation:name,revision,arguments:args,...(photos ? {photoCount:photos.length} : {}),
    ...(target ? {expense:target.id,title:target.title,currency:target.exchange?.target ?? target.currency} : {})};
  if (target && (name==='expenses_handled-baseline' || (name==='expenses_handled' && a.paid))) {
    // The route validates the request and computes the change, so the preview and the write cannot disagree.
    const result=await ledger<{progress:Progress;balanceChanges:Record<string,number>}>(...handledRequest(name,a,target.id,true));
    return impact({...plan,progress:namedProgress(result.progress,nameOf),balanceChanges:result.balanceChanges});
  }
  if (target && (name==='expenses_unsettle' || name==='expenses_handled')) {
    const handled=name==='expenses_handled' && a.state!=='unhandled';
    if (!target.handled && handled && target.handledAmounts?.length)
      throw new HTTPError(409,'This expense has individual handled amounts. Review those reports first.');
    return impact({...plan,handled,balanceChanges:expenseBalanceChanges(target,{...target,handled})});
  }
  if (target && name==='expenses_uncombine') {
    const rows=await env.DB.prepare(`SELECT e.payload FROM expense_combinations c
      JOIN json_each(c.sources) source JOIN entries e ON e.id=source.value
      WHERE c.entry_id=? AND c.undone_at IS NULL AND e.group_id=?
      AND EXISTS(SELECT 1 FROM members WHERE group_id=e.group_id AND user_id=? AND removed_at IS NULL)`)
      .bind(target.id,group.id,user).all<{payload:string}>();
    if (!rows.results.length) throw new HTTPError(404,'Combined expense not found.');
    const aliases=await groupAliases(env.DB,group.id);
    const sources=rows.results.map(r=>resolveEntry(JSON.parse(r.payload),aliases));
    return {...plan,sources:sources.map(e=>({id:e.id,title:e.title})),
      balanceChanges:entryBalanceDelta([target],sources,target.currency)};
  }
  if (name==='members_link') {
    const placeholder=members.find(m=>m.id===a.member && !m.userID && !m.removed);
    if (!placeholder) throw new InputError('Choose an active placeholder.');
    const kept=members.find(m=>m.userID===a.user);
    return {...plan,placeholder,keptMemberID:kept?.id ?? placeholder.id,
      balancesByCurrency:[...new Set(entries.map(e=>e.exchange?.target ?? e.currency))].map(currency=>{
        const amount=balances(entries,currency)[placeholder.id] ?? 0;
        return {currency,balanceChanges:kept ? {[placeholder.id]:-amount,[kept.id]:amount} : {}};
      })};
  }
  if (name==='expenses_dispute' || name==='disputes_dismiss' || name==='disputes_withdraw' || name==='expenses_pending')
    return {...plan,pending:name==='expenses_dispute' || (name==='expenses_pending' && a.state!=='confirmed'),balanceChanges:{}};
  if (name==='groups_leave') {
    const deletesGroup=await env.DB.prepare(`SELECT NOT EXISTS (
      SELECT 1 FROM members other WHERE other.group_id=viewer.group_id AND other.id<>viewer.id
    ) AS deletesGroup FROM members viewer WHERE viewer.group_id=? AND viewer.user_id=? AND viewer.removed_at IS NULL`)
      .bind(group.id,user).first<number>('deletesGroup');
    if (deletesGroup===null) throw new HTTPError(404,'Group unavailable.');
    return {...plan,action:'Leave '+group.name,deletesGroup:Boolean(deletesGroup)};
  }
  if (target && name==='expenses_handled-response') return {...plan,balanceChanges:a.action==='decline'
    ? expenseBalanceChanges(target,{...target,handled:false}) : {}};
  if (target && name==='expenses_handled-amounts') {
    const {reports,options}=await ledger<{reports:{id:string;debtor:string;creditor:string;amount:number;currency:string;decision:string|null;reversed:boolean}[];
      options:{debtor:string;creditor:string;amount:number;currency:string}[]}>('/v1/entries/'+target.id+'/handled-amounts');
    const prior=reports.find(r=>r.id===a.report);
    if (!a.report) throw new InputError('Provide the report ID.');
    if (a.action==='report' && !prior) {
      const option=options.find(o=>o.creditor===a.receiver && o.currency===a.currency);
      const amount=minor(a.amount ?? '0');
      if (!option || amount<=0 || amount>option.amount) throw new InputError('Review the remaining amount you owe on this expense.');
      return {...plan,balanceChanges:{[option.debtor]:amount,[option.creditor]:-amount}};
    }
    if (!prior) throw new InputError('Choose an existing report.');
    return {...plan,balanceChanges:a.action==='decline' && !prior.reversed && !prior.decision
      ? {[prior.debtor]:-prior.amount,[prior.creditor]:prior.amount} : {}};
  }
  if (target && name==='expenses_resolve' && a.action==='adjust')
    return {...plan,balanceChanges:expenseBalanceChanges(target,adjustedEntry(target,minor(a.amount ?? '0')))};
  if (name==='settlements_respond') {
    const payment=await env.DB.prepare(`SELECT s.status FROM settlement_requests s
      JOIN members m ON m.group_id=s.group_id AND m.user_id=? AND m.removed_at IS NULL
      LEFT JOIN member_aliases alias ON alias.member_id=s.recipient_id
      WHERE s.id=? AND s.group_id=? AND m.id=COALESCE(alias.canonical_id,s.recipient_id)`)
      .bind(user,a.settlement,group.id).first<string>('status');
    if (!payment) throw new HTTPError(403,'Only the payment recipient can respond.');
    if (payment!=='pending' && payment!==(a.action==='approve' ? 'approved' : 'declined'))
      throw new HTTPError(409,'This payment report has already been resolved.');
    const change=a.action==='decline' && target && payment==='pending' ? balances([target],target.currency) : {};
    return {...plan,balanceChanges:Object.fromEntries(Object.entries(change).map(([id,n])=>[id,-n]))};
  }
  if (name==='settle_up') {
    if (!minor(a.amount!)) throw new InputError('Enter a positive payment amount.');
    if (a.from===a.to || [a.from,a.to].some(id=>!members.some(m=>m.id===id && !m.removed)))
      throw new InputError('Choose two different active group members.');
    return impact({...plan,from:nameOf(a.from),to:nameOf(a.to),currency:a.currency ?? group.currency,
      balanceChanges:{[a.from]:minor(a.amount!),[a.to]:-minor(a.amount!)}});
  }
  if (name==='expenses_add' || name==='refunds_add' || (name==='expenses_resolve' && a.action==='refund')) {
    const entry=name==='expenses_add' ? makeExpense(a,group) : makeRefund(a,group,entries,target);
    const currency=entry.exchange?.target ?? entry.currency;
    return impact({...plan,currency,balanceChanges:balances([entry],currency)});
  }
  return plan;
}
