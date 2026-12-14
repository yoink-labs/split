import { HTTPError, json, optionalDay, observeBody } from './http';
import { InputError, validID } from './ledger';
import { groupAliases } from './refunds';

type Context = { actor: string | null; action: string; reason: string | null };

// D1 batches are atomic and serialized. The trigger context exists only inside
// the batch that owns it, including writes made by existing SQLite triggers.
export type RevisionCheck = { group: string; version: number };
export const reviewedRequests = new WeakMap<Request, RevisionCheck>();

export function historyDatabase(db: D1Database, context: Context | null, check?: RevisionCheck): D1Database {
  const prepared = new WeakMap<D1PreparedStatement, { statement: D1PreparedStatement; write: boolean }>();
  const batch = async <T>(statements: D1PreparedStatement[]) => {
    const resolved = statements.map(s => prepared.get(s) ?? { statement: s, write: true });
    const sql = resolved.map(s => s.statement);
    if (!resolved.some(s => s.write)) return db.batch<T>(sql);
    const guard = check ? [db.prepare('INSERT INTO cli_revision_check(group_id,version) VALUES (?,?)')
      .bind(check.group,check.version)] : [];
    const results = await db.batch<T>([
      ...guard,
      ...(context ? [db.prepare('INSERT INTO history_context(id,actor,action,reason) VALUES (1,?,?,?)')
        .bind(context.actor, context.action, context.reason)] : []),
      ...sql,
      ...(context ? [db.prepare('DELETE FROM history_context WHERE id=1')] : []),
    ]).catch(error => {
      if (String(error).includes('stale CLI revision')) throw new HTTPError(409,'Review a fresh preview before confirming.');
      throw error;
    });
    const writes=results.slice(guard.length + (context ? 1 : 0),context ? -1 : undefined);
    if (writes.some(result=>result.meta.changes)) check=undefined;
    return writes;
  };
  function wrap(statement: D1PreparedStatement, write: boolean): D1PreparedStatement {
    const proxy = new Proxy(statement, {
      get(target, key) {
        if (key === 'bind') return (...values: unknown[]) => wrap(target.bind(...values), write);
        if (write && (key === 'run' || key === 'all')) return async () => (await batch([proxy]))[0];
        if (write && key === 'first') return async (column?: string) => {
          const row = (await batch<Record<string, unknown>>([proxy]))[0].results[0];
          return column === undefined ? row ?? null : row?.[column] ?? null;
        };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    prepared.set(proxy, { statement, write });
    return proxy;
  }
  return new Proxy(db, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => wrap(target.prepare(sql), !/^\s*SELECT\b/i.test(sql));
      if (key === 'batch') return batch;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export function historyEnv(request: Request, env: Env, actor: string): Env {
  const path = new URL(request.url).pathname;
  const method = request.method;
  const context: Context = { actor, action: path.split('/').at(-1) ?? '', reason: null };
  if (method !== 'GET' && method !== 'HEAD') observeBody(request, value => {
    if (value.reason == null) return;
    if (typeof value.reason !== 'string' || value.reason.length > 500)
      throw new InputError('Use up to 500 characters for the reason.');
    context.reason = value.reason.trim() || null;
  });
  return { ...env, DB: historyDatabase(env.DB, context, reviewedRequests.get(request)) };
}

type HistoryRow = {
  id: number; actor: string | null; member: string | null; actorName: string | null;
  timestamp: string; type: string; entity: string; expense: string | null; action: string;
  title: string | null; reason: string | null; previous: string | null; current: string | null;
  creator: number;
};

function fieldsOf(payload: string | null): Record<string, unknown> {
  if (payload === null) return {};
  const fields = JSON.parse(payload);
  if (fields.kind && fields.splits) {
    delete fields.id;
    delete fields.groupID;
    delete fields.kind;
    const splits = fields.splits as { memberID: string; nights?: number }[];
    fields.participants = splits.map(split => split.memberID);
    if (splits.some(split => split.nights !== undefined)) fields.splitMode = 'nights';
    fields.chargedAmount = fields.exchange?.statementAmount ?? null;
    fields.chargedCurrency = fields.chargedAmount === null ? null : fields.exchange?.target;
  }
  return fields;
}

export async function readHistory(db: D1Database, group: string, user: string, query: URLSearchParams) {
  // A reversal also triggers a deletion tombstone. Show the decision once,
  // even across page boundaries, while retaining both raw audit records.
  const where = ['group_id=?', `NOT (type='settlement' AND action='delete' AND EXISTS (
    SELECT 1 FROM settlement_requests s WHERE s.id=change_history.entity
      AND s.group_id=change_history.group_id AND s.status='declined'))`];
  const args: unknown[] = [group];
  for (const key of ['expense', 'member', 'type'] as const) {
    const value = query.get(key);
    if (value === null) continue;
    if (key === 'type' ? !['expense','refund','credit','settlement','receipt','member','group'].includes(value) : !validID(value)) throw new InputError('Invalid history filter.');
    if (key === 'member') {
      where.push(`(member=? OR (member IS NULL AND actor=(SELECT user_id FROM members
        WHERE id=? AND group_id=change_history.group_id)))`);
      args.push(value,value);
      continue;
    }
    where.push(key === 'type' && value === 'receipt'
      ? "(type=? OR (type='expense' AND (action='receipt-people' OR json_extract(previous,'$.bill') IS NOT json_extract(current,'$.bill'))))"
      // A linked refund is filed under its original expense; its own ID is the entity.
      : key === 'expense' ? '(expense=? OR entity=?)' : key + '=?');
    args.push(value);
    if (key === 'expense') args.push(value);
  }
  const from = optionalDay(query.get('from'), 'start date');
  const to = optionalDay(query.get('to'), 'end date');
  if (from && to && from > to) throw new InputError('End date must be on or after the start date.');
  if (from) { where.push('timestamp>=?'); args.push(from); }
  if (to) { where.push('timestamp<?'); args.push(to + 'T24:00:00'); }
  // Viewer clients convert their civil days to UTC bounds. The original
  // from/to filters retain their UTC-day semantics for existing API callers.
  const instant = (key: string) => {
    const value = query.get(key);
    if (value === null) return null;
    const date = new Date(value);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
      || !Number.isFinite(+date) || date.toISOString() !== value) throw new InputError('Invalid history time bound.');
    return value;
  };
  const since = instant('since');
  const until = instant('until');
  if (since && until && since > until) throw new InputError('End time must be on or after the start time.');
  if (since) { where.push('timestamp>=?'); args.push(since); }
  if (until) { where.push('timestamp<?'); args.push(until); }
  const cursor = query.get('before');
  if (cursor !== null) {
    if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) throw new InputError('Invalid history cursor.');
    where.push('id<?');
    args.push(Number(cursor));
  }
  const active = 'SELECT 1 FROM members WHERE group_id=? AND user_id=? AND removed_at IS NULL';
  const pageSize = 20;
  const [seat, records] = await db.batch<HistoryRow>([
    db.prepare(active).bind(group,user),
    db.prepare(`SELECT id,actor,COALESCE(member,(SELECT id FROM members WHERE group_id=change_history.group_id AND user_id=actor)) AS member,
      COALESCE(actor_name,(SELECT name FROM members WHERE group_id=change_history.group_id AND user_id=actor)) AS actorName,
      timestamp,type,entity,expense,action,title,reason,previous,current,
      EXISTS (SELECT 1 FROM groups g WHERE g.id=change_history.group_id AND g.creator=change_history.actor) AS creator
      FROM change_history WHERE ${where.join(' AND ')} AND EXISTS (${active}) ORDER BY id DESC LIMIT ${pageSize + 1}`)
      .bind(...args, group, user),
  ]);
  if (!seat.results.length) throw new HTTPError(403, 'You are not an active member of this group.');
  const aliases = records.results.some(row => row.type === 'settlement') ? await groupAliases(db,group) : null;
  const resolveSeat = (id: string) => aliases?.get(id) ?? id;
  const events = records.results.slice(0, pageSize).map(({ previous, current, creator, ...event }) => {
    const before = fieldsOf(previous);
    const after = fieldsOf(current);
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const oldBill = before.bill as { closed?: boolean; items?: { id: string; title: string; memberIDs: string[] }[] } | undefined;
    const bill = after.bill as typeof oldBill;
    const oldItems = new Map(oldBill?.items?.map(item => [item.id, item]));
    const receiptChanges = bill?.items?.flatMap(item => {
      const oldItem = oldItems.get(item.id);
      const added = item.memberIDs.filter(id => !oldItem?.memberIDs.includes(id));
      const removed = oldItem?.memberIDs.filter(id => !item.memberIDs.includes(id)) ?? [];
      return added.length || removed.length ? [{ item: item.title, added, removed }] : [];
    }) ?? [];
    const unclaimed = event.action === 'claim' && receiptChanges.some(item => item.removed.length)
      && !receiptChanges.some(item => item.added.length);
    const reopenedByEdit = event.action === 'edit' && oldBill?.closed && bill && !bill.closed;
    const handledChanged = event.type === 'expense' && previous !== null && current !== null && Boolean(before.handled) !== Boolean(after.handled);
    const action = handledChanged ? 'handled' : unclaimed ? 'unclaim' : reopenedByEdit ? 'reopen' : event.action;
    // On approval only the status changes. Keep the route and amount visible
    // even after the payment has been reversed and left the live ledger.
    const payment = current ? after : before;
    const recipient = (payment.participants as string[] | undefined)?.[0];
    const context = event.type === 'settlement' && recipient && typeof payment.paidBy === 'string'
      ? { payment: { from:resolveSeat(payment.paidBy), to:resolveSeat(recipient), amount:payment.amount, creator:Boolean(creator) } } : {};
    return { ...event, ...context, action, receiptChanges, currency: after.currency ?? before.currency ?? null,
      chargedCurrency: after.chargedCurrency ?? before.chargedCurrency ?? null, changes: Object.fromEntries(fields
      .filter(key => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
      .map(key => [key, { before: before[key] ?? null, after: after[key] ?? null }])) };
  });
  return json({ events, next: records.results.length > pageSize ? events.at(-1)!.id : null });
}
