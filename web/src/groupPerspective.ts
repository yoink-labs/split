import { analyze, type CategoryTotal } from "./analytics";
import {
  balances,
  entryPayers,
  groupTransfers,
  moneyCompact,
  settlementEntry,
  type Expense,
  type Group,
  type Person,
} from "./data";
import { memberBalances } from "./homeMoney";

export const groupPerspectiveParam = "viewAs";

export interface PerspectiveTransfer {
  from: string;
  to: string;
  amount: number;
  currency: string;
}

export interface MemberPerspectiveSummary {
  member: Person;
  paid: number;
  share: number;
  estimated: boolean;
  excluded: number;
  pricedCount: number;
  entryCount: number;
  balances: Record<string, number>;
  owes: PerspectiveTransfer[];
  owedBy: PerspectiveTransfer[];
  categories: CategoryTotal[];
}

export function groupPerspectiveMembers(group: Group, entries: Expense[]) {
  return group.members.filter((member) => !member.removed || entries.some((entry) =>
    entry.splits.some((split) => split.memberID === member.id) ||
    entryPayers(entry).some((payer) => payer.memberID === member.id)));
}

export function groupSuggestedTransfers(group: Group, entries: Expense[]): PerspectiveTransfer[] {
  const converted = entries.map(settlementEntry);
  const codes = [...new Set([group.currency, ...converted.map((entry) => entry.currency)])];
  return codes.flatMap((currency) =>
    groupTransfers(group, balances(converted, currency)).map((transfer) => ({ ...transfer, currency })),
  );
}

export function buildMemberPerspective(
  group: Group,
  entries: Expense[],
  member: Person,
  project: (entry: Expense) => Expense | null,
  home: string,
  suggestions?: PerspectiveTransfer[],
): MemberPerspectiveSummary {
  const report = analyze(entries, project, home, { memberID: member.id, group }, [member.id]);
  const person = report.people[0];
  const transfers = suggestions ?? groupSuggestedTransfers(group, entries);
  return {
    member,
    paid: person?.paid ?? 0,
    share: person?.share ?? 0,
    estimated: report.estimated,
    excluded: report.excluded,
    pricedCount: report.priced.length,
    entryCount: report.rows.length,
    balances: memberBalances(entries, member.id),
    owes: transfers.filter((transfer) => transfer.from === member.id),
    owedBy: transfers.filter((transfer) => transfer.to === member.id),
    categories: report.categories,
  };
}

export function memberEntryShareNote(entry: Expense, member: Person, isMe: boolean): string | null {
  if (entry.kind === "settlement") return null;
  const paid = entryPayers(entry).reduce((sum, part) => sum + (part.memberID === member.id ? part.amount : 0), 0);
  const share = entry.splits.reduce((sum, part) => sum + (part.memberID === member.id ? part.amount : 0), 0);
  if (paid === 0 && share === 0) return null;
  const fmt = (cents: number) => moneyCompact(cents, entry.currency);
  // The view-as card already names the member, so rows stay short.
  const refund = entry.kind === "refund";
  const paidWord = refund ? (isMe ? "You received" : "Received") : (isMe ? "You paid" : "Paid");
  const shareWord = refund ? "credit" : "share";
  const ownShare = isMe ? `your ${shareWord}` : shareWord;
  if (paid > 0 && share > 0) return `${paidWord} ${fmt(paid)} · ${ownShare} ${fmt(share)}`;
  if (paid > 0) return refund ? `${paidWord} ${fmt(paid)}` : `${paidWord} ${fmt(paid)} · not in split`;
  return `${ownShare[0].toUpperCase()}${ownShare.slice(1)} ${fmt(share)}`;
}
