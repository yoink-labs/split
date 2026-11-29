import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false, envFile: false, appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
});
after(() => vite.close());

const { analyticsRows } = await vite.ssrLoadModule("/src/analytics.ts");
const { personalLedger } = await vite.ssrLoadModule("/src/homeDashboardData.ts");
const { projectHomeEntry } = await vite.ssrLoadModule("/src/homeMoney.ts");
const { personalSpendRows, sortSpendRows, spendPortion, spendRange, summarizeSpend, windowedSpend } = await vite.ssrLoadModule("/src/personalSpend.ts");

function group(id, seat, removed = false) {
  return {
    id, name: "Shared name", currency: "USD", kind: "household",
    members: [{ id: seat, userID: "viewer", name: "You", removed }, { id: `${id}-other`, userID: "other", name: "Other" }],
  };
}

function entry(id, groupID, seat, day, overrides = {}) {
  return {
    id, groupID, title: id, createdAt: `${day}T12:00:00Z`, category: "Dining", currency: "USD",
    amount: 101, paidBy: `${groupID}-other`, kind: "expense", splitMode: "exact", editable: true,
    splits: [{ memberID: seat, amount: 51 }, { memberID: `${groupID}-other`, amount: 50 }],
    ...overrides,
  };
}

const groups = [group("a", "alice-a"), group("b", "alice-b"), group("c", "alice-c", true)];
const groupMap = new Map(groups.map(group => [group.id, group]));
const noRates = { published: () => null, rate: () => null };

function spend(entries) {
  const ledger = personalLedger(groups, entries, "viewer");
  const analytics = analyticsRows(ledger.transactions.map(row => row.entry),
    (entry) => projectHomeEntry(entry, "USD", noRates), "USD", { memberByGroup: ledger.seats });
  return personalSpendRows(analytics, ledger.seats, "USD");
}

test("spending reconciles signed share and multiple payers per membership while excluding settlements", () => {
  const rows = spend([
    entry("multi", "a", "alice-a", "2026-06-05", { currency: "EUR", pending: true,
      payers: [{ memberID: "alice-a", amount: 30 }, { memberID: "a-other", amount: 71 }],
      exchange: { target: "USD", rateE8: 150000000, source: "Manual", date: "2026-06-05" } }),
    entry("credit", "b", "alice-b", "2026-06-04", { kind: "refund", paidBy: "alice-b" }),
    entry("payment", "a", "alice-a", "2026-06-03", { kind: "settlement" }),
    entry("removed", "c", "alice-c", "2026-06-02"),
    entry("incorrect-seat", "b", "alice-a", "2026-06-01"),
    entry("paid-only", "b", "alice-b", "2026-06-01", { category: "Transport", paidBy: "alice-b",
      splits: [{ memberID: "b-other", amount: 101 }] }),
  ]);
  assert.deepEqual(rows.map(row => [row.entry.id, row.amount, row.paid, row.original, row.nativePaid, row.converted]), [
    ["multi", 77, 45, 51, 30, true], ["credit", -51, -101, -51, -101, false], ["paid-only", 0, 101, 0, 101, false],
  ]);
  const report = windowedSpend(rows, groupMap, "month", "2026-06-05");
  assert.equal(report.amount, 26);
  assert.equal(report.paid, -56);
  assert.equal(report.pending, 77);
  assert.equal(report.converted, true);
  assert.deepEqual(report.groups.map(group => [group.id, group.name, group.amount]), [
    ["a", "Shared name", 77], ["b", "Shared name", -51],
  ]);
  assert.deepEqual(report.groups[1].children.map(category => [category.id, category.amount]), [["Dining", -51]]);
});

test("missing conversion rates preserve native values and sort after priced amounts", () => {
  const rows = spend([
    entry("missing", "b", "alice-b", "2026-06-05", { currency: "CAD", paidBy: "alice-b" }),
    entry("debit", "a", "alice-a", "2026-06-03"),
    entry("statement", "a", "alice-a", "2026-06-02", { currency: "EUR",
      exchange: { target: "USD", rateE8: 150000000, source: "Statement", date: "2026-06-02", statementAmount: 150 } }),
    entry("credit", "a", "alice-a", "2026-06-01", { kind: "refund" }),
  ]);
  assert.equal(rows[0].amount, null);
  assert.equal(rows[0].original, 51);
  assert.equal(rows[0].paid, null);
  assert.equal(rows[0].nativePaid, 101);
  assert.equal(summarizeSpend([rows[0]]).amount, null);
  assert.equal(rows[2].amount, 76);
  assert.equal(rows[2].converted, true);
  assert.equal(summarizeSpend(rows).amount, 76);
  assert.equal(summarizeSpend(rows).excluded, 1);
  const ids = (sort) => sortSpendRows(rows, sort).map(row => row.entry.id);
  assert.deepEqual(ids("amount_asc"), ["credit", "debit", "statement", "missing"]);
  assert.deepEqual(ids("amount_desc"), ["statement", "debit", "credit", "missing"]);
  assert.deepEqual(ids("date_asc"), ["credit", "statement", "debit", "missing"]);
  assert.deepEqual(ids("date_desc"), ["missing", "debit", "statement", "credit"]);
});

test("both spending windows include their first and last days without accepting future entries", () => {
  const rows = spend(["2026-04-05", "2026-04-06", "2026-05-01", "2026-05-05", "2026-05-06"]
    .map(day => entry(day, "a", "alice-a", day)));
  assert.deepEqual(spendRange("last30", "2024-03-01"), { from: "2024-02-01", to: "2024-03-01" });
  const dates = window => windowedSpend(rows, groupMap, window, "2026-05-05").rows.map(row => row.day);
  assert.deepEqual(dates("month"), ["2026-05-05", "2026-05-01"]);
  assert.deepEqual(dates("last30"), ["2026-05-05", "2026-05-01", "2026-04-06"]);
});

test("Share and Paid use different rows and integer allocations for totals, categories and ordering", () => {
  const rows = spend([
    entry("shared-and-paid", "a", "alice-a", "2026-06-06", { currency: "EUR", category: "Dining",
      payers: [{ memberID: "alice-a", amount: 30 }, { memberID: "a-other", amount: 71 }],
      exchange: { target: "USD", rateE8: 150000000, source: "Manual", date: "2026-06-06" } }),
    entry("share-only", "a", "alice-a", "2026-06-05"),
    entry("paid-only", "b", "alice-b", "2026-06-04", { paidBy: "alice-b", category: "Transport",
      splits: [{ memberID: "b-other", amount: 101 }] }),
    entry("paid-refund", "b", "alice-b", "2026-06-03", { kind: "refund", category: "Transport",
      payers: [{ memberID: "alice-b", amount: 10 }, { memberID: "b-other", amount: 91 }],
      splits: [{ memberID: "b-other", amount: 101 }] }),
    entry("paid-without-rate", "b", "alice-b", "2026-06-02", { currency: "CAD", paidBy: "alice-b",
      splits: [{ memberID: "b-other", amount: 101 }] }),
  ]);
  const share = windowedSpend(rows, groupMap, "month", "2026-06-06", "share");
  const paid = windowedSpend(rows, groupMap, "month", "2026-06-06", "paid");
  assert.deepEqual(share.rows.map(row => row.entry.id), ["shared-and-paid", "share-only"]);
  assert.deepEqual(paid.rows.map(row => row.entry.id), ["shared-and-paid", "paid-only", "paid-refund", "paid-without-rate"]);
  assert.deepEqual([share.amount, paid.amount, share.excluded, paid.excluded], [128, 136, 0, 1]);
  assert.deepEqual(share.categories.map(row => [row.id, row.amount]), [["Dining", 128]]);
  assert.deepEqual(paid.categories.map(row => [row.id, row.amount]), [["Transport", 91], ["Dining", 45]]);
  assert.deepEqual(paid.groups.map(row => [row.id, row.amount]), [["b", 91], ["a", 45]]);
  assert.deepEqual(sortSpendRows(paid.rows, "amount_desc", "paid").map(row => row.entry.id),
    ["paid-only", "shared-and-paid", "paid-refund", "paid-without-rate"]);
  assert.deepEqual(spendPortion(share.rows[0], "share"), { amount: 77, native: 51 });
  assert.deepEqual(spendPortion(paid.rows[0], "paid"), { amount: 45, native: 30 });
  assert.deepEqual(spendPortion(paid.rows[2], "paid"), { amount: -10, native: -10 });
  assert.deepEqual(spendPortion(paid.rows[3], "paid"), { amount: null, native: 101 });
});
