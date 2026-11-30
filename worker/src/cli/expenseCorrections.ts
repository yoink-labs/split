import { historyDatabase, type RevisionCheck } from '../history';
import { HTTPError } from '../http';

export async function processReceipt(env:Env,user:string,group:string,expense:string) {
  const db=historyDatabase(env.DB,{actor:user,action:'process',reason:null});
  const eligible=`FROM entries WHERE id=? AND group_id=?
    AND json_extract(payload,'$.kind')='expense' AND id NOT IN (SELECT entry_id FROM deleted_entries)
    AND EXISTS (SELECT 1 FROM members WHERE group_id=? AND user_id=? AND removed_at IS NULL)`;
  const scope=[expense,group,group,user];
  const saved=await db.prepare(`INSERT INTO processed_receipts(entry_id,actor) SELECT id,? ${eligible}
    ON CONFLICT(entry_id) DO NOTHING`).bind(user,...scope).run();
  if (!saved.meta.changes && !await db.prepare(`SELECT 1 ${eligible}`).bind(...scope).first()) throw new HTTPError(404,'Expense unavailable.');
}

export async function reverseHandledAmount(env:Env,user:string,group:string,expense:string,report:string,check:RevisionCheck) {
  const db=historyDatabase(env.DB,{actor:user,action:'undo-handle-amount',reason:null},check);
  const result=await db.prepare(`INSERT INTO handled_amount_reversals(report_id,actor)
    SELECT h.id,? FROM expense_handled_amounts h JOIN entries e ON e.id=h.entry_id
    JOIN members m ON m.group_id=e.group_id AND m.user_id=? AND m.removed_at IS NULL
    WHERE h.id=? AND e.id=? AND e.group_id=? AND h.decision IS NOT 'decline'
    AND e.id NOT IN (SELECT entry_id FROM deleted_entries)
    AND (h.actor=? OR m.id=COALESCE((SELECT canonical_id FROM member_aliases WHERE member_id=h.creditor),h.creditor))
    ON CONFLICT DO NOTHING`).bind(user,user,report,expense,group,user).run();
  if (!result.meta.changes) throw new HTTPError(409,'Review a fresh preview before confirming.');
}
