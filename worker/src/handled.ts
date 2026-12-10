import { noOpenDispute } from './disputes';
import { body, HTTPError, json } from './http';
import { balances, baselineFromPaid, carryBaseline, entryBalanceDelta, expenseObligations, handledProgress, InputError, validateEntry, validID, type Entry, type HandledAmount } from './ledger';
import { activeGroupMember } from './memberEmail';
import { notifyActivity } from './notifications';
import { resolveEntry } from './people';
import { groupAliases } from './refunds';

const activeExpense = `FROM entries e
  JOIN members viewer ON viewer.group_id=e.group_id AND viewer.user_id=? AND viewer.removed_at IS NULL
  WHERE e.id=? AND e.id NOT IN (SELECT entry_id FROM deleted_entries)`;
const latestReport = `SELECT h.id FROM change_history h
  WHERE h.group_id=e.group_id AND h.expense=e.id AND h.entity=e.id AND h.type='expense'
    AND h.previous IS NOT NULL
    AND json_extract(h.previous,'$.handled') IS NOT 1 AND json_extract(h.current,'$.handled') IS 1
  ORDER BY h.id DESC LIMIT 1`;

function creditors(entry: Entry) {
  const net = balances([entry],entry.exchange?.target ?? entry.currency,{includeHandled:true});
  return Object.keys(net).filter(memberID => net[memberID] > 0);
}

export async function notifyHandled(env: Env, entry: Entry, actor: string) {
  try {
    const report = await env.DB.prepare(`SELECT h.id FROM change_history h
      WHERE h.id=(SELECT (${latestReport}) ${activeExpense}
        AND json_extract(e.payload,'$.handled') IS 1) AND h.actor=?`)
      .bind(actor,entry.id,actor).first<number>('id');
    if (report === null) return;
    const resolved = resolveEntry(entry,await groupAliases(env.DB,entry.groupID));
    await notifyActivity(env,{
      kind:'handledReports', groupID:entry.groupID, refID:String(report), actorUserID:actor,
      title:entry.title, recipients:creditors(resolved).map(memberID => ({memberID})),
    });
  } catch (error) {
    console.warn(JSON.stringify({event:'handled_notification_failed',type:error instanceof Error ? error.name : 'unknown'}));
  }
}

export async function handledReportRoute(request: Request, env: Env, actor: string) {
  const match = new URL(request.url).pathname.match(/^\/v1\/entries\/([\w-]+)\/handled-response$/);
  if (!match) return null;
  if (request.method !== 'GET' && request.method !== 'POST') return null;
  const id = match[1];
  const row = await env.DB.prepare(`SELECT e.payload,e.group_id AS groupID,viewer.id AS viewer,
    (${latestReport}) AS reportID ${activeExpense}`).bind(actor,id)
    .first<{payload:string;groupID:string;viewer:string;reportID:number|null}>();
  if (!row) throw new HTTPError(404,'Expense unavailable.');
  const entry: Entry = JSON.parse(row.payload);
  if (request.method === 'GET' && (!entry.handled || row.reportID === null)) return json({report:null});
  const reported = await env.DB.prepare('SELECT current FROM change_history WHERE id=? AND group_id=?')
    .bind(row.reportID,row.groupID).first<string>('current');
  const resolved = resolveEntry(reported ? JSON.parse(reported) : entry,await groupAliases(env.DB,row.groupID));
  const eligible = creditors(resolved).includes(row.viewer);
  const prior = await env.DB.prepare('SELECT decision FROM handled_responses WHERE report_id=? AND member_id=?')
    .bind(row.reportID,row.viewer).first<string>('decision');
  if (request.method === 'GET') return json({report:{id:row.reportID,decision:prior,canRespond:eligible && prior===null}});
  const b = await body(request);
  const decision = b.action;
  if (decision !== 'approve' && decision !== 'decline') throw new InputError('Choose whether to confirm or deny that this expense was handled.');
  if (!eligible) throw new HTTPError(403,'Only a member owed money for this expense can respond.');
  if (row.reportID === null || row.reportID !== b.report) throw new HTTPError(409,'This handled report changed. Refresh and try again.');
  if (prior === decision) return json({ok:true,decision});
  if (!entry.handled || prior) throw new HTTPError(409,'This handled report is no longer awaiting your response.');

  const saved = await env.DB.prepare(`INSERT INTO handled_responses(report_id,member_id,actor,decision)
    SELECT ?,viewer.id,?,? ${activeExpense}
    AND viewer.id=? AND e.payload=? AND (${latestReport})=?
    AND ${noOpenDispute.replaceAll('entries.id','e.id')} ON CONFLICT DO NOTHING`)
    .bind(row.reportID,actor,decision,actor,id,row.viewer,row.payload,row.reportID).run();
  if (!saved.meta.changes && await env.DB.prepare('SELECT decision FROM handled_responses WHERE report_id=? AND member_id=?')
    .bind(row.reportID,row.viewer).first('decision')!==decision)
    throw new HTTPError(409,'This handled report changed. Refresh and try again.');
  return json({ok:true,decision});
}

interface AmountReport extends HandledAmount {
  reversed: number;
  id: string;
  actor: string;
  decision: 'approve' | 'decline' | null;
  decisionActor: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export const noHandledAmounts = `NOT EXISTS (SELECT 1 FROM expense_handled_amounts
  WHERE entry_id=entries.id AND decision IS NOT 'decline' AND id NOT IN (SELECT report_id FROM handled_amount_reversals))`;

export async function handledAmountRoute(request: Request, env: Env, actor: string) {
  const match = new URL(request.url).pathname.match(/^\/v1\/entries\/([\w-]+)\/handled-amounts$/);
  if (!match || (request.method !== 'GET' && request.method !== 'POST')) return null;
  const id=match[1];
  const row=await env.DB.prepare(`SELECT e.payload,e.group_id AS groupID,viewer.id AS viewer
    ${activeExpense}`).bind(actor,id).first<{payload:string;groupID:string;viewer:string}>();
  if (!row) throw new HTTPError(404,'Expense unavailable.');
  const aliases=await groupAliases(env.DB,row.groupID);
  const seat=(memberID: string) => aliases.get(memberID) ?? memberID;
  const entry=resolveEntry(JSON.parse(row.payload),aliases);
  const {results:reports}=await env.DB.prepare(`SELECT id,debtor,creditor,currency,amount,actor,decision,
      EXISTS (SELECT 1 FROM handled_amount_reversals WHERE report_id=expense_handled_amounts.id) AS reversed,
      decision_actor AS decisionActor,created_at AS createdAt,decided_at AS decidedAt
    FROM expense_handled_amounts WHERE entry_id=? ORDER BY created_at,id`).bind(id).all<AmountReport>();
  entry.handledAmounts=reports.filter(r=>!r.reversed && r.decision!=='decline').map(r=>({...r,debtor:seat(r.debtor),creditor:seat(r.creditor)}));
  const available=entry.kind==='expense' && !entry.pending && !entry.combinedCount;
  const options=available ? expenseObligations(entry).filter(line=>line.debtor===row.viewer) : [];
  if (request.method==='GET') return json({options,reports:reports.map(r=>({
    ...r,reversed:Boolean(r.reversed),debtor:seat(r.debtor),creditor:seat(r.creditor),canRespond:!r.reversed && seat(r.creditor)===row.viewer && !r.decision,
  }))});
  const b=await body(request);
  const reportID=b.report;
  if (!validID(reportID)) throw new InputError('Provide a valid report ID.');
  const prior=reports.find(r=>r.id===reportID);
  if (b.action==='approve' || b.action==='decline') {
    if (!prior || seat(prior.creditor)!==row.viewer) throw new HTTPError(403,'Only the member owed this amount can respond.');
    if (prior.reversed) throw new HTTPError(409,'This report was reversed.');
    if (prior.decision===b.action) return json({ok:true,decision:b.action});
    const result=await env.DB.prepare(`UPDATE expense_handled_amounts
      SET decision=?,decision_actor=?,decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id=? AND entry_id=? AND decision IS NULL AND id NOT IN (SELECT report_id FROM handled_amount_reversals) AND EXISTS (SELECT 1 ${activeExpense}
        AND viewer.id=COALESCE((SELECT canonical_id FROM member_aliases WHERE member_id=expense_handled_amounts.creditor),
          expense_handled_amounts.creditor))`).bind(b.action,actor,reportID,id,actor,id).run();
    if (!result.meta.changes && await env.DB.prepare('SELECT decision FROM expense_handled_amounts WHERE id=?').bind(reportID).first('decision')!==b.action)
      throw new HTTPError(409,'This report already has a response.');
    return json({ok:true,decision:b.action});
  }
  if (b.action!=='report' || typeof b.amount!=='number' || !Number.isSafeInteger(b.amount) || b.amount<1)
    throw new InputError('Enter a positive handled amount in minor units.');
  const matches=(r: Pick<AmountReport,'actor'|'creditor'|'amount'|'currency'>) =>
    r.actor===actor && seat(r.creditor)===b.creditor && r.amount===b.amount && r.currency===b.currency;
  if (prior) {
    if (!matches(prior)) throw new HTTPError(409,'This report ID was already used.');
    return json({ok:true,report:reportID});
  }
  const line=options.find(o=>o.creditor===b.creditor && o.currency===b.currency);
  if (!line || b.amount>line.amount) throw new HTTPError(409,'Review the remaining amount you owe on this expense.');
  const result=await env.DB.prepare(`INSERT INTO expense_handled_amounts(id,entry_id,debtor,creditor,currency,amount,actor)
    SELECT ?,e.id,viewer.id,?,?,?,? ${activeExpense}
    AND e.payload=? AND viewer.id=? AND ${noOpenDispute.replaceAll('entries.id','e.id')}
    AND (SELECT count(*) FROM expense_handled_amounts WHERE entry_id=e.id)=?
    AND (SELECT count(decision) FROM expense_handled_amounts WHERE entry_id=e.id)=?
    ON CONFLICT(id) DO NOTHING`).bind(reportID,line.creditor,line.currency,b.amount,actor,
      actor,id,row.payload,row.viewer,reports.length,reports.filter(r=>r.decision).length).run();
  if (!result.meta.changes) {
    const recorded=await env.DB.prepare('SELECT actor,creditor,amount,currency FROM expense_handled_amounts WHERE id=? AND entry_id=?')
      .bind(reportID,id).first<AmountReport>();
    if (!recorded || !matches(recorded)) throw new HTTPError(409,'This expense changed. Review the remaining amount and try again.');
  }
  return json({ok:true,report:reportID});
}

/** Amounts already paid, keyed by current member ID. Amount and membership checks belong to baselineFromPaid. */
function readPaid(value: unknown, aliases: Map<string,string>): Record<string,number> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new InputError('Enter what each person already paid as amounts for group members.');
  const paid=Object.entries(value).map(([id,amount]) => [aliases.get(id) ?? id,amount]);
  if (new Set(paid.map(([id]) => id)).size!==paid.length) throw new InputError('List each person once.');
  return Object.fromEntries(paid);
}

/**
 * POST /v1/entries/:id/handled {handled, paid?} marks or reopens an expense.
 * POST /v1/entries/:id/handled-baseline {paid} | {clear:true} changes what people already paid on a handled one.
 * Either accepts preview:true, which saves nothing and returns the entry, each person's progress and the balance changes.
 */
export async function handledRoute(request: Request, env: Env, actor: string) {
  const match = new URL(request.url).pathname.match(/^\/v1\/entries\/([\w-]+)\/(handled|handled-baseline)$/);
  if (!match || request.method !== 'POST') return null;
  const id=match[1], revising=match[2]==='handled-baseline';
  const b=await body(request);
  const clear=b.clear===true, hasPaid=b.paid!==undefined;
  if (revising ? clear===hasPaid : typeof b.handled!=='boolean')
    throw new InputError(revising ? 'Supply what each person already paid, or clear it, not both.' : 'Choose whether the expense was already handled.');
  const handled=revising || b.handled===true;
  if (!revising && (clear || (hasPaid && !handled))) throw new InputError('Supply amounts already paid only when marking an expense handled.');
  const row=await env.DB.prepare(`SELECT e.payload,e.group_id AS groupID ${activeExpense}`).bind(actor,id).first<{payload:string;groupID:string}>();
  if (!row) throw new HTTPError(404,'Expense unavailable.');
  const entry=JSON.parse(row.payload) as Entry;
  if (entry.combinedCount) throw new HTTPError(409,'Split this expense back into its originals first.');
  if (entry.kind!=='expense') throw new InputError('Only expenses can be marked as already handled.');
  if (revising && !entry.handled) throw new HTTPError(409,'Mark this expense as handled first.');
  if (Boolean(entry.handled)===handled && !hasPaid && !clear) return json({ok:true});
  if (handled && !await env.DB.prepare(`SELECT 1 FROM entries WHERE id=? AND ${noHandledAmounts}`).bind(id).first())
    throw new HTTPError(409,'This expense has individual handled amounts. Review those reports first.');
  const ids=(await env.DB.prepare('SELECT id FROM members WHERE group_id=?').bind(row.groupID).all<{id:string}>()).results.map(m=>m.id);
  const aliases=await groupAliases(env.DB,row.groupID);
  // Keep the stored entry in canonical key order so normal edit retries still match.
  const validated=validateEntry({...entry,handled},ids,entry.bill);
  let updated=validated;
  if (hasPaid) {
    const resolved=resolveEntry(validated,aliases);
    const baseline=baselineFromPaid(resolved,readPaid(b.paid,aliases),ids);
    // Paying exactly the current shares is what a handled expense without a baseline already means.
    if (JSON.stringify(baseline)!==JSON.stringify(expenseObligations(resolved,true))) updated={...validated,handledBaseline:baseline};
  } else if (!clear) updated=carryBaseline(entry,validated,ids);
  const payload=JSON.stringify(updated);
  if (b.preview===true) {
    const after=resolveEntry(updated,aliases);
    return json({entry:after,progress:handledProgress(after) ?? [],
      balanceChanges:entryBalanceDelta([resolveEntry(entry,aliases)],[after],after.exchange?.target ?? after.currency)});
  }
  if (payload===row.payload) return json({ok:true});
  const saved=await env.DB.prepare(`UPDATE entries SET payload=? WHERE id=? AND payload=?
    AND id NOT IN (SELECT entry_id FROM deleted_entries) AND ${noOpenDispute}
    AND ${activeGroupMember} AND (${handled ? noHandledAmounts : '1'})`).bind(payload,id,row.payload,row.groupID,actor).run();
  if (!saved.meta.changes) throw new HTTPError(409,'This expense changed. Refresh and try again.');
  if (updated.handled && !entry.handled) await notifyHandled(env,updated,actor);
  return json({ok:true});
}
