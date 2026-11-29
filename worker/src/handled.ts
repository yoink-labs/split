import { noOpenDispute } from './disputes';
import { body, HTTPError, json } from './http';
import { balances, InputError, type Entry } from './ledger';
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
  if (!saved.meta.changes) throw new HTTPError(409,'This handled report changed. Refresh and try again.');
  return json({ok:true,decision});
}
