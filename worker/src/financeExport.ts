import { settlementEntry } from './exchange';
import { entryPayers, entrySign, type Entry } from './ledger';
import { viewerAmounts } from './receipts';

export function spendingDetails(entry: Entry, viewer: string, original?: Entry) {
  const exchange = entry.exchange;
  const converted = exchange ? settlementEntry(entry) : null;
  const { paid, share } = viewerAmounts(entry, viewer);
  const spendCategory = original?.category ?? entry.category ?? null;
  return {
    viewerMemberID: viewer,
    paid,
    share,
    payers: entryPayers(entry),
    spendCategory,
    signedShare: entrySign(entry) * share || 0,
    refundOf: entry.refundOf ?? null,
    refundItems: entry.refundItems ?? [],
    conversion: converted && {
      currency: converted.currency, total: converted.amount,
      provenance: exchange?.statementAmount === undefined ? 'recorded_rate' : 'recorded_statement',
      ...viewerAmounts(converted, viewer), payers: entryPayers(converted), splits: converted.splits,
    },
    cardAmount: exchange?.statementAmount === undefined ? null : {
      amount: exchange.statementAmount, currency: exchange.target,
      provenance: 'recorded_statement' as const,
    },
  };
}

type ReportStatus = 'pending' | 'approved' | 'declined' | 'cancelled' | 'settled';
interface Report {
  payload: string;
  status: ReportStatus;
  reportedAt: string;
  reporterMemberID: string | null;
  fromMemberID: string;
  toMemberID: string;
  effective: number;
}

function payment(entry: Entry, report?: Report) {
  const converted = entry.exchange ? settlementEntry(entry) : null;
  return {
    id: entry.id, groupID: entry.groupID, kind: 'settlement' as const,
    date: entry.createdAt, amount: entry.amount, currency: entry.currency,
    fromMemberID: report?.fromMemberID ?? entry.paidBy,
    toMemberID: report?.toMemberID ?? entry.splits[0].memberID,
    exchange: entry.exchange ?? null,
    conversion: converted && { amount: converted.amount, currency: converted.currency },
    status: report?.status ?? 'settled',
    reportedAt: report?.reportedAt ?? null,
    reporterMemberID: report?.reporterMemberID ?? null,
    effective: report ? Boolean(report.effective) : true,
    allocationType: 'group_balance' as const,
    expenseAllocations: [],
  };
}

// Reports outlive their effective ledger entry. Read status and balance effect
// together so a denial cannot appear as a confirmed or still effective payment.
export async function exportSettlements(db: D1Database, user: string, entries: Entry[], groupID?: string) {
  const { results } = await db.prepare(`SELECT s.payload,s.created_at AS reportedAt,
    CASE WHEN s.status='approved' AND NOT EXISTS (
      SELECT 1 FROM change_history h WHERE h.group_id=s.group_id AND h.expense=s.id
        AND h.type='settlement' AND h.action='approve'
    ) THEN 'settled' ELSE s.status END AS status,
    reporter.id AS reporterMemberID,
    COALESCE(payer.canonical_id,s.payer_id) AS fromMemberID,
    COALESCE(recipient.canonical_id,s.recipient_id) AS toMemberID,
    EXISTS (SELECT 1 FROM entries e WHERE e.id=s.id AND e.group_id=s.group_id
      AND NOT EXISTS (SELECT 1 FROM deleted_entries d WHERE d.entry_id=e.id)) AS effective
    FROM settlement_requests s
    JOIN members viewer ON viewer.group_id=s.group_id AND viewer.user_id=?
    LEFT JOIN members reporter ON reporter.group_id=s.group_id AND reporter.user_id=s.author
    LEFT JOIN member_aliases payer ON payer.member_id=s.payer_id
    LEFT JOIN member_aliases recipient ON recipient.member_id=s.recipient_id
    WHERE (? IS NULL OR s.group_id=?)`)
    .bind(user, groupID ?? null, groupID ?? null).all<Report>();
  const reported = new Map(results.map(report => {
    const entry = JSON.parse(report.payload) as Entry;
    return [entry.id, payment(entry, report)] as const;
  }));
  for (const entry of entries) {
    if (entry.kind === 'settlement' && !reported.has(entry.id)) reported.set(entry.id, payment(entry));
  }
  return [...reported.values()];
}
