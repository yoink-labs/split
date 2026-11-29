import { entryPayers, type Expense, type Group } from "./data";

export const groupPerspectiveParam = "viewAs";

export function groupPerspectiveMembers(group: Group, entries: Expense[]) {
  return group.members.filter((member) => !member.removed || entries.some((entry) =>
    entry.splits.some((split) => split.memberID === member.id) ||
    entryPayers(entry).some((payer) => payer.memberID === member.id)));
}
