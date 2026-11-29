import { HTTPError, json } from './http';
import type { Entry } from './ledger';

type Decision = 'approve' | 'decline';
type Status = 'pending' | 'approved' | 'declined' | 'cancelled';
const decisions: Record<Decision, Status> = { approve: 'approved', decline: 'declined' };

export async function recordSettlement(db: D1Database, entry: Entry, user: string) {
  const payload = JSON.stringify(entry);
  const reportedAt = new Date().toISOString();
  const recipient = entry.splits[0].memberID;
  // The report and its ledger entry commit together via the database trigger.
  await db.prepare(`INSERT INTO settlement_requests(id,group_id,author,payer_id,recipient_id,payload,created_at,status)
    SELECT ?,payer.group_id,?,payer.id,recipient.id,?,?,'pending'
    FROM members payer JOIN members recipient ON recipient.group_id=payer.group_id
    WHERE payer.id=? AND payer.group_id=? AND payer.removed_at IS NULL
      AND recipient.id=? AND recipient.removed_at IS NULL
      AND EXISTS (SELECT 1 FROM members reporter WHERE reporter.group_id=payer.group_id
                  AND reporter.user_id=? AND reporter.removed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM member_aliases WHERE member_id IN (payer.id,recipient.id))
      AND NOT EXISTS (SELECT 1 FROM entries WHERE id=?)
    ON CONFLICT(id) DO NOTHING`)
    .bind(entry.id,user,payload,reportedAt,entry.paidBy,entry.groupID,recipient,user,entry.id).run();
  const saved = await db.prepare('SELECT author,payload,status FROM settlement_requests WHERE id=? AND group_id=?')
    .bind(entry.id,entry.groupID).first<{author:string;payload:string;status:Status}>();
  if (saved?.author === user && saved.payload === payload) return json({ok:true,status:saved.status});
  if (saved) throw new HTTPError(409,'An entry already uses this ID.');
  const existing = await db.prepare('SELECT author,payload FROM entries WHERE id=? AND group_id=?')
    .bind(entry.id,entry.groupID).first<{author:string;payload:string}>();
  if (existing?.author === user && existing.payload === payload) return json({ok:true,status:'approved'});
  if (existing) throw new HTTPError(409,'An entry already uses this ID.');
  throw new HTTPError(403,'Choose two active group members for this payment.');
}

export async function respondToSettlement(db: D1Database, id: string, action: Decision, user: string, group: string | null) {
  const status = decisions[action];
  const scope = `FROM settlement_requests s
    JOIN members viewer ON viewer.group_id=s.group_id AND viewer.user_id=? AND viewer.removed_at IS NULL
    LEFT JOIN member_aliases alias ON alias.member_id=s.recipient_id
    WHERE s.id=? AND (? IS NULL OR s.group_id=?) AND COALESCE(alias.canonical_id,s.recipient_id)=viewer.id`;
  // The first decision wins. A denial tombstones the entry in this same write.
  await db.prepare(`UPDATE settlement_requests SET status=?
    WHERE id IN (SELECT s.id ${scope} AND s.status='pending')`).bind(status,user,id,group,group).run();
  const result = await db.prepare(`SELECT s.status ${scope}`).bind(user,id,group,group).first<Status>('status');
  if (!result) throw new HTTPError(403,'Only the linked payment recipient can confirm or deny receipt.');
  if (result !== status) throw new HTTPError(409,'This payment report has already been resolved.');
  return json({ok:true,status:result});
}
