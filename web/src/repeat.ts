import type { PickOption } from "./picker";
import type { Expense } from "./data";

/** Cadences accepted by POST /v1/groups/:id/repeat, in iOS display order. */
export const REPEAT_CADENCES: PickOption[] = [
  { value: "off", label: "Off" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

/** Only ordinary editable expenses can be scheduled, matching the Worker and iOS. */
export function canRepeat(entry: Expense): boolean {
  return Boolean(
    entry.editable &&
    entry.kind === "expense" &&
    !entry.bill &&
    !entry.exchange &&
    !entry.spread &&
    !entry.combinedCount,
  );
}

export const cadenceLabel = (recurrence?: string | null) =>
  REPEAT_CADENCES.find((option) => option.value === (recurrence ?? "off"))?.label ?? "Off";
