import { describe, expect, it } from "vitest";
import { analyze, autoGranularity, bucketKey, bucketRange, drillRows, percents } from "../../web/src/analytics";
import { dailySeries, filterDailyCategories } from "../../web/src/dailySeries";
import { personalLedger } from "../../web/src/homeDashboardData";
import { settlementEntry, type Expense, type Group } from "../../web/src/data";

const expense = (id: string, day: string, amount: number, splits: [string, number][], extra: Partial<Expense> = {}): Expense => ({
  id, groupID: "g", title: id, amount, currency: "USD", paidBy: splits[0][0],
  splits: splits.map(([memberID, value]) => ({ memberID, amount: value })),
  kind: "expense", splitMode: "exact", createdAt: day + "T12:00:00Z", editable: true, ...extra,
});

// A fixed 1 EUR = 1.10 USD conversion, allocated in whole cents like projectHomeEntry.
const project = (entry: Expense): Expense | null => {
  if (entry.currency === "USD") return entry;
  if (entry.currency !== "EUR") return null;
  return {
    ...entry,
    ...settlementEntry({
      ...entry,
      exchange: { target: "USD", rateE8: 110_000_000, date: entry.createdAt.slice(0, 10), source: "Manual" },
    }),
  };
};

const entries = [
  expense("dinner", "2026-03-02", 9001, [["a", 3001], ["b", 3000], ["c", 3000]], { category: "Dining" }),
  expense("rent", "2026-03-01", 300000, [["b", 150000], ["c", 150000]], { category: "Rent & Utilities" }),
  expense("hotel", "2026-04-15", 20000, [["a", 10000], ["c", 10000]], { category: "Lodging", currency: "EUR" }),
  expense("taxi", "2026-04-16", 5000, [["a", 2500], ["b", 2500]], { category: "Transport", currency: "ARS" }),
  { ...expense("payback", "2026-04-20", 4000, [["b", 4000]]), kind: "settlement" as const },
];

describe("web analytics", () => {
  it("reconciles personal balances and spending across active viewer seats", () => {
    const groups: Group[] = ["home", "trip", "removed"].map((id) => ({
      id, name: id, currency: "USD", kind: "trip",
      members: [
        { id: id + "-me", name: "Me", userID: "viewer", removed: id === "removed" },
        { id: id + "-other", name: "Jordan", userID: "friend" },
      ],
    }));
    const ledger = personalLedger(groups, [
      expense("paid", "2026-04-01", 401, [["home-me", 200], ["home-other", 201]], { groupID: "home" }),
      expense("shared", "2026-04-02", 301, [["trip-other", 151], ["trip-me", 150]], { groupID: "trip", currency: "EUR" }),
      expense("unrelated", "2026-04-03", 100, [["trip-other", 100]], { groupID: "trip", currency: "EUR" }),
      expense("inaccessible", "2026-04-04", 175, [["removed-me", 75], ["removed-other", 100]], { groupID: "removed" }),
    ], "viewer");

    expect(ledger.summaries.map(({ group }) => group.id)).toEqual(["home", "trip"]);
    expect([...ledger.totals]).toEqual([["USD", { owed: 201, owe: 0 }], ["EUR", { owed: 0, owe: 150 }]]);
    expect([...ledger.people.get("account:friend")!.net]).toEqual([["USD", 201], ["EUR", -150]]);
    expect(ledger.transactions.map(({ entry }) => entry.id)).toEqual(["shared", "paid"]);

    const report = analyze(ledger.transactions.map(({ entry }) => entry), project, "USD", { memberByGroup: ledger.seats }, [], "week");
    expect(report.total).toBe(365);
    expect(report.people[0]).toMatchObject({ paid: 401, share: 365, net: 36 });
    expect(report.buckets.reduce((sum, bucket) => sum + bucket.amount, 0)).toBe(365);
  });

  it("rounds percentages to whole numbers that add up to exactly 100", () => {
    expect(percents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percents([9001, 300000, 22000]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(percents([0, 0])).toEqual([0, 0]);
  });

  it("buckets days, Monday weeks and months, and fills gaps", () => {
    expect(bucketKey("2026-04-16", "week")).toBe("2026-04-13");
    expect(bucketKey("2026-04-13", "week")).toBe("2026-04-13");
    expect(bucketKey("2026-04-16", "month")).toBe("2026-04");
    expect(bucketRange("2025-11-20", "2026-02-03", "month")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(bucketRange("2026-04-01", "2026-04-03", "day")).toEqual(["2026-04-01", "2026-04-02", "2026-04-03"]);
    expect(autoGranularity("2026-04-01", "2026-04-30")).toBe("day");
    expect(autoGranularity("2026-01-01", "2026-04-30")).toBe("week");
    expect(autoGranularity("2025-01-01", "2026-04-30")).toBe("month");
  });

  it("totals home-currency spend in integer cents and leaves unpriced expenses out of home charts", () => {
    const result = analyze(entries, project, "USD", {}, ["a", "b", "c"]);
    expect(result.rows).toHaveLength(4); // the settlement is not spending
    expect(result.excluded).toBe(1); // ARS has no rate
    expect(result.total).toBe(9001 + 300000 + 22000);
    expect(Number.isInteger(result.total)).toBe(true);
    expect(result.buckets.reduce((sum, b) => sum + b.amount, 0)).toBe(result.total);
    expect(result.categories.map((c) => c.id)).toEqual(["Rent & Utilities", "Lodging", "Dining"]);
    expect(result.categories.reduce((sum, c) => sum + c.percent, 0)).toBe(100);
    const people = Object.fromEntries(result.people.map((p) => [p.memberID, p]));
    expect(people.a).toMatchObject({ paid: 9001 + 22000, share: 3001 + 11000 });
    expect(people.b).toMatchObject({ paid: 300000, share: 3000 + 150000 });
    expect(result.people.reduce((sum, p) => sum + p.net, 0)).toBe(0);
    const currencies = Object.fromEntries(result.currencies.map((c) => [c.currency, c]));
    expect(currencies.EUR).toMatchObject({ original: 20000, home: 22000, count: 1 });
    expect(currencies.ARS).toMatchObject({ original: 5000, home: null, count: 1 });
  });

  it("filters by date range and measures a member by their share", () => {
    const april = analyze(entries, project, "USD", { from: "2026-04-01", to: "2026-04-30" }, ["a", "b", "c"]);
    expect(april.rows.map((r) => r.entry.id)).toEqual(["hotel", "taxi"]);
    expect(april.granularity).toBe("day");
    expect(april.buckets).toHaveLength(30);

    const b = analyze(entries, project, "USD", { memberID: "b" }, ["a", "b", "c"]);
    expect(b.rows.map((r) => r.entry.id).sort()).toEqual(["dinner", "rent", "taxi"]);
    expect(b.total).toBe(3000 + 150000);
  });

  it("keeps paid-only entries and signed category shares in a weekly perspective", () => {
    const payerOnly = expense("tickets", "2026-03-08", 2001, [["b", 2001]], { category: "Activities", paidBy: "a" });
    const refund = expense("refund", "2026-03-03", 501, [["a", 501]], { category: "Transport", kind: "refund" });
    const result = analyze([...entries, payerOnly, refund], project, "USD", { memberID: "a" }, ["a", "b", "c"], "week");
    expect(result.total).toBe(13500);
    expect(result.people).toMatchObject([{ memberID: "a", paid: 32501, share: 13500 }]);
    const week = result.buckets[0];
    expect(week).toMatchObject({ key: "2026-03-02", amount: 2500 });
    expect(Object.fromEntries(week.parts)).toEqual({ Dining: 3001, Activities: 0, Transport: -501 });
    expect(drillRows(result, { kind: "bucket", key: week.key }).map((row) => row.entry.id)).toEqual(["dinner", "tickets", "refund"]);
  });

  it("drills from a chart segment to exactly the matching expenses", () => {
    const result = analyze(entries, project, "USD", {}, ["a", "b", "c"], "month");
    expect(drillRows(result, { kind: "bucket", key: "2026-03" }).map((r) => r.entry.id).sort()).toEqual(["dinner", "rent"]);
    expect(drillRows(result, { kind: "category", id: "Lodging" }).map((r) => r.entry.id)).toEqual(["hotel"]);
    expect(drillRows(result, { kind: "currency", currency: "ARS" }).map((r) => r.entry.id)).toEqual(["taxi"]);
    expect(drillRows(result, { kind: "person", memberID: "a" }).map((r) => r.entry.id).sort()).toEqual(["dinner", "hotel"]);
    expect(drillRows(result, null)).toHaveLength(4);
  });
});


it("adds individual nightly cents once per expense, day and original currency", () => {
  const hotel = expense("hotel", "2026-01-28", 1001, [["a", 601], ["b", 400]], {
    category: "Lodging", spread: { start: "2026-01-31", end: "2026-02-03" },
    splits: [{ memberID: "a", amount: 601, nights: 3 }, { memberID: "b", amount: 400, nights: 2,
      stay: { start: "2026-02-01", end: "2026-02-03" } }],
  });
  const records = [hotel, expense("refund", "2026-02-01", 25, [["b", 25]], { kind: "refund" }),
    expense("cafe", "2026-02-01", 53, [["b", 53]], { currency: "EUR" }),
    expense("payment", "2026-02-01", 100, [["a", 100]], { kind: "settlement" })];
  const group = dailySeries(records, "", "", "");
  const day = group.get("USD")!.get("2026-02-01")!;
  expect(day.amount).toBe(375);
  expect(day.items).toEqual([expect.objectContaining({ id: "hotel", amount: 400, category: "Lodging" }),
    expect.objectContaining({ id: "refund", amount: -25 })]);
  expect([...group.get("USD")!.values()].reduce((sum, item) => sum + item.amount, 0)).toBe(976);
  expect(group.get("EUR")!.get("2026-02-01")!.amount).toBe(53);
  const personal = dailySeries(records, "b", "2026-02-01", "2026-02-01");
  expect([...personal.get("USD")!.values()].map(row => row.amount)).toEqual([175]);
});

it("shows what each person owes by stay night and what each payer paid by expense date", () => {
  const firstNight = "2026-01-31";
  const secondNight = "2026-02-01";
  const thirdNight = "2026-02-02";
  const booked = "2026-01-28";
  const hotel = expense("hotel", booked, 1003, [["a", 602], ["b", 401]], {
    paidBy: "c",
    payers: [{ memberID: "c", amount: 702 }, { memberID: "a", amount: 301 }],
    splitMode: "shares",
    category: "Lodging",
    spread: { start: firstNight, end: "2026-02-03" },
    splits: [
      { memberID: "a", amount: 602, nights: 3 },
      { memberID: "b", amount: 401, nights: 2, stay: { start: secondNight, end: "2026-02-03" } },
    ],
  });
  const dinner = expense("dinner", booked, 53, [["a", 22], ["c", 31]], { paidBy: "b", category: "Dining" });
  const refund = expense("refund", booked, 25, [["b", 25]], { kind: "refund", paidBy: "c", category: "Dining" });
  const settlement = expense("settlement", booked, 350, [["b", 350]], { kind: "settlement", paidBy: "c" });
  const records = [hotel, dinner, refund, settlement];

  const shares = [firstNight, secondNight, thirdNight].map(date => [
    dailySeries(records, "a", date, date).get("USD")?.get(date)?.amount,
    dailySeries(records, "b", date, date).get("USD")?.get(date)?.amount,
  ]);
  expect(shares).toEqual([[201, undefined], [201, 201], [200, 200]]);
  expect(shares.reduce((sum, pair) => sum + (pair[0] ?? 0) + (pair[1] ?? 0), 0)).toBe(hotel.amount);
  expect(dailySeries(records, "c", firstNight, thirdNight).size).toBe(0);
  expect(dailySeries(records, "c", firstNight, thirdNight, "paid").size).toBe(0);

  const paid = (id: string) => dailySeries(records, id, "", "", "paid").get("USD")!;
  expect([...paid("a").keys()]).toEqual([booked]);
  expect(paid("a").get(booked)?.amount).toBe(301);
  expect(paid("b").get(booked)?.amount).toBe(53);
  const paidByC = paid("c").get(booked)!;
  expect(paidByC).toMatchObject({ amount: 677, items: [
    { id: "hotel", amount: 702, category: "Lodging" },
    { id: "refund", amount: -25, category: "Dining" },
  ] });
  const filtered = filterDailyCategories([paidByC], new Set(["Dining"]));
  expect(filtered.totals).toEqual(new Map([["Lodging", 702], ["Dining", -25]]));
  expect(filtered.days[0]).toMatchObject({
    amount: 702, segments: [{ id: "Lodging", amount: 702 }], items: [{ id: "hotel", amount: 702 }],
  });
});

it("stacks category cents on both sides of zero and filters totals and drill-down together", () => {
  const source = [{ date: "2026-02-01", amount: 440, items: [
    { id: "hotel", title: "Room", category: "Lodging", amount: 401 },
    { id: "food", title: "Breakfast", category: "Food", amount: 60 },
    { id: "meal", title: "Lunch", category: "Dining", amount: 4 },
    { id: "refund", title: "Taxi refund", category: "Transport", amount: -25 },
  ] }];
  const all = filterDailyCategories(source, new Set());
  expect(all.categories).toEqual(["Dining", "Lodging", "Transport"]);
  expect(all.totals).toEqual(new Map([["Lodging", 401], ["Dining", 64], ["Transport", -25]]));
  expect(all.days[0]).toMatchObject({ amount: 440, positive: 465, negative: -25, segments: [
    { id: "Dining", amount: 64, top: 64 }, { id: "Lodging", amount: 401, top: 465 }, { id: "Transport", amount: -25, top: 0 },
  ] });
  const filtered = filterDailyCategories(source, new Set(["Lodging", "Dining"]));
  expect(filtered.categories).toEqual(all.categories);
  expect(filtered.totals).toEqual(all.totals);
  expect(filtered.days[0]).toMatchObject({ amount: -25, positive: 0, negative: -25, items: [source[0].items[3]] });
  expect(filterDailyCategories(source, new Set(all.categories)).days[0]).toMatchObject({ amount: 0, segments: [], items: [] });
});
