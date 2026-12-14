import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false,
  envFile: false,
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
});
after(() => vite.close());

const { filterTransactions, transactionPeople, transactionPosition, transactionTitle } = await vite.ssrLoadModule("/src/transactionFilters.ts");
const { EXPENSE_CATEGORY_NAMES } = await vite.ssrLoadModule("/src/categories.ts");
const { shortDate } = await vite.ssrLoadModule("/src/data.ts");
const { groupPerspectiveMembers } = await vite.ssrLoadModule("/src/groupPerspective.ts");

const group = {
  kind: "trip",
  startDate: "2026-06-04",
  endDate: "2026-06-06",
  members: [
    { id: "h", name: "Harris" },
    { id: "m", name: "Maya Lin" },
    { id: "a", name: "Arul" },
  ],
};

function entry(id, fields = {}) {
  return {
    id, kind: "expense", currency: "USD", amount: 1000, paidBy: "h",
    title: "Cabin", createdAt: "2026-06-05T16:00:00Z",
    splits: [{ memberID: "a", amount: 1000 }],
    ...fields,
  };
}

const entries = [
  entry("hotel", {
    title: "Cabin deposit", category: "Hotels", pending: true, pendingNote: "Awaiting final invoice",
    payers: [{ memberID: "h", amount: 500 }, { memberID: "m", amount: 500 }],
  }),
  entry("hotel-fixed", { category: "Lodging", phase: "pre", handled: true }),
  entry("refund", {
    title: "Deposit returned", kind: "refund", refundOf: "hotel", category: "Lodging", paidBy: "m",
  }),
  entry("credit", { title: "Adjustment", kind: "refund" }),
  entry("payment", {
    title: "Settle-up payment", kind: "settlement", paidBy: "a",
    splits: [{ memberID: "h", amount: 1000 }],
  }),
  entry("open", { bill: { closed: false, items: [{ memberIDs: [] }] }, category: "Drinks" }),
  entry("repeat", { recurrence: "monthly", receiptIDs: ["r"], category: "Museum tickets" }),
];

const ids = (filters, rows = entries) => filterTransactions(group, rows, filters).map(({ id }) => id);

test("category drill links and legacy aliases return the same stable row IDs", () => {
  for (const category of ["Lodging", "Hotels", "lodging"]) {
    assert.deepEqual(ids({ category }), ["hotel", "hotel-fixed", "refund"]);
  }
  assert.deepEqual(ids({ category: "Drinks & Coffee" }), ["open"]);
  assert.deepEqual(ids({ category: "Museum tickets" }), ["repeat"]);
  assert.deepEqual(ids({ category: "Other" }), ["credit"]);
});

test("search matches rendered payment and refund text, payers, categories and statuses", () => {
  assert.equal(transactionTitle(group, entries[4]), "Payment to Harris");
  assert.deepEqual(ids({ search: "  payment to HARRIS " }), ["payment"]);
  assert.deepEqual(ids({ search: "cabin deposit" }), ["hotel", "refund"]);
  assert.deepEqual(ids({ search: "of Cabin deposit", type: "refund" }), ["refund"]);
  assert.deepEqual(ids({ search: "Deposit returned" }), ["refund"]);
  assert.deepEqual(ids({ search: "Maya Lin" }), ["hotel", "refund"]);
  assert.deepEqual(ids({ search: "Drinks & Coffee" }), ["open"]);
  assert.deepEqual(ids({ search: "receipt" }), ["open", "repeat"]);
  assert.deepEqual(ids({ search: "1 open" }), ["open"]);
  assert.deepEqual(ids({ search: "pending" }), ["hotel"]);
  assert.deepEqual(ids({ search: "final invoice" }), ["hotel"]);
  assert.deepEqual(ids({ search: "monthly" }), ["repeat"]);
  assert.deepEqual(ids({ search: "handled" }), ["hotel-fixed"]);
  assert.deepEqual(ids({ search: "hotel-fixed" }), ["hotel-fixed"]);
});

test("payer and participant filters represent different roles, including multi-payer entries", () => {
  assert.deepEqual(ids({ payer: "m" }), ["hotel", "refund"]);
  assert.deepEqual(ids({ person: "m" }), []);
  assert.deepEqual(ids({ person: "h" }), ["payment"]);
  assert.deepEqual(ids({ payer: "m", person: "a" }), ["hotel", "refund"]);
});

test("people labels, search and involvement agree on who paid and who shared the expense", () => {
  const shared = entry("shared", { splits: [{ memberID: "a", amount: 1000 }, { memberID: "m", amount: 0 }] });
  assert.equal(transactionPeople(group, entries[0]).payer, "Harris and Maya Lin paid");
  assert.equal(transactionPeople(group, shared).summary, "For Arul");
  assert.deepEqual(ids({ search: "Arul" }, [shared]), ["shared"]);
  assert.deepEqual(ids({ search: "Maya" }, [shared]), []);
  assert.deepEqual(ids({ person: "m" }, [shared]), []);
  assert.equal(transactionPosition(shared, "m").involved, false);
  assert.equal(transactionPosition(shared, "h").involved, true);
  assert.equal(transactionPeople(group, entries[4]).summary, "To Harris");
  const everyone = entry("everyone", { splits: group.members.map(({ id }, i) => ({ memberID: id, amount: i ? 333 : 334 })) });
  assert.equal(transactionPeople(group, everyone).summary, "For all 3 members");
  assert.equal(transactionPeople(group, everyone).detail, "For Harris, Maya Lin, Arul");
});

test("a group perspective matches payer or split by seat ID and leaves account filters independent", () => {
  const members = [
    { id: "h", userID: "user-harris", name: "Harris Khan" },
    { id: "m", userID: "user-maya", name: "Maya Lin" },
    { id: "a", userID: null, name: "Arul", removed: true },
    { id: "idle", userID: null, name: "Idle member" },
    { id: "old", userID: null, name: "Unused archive", removed: true },
  ];
  const zero = entry("zero", { paidBy: "m", splits: [{ memberID: "h", amount: 0 }] });
  assert.deepEqual(groupPerspectiveMembers({ ...group, members }, entries).map(({ id }) => id), ["h", "m", "a", "idle"]);
  assert.deepEqual(ids({ perspectiveID: "h" }, [...entries, zero]),
    ["hotel", "hotel-fixed", "credit", "payment", "open", "repeat"]);
  assert.deepEqual(ids({ perspectiveID: "h", category: "Lodging" }), ["hotel", "hotel-fixed"]);
  assert.deepEqual(ids({ perspectiveID: "h", memberID: "m", involved: true }), ["hotel"]);
  assert.deepEqual(ids({ perspectiveID: "h", memberID: "a", owes: true }), ["hotel", "open", "repeat"]);
  assert.deepEqual(ids({ perspectiveID: "idle" }), []);
  assert.deepEqual(ids({ perspectiveID: "user-harris" }), []);
});

test("type, status, phase, search, date and quick filters intersect without changing row identity", () => {
  const statusMatches = {
    pending: ["hotel"], open: ["open"], receipt: ["open", "repeat"], recurring: ["repeat"],
    refund: ["refund", "credit"],
  };
  for (const [status, matchingIDs] of Object.entries(statusMatches)) assert.deepEqual(ids({ status }), matchingIDs);
  assert.deepEqual(ids({ type: "expense" }), ["hotel", "hotel-fixed", "open", "repeat"]);
  assert.deepEqual(ids({ type: "refund" }), ["refund", "credit"]);
  assert.deepEqual(ids({ type: "settlement" }), ["payment"]);
  assert.deepEqual(ids({ phase: "pre" }), ["hotel-fixed"]);
  assert.deepEqual(ids({ involved: true, memberID: "m" }), ["hotel", "refund"]);
  assert.deepEqual(ids({ owes: true, memberID: "m" }), ["refund"]);
  assert.deepEqual(ids({
    type: "expense", phase: "during", status: "pending", search: "invoice", category: "Lodging",
    payer: "m", person: "a", from: "2026-06-05", to: "2026-06-05", memberID: "a", involved: true, owes: true,
  }), ["hotel"]);
  assert.deepEqual(ids({ type: "settlement", status: "pending" }), []);
  assert.deepEqual(ids({}), entries.map(({ id }) => id));
});

test("date bounds use the recorded expense day in every timezone", () => {
  const previousTZ = process.env.TZ;
  const dates = [
    entry("before", { createdAt: "2026-06-04" }),
    entry("early", { createdAt: "2026-06-05T00:30:00Z" }),
    entry("late", { createdAt: "2026-06-05T23:30:00Z" }),
    entry("after", { createdAt: "2026-06-06T07:00:00Z" }),
  ];
  try {
    const expected = ["early", "late"];
    const from = ["early", "late", "after"];
    const to = ["before", "early", "late"];
    for (const zone of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      const day = "2026-06-05";
      assert.deepEqual(ids({ from: day, to: day }, dates), expected, zone);
      assert.deepEqual(ids({ from: day }, dates), from, zone);
      assert.deepEqual(ids({ to: day }, dates), to, zone);
      const shownDay = shortDate(day + "T12:00:00");
      assert.deepEqual(dates.filter(({ createdAt }) => shortDate(createdAt) === shownDay).map(({ id }) => id), expected, zone);
      assert.deepEqual(ids({ from: "2026-06-06", to: day }, dates), [], zone);
    }
  } finally {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  }
});

test("category filtering preserves Finance paths and custom labels containing legacy keywords", () => {
  const labels = ["Dining & Food", "Dining & Food › Food trucks", "Hotel supplies", "Coffee equipment", "Dining"];
  const rows = labels.map((category, index) => entry(String(index), { category }));
  for (const [index, category] of labels.entries()) {
    assert.deepEqual(filterTransactions(group, rows, { category }).map(row => row.id), [String(index)]);
  }
});


test("Lodging is selectable and a recategorized stay leaves the Rent filter", () => {
  assert.ok(EXPENSE_CATEGORY_NAMES.includes("Lodging"));
  const before = entry("stay", { category: "Rent", amount: 1001 });
  const after = { ...before, category: "Lodging" };
  assert.deepEqual(ids({ category: "Rent" }, [before]), ["stay"]);
  assert.deepEqual(ids({ category: "Rent" }, [after]), []);
  assert.deepEqual(ids({ category: "Lodging" }, [after]), ["stay"]);
  assert.equal(after.amount, 1001);
});
