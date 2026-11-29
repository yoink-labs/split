import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false,
  envFile: false,
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
});
after(() => vite.close());

const { analyze, analyticsShare, drillRows, signedExpenseShare } = await vite.ssrLoadModule("/src/analytics.ts");
const { CATEGORIES } = await vite.ssrLoadModule("/src/categories.ts");
const { categoryChartColor } = await vite.ssrLoadModule("/src/chartColors.ts");
const { BreakdownDonut } = await vite.ssrLoadModule("/src/categoryDonut.tsx");

function expense(id, amount, share, props = {}) {
  return {
    id, groupID: "g", kind: "expense", currency: "USD", amount,
    paidBy: "a", createdAt: "2026-06-05T12:00:00Z",
    splits: [{ memberID: "a", amount: share }, { memberID: "b", amount: amount - share }],
    ...props,
  };
}

const project = entry => entry.currency === "JPY" ? null : entry;

test("person drill reconciles its signed shares, including paid-only entries", () => {
  const entries = [
    expense("shared", 1001, 501),
    expense("credit", 101, 51, { kind: "refund" }),
    expense("paid-only", 133, 0),
    expense("unavailable", 1000, 251, { currency: "JPY" }),
    expense("outside", 130, 65, { createdAt: "2026-06-01T12:00:00Z" }),
  ];
  const report = analyze(entries, project, "USD", { from: "2026-06-05" }, ["a", "b"]);
  const rows = drillRows(report, { kind: "person", memberID: "a" });
  assert.deepEqual(rows.map(row => row.entry.id), ["shared", "credit", "paid-only"]);
  assert.deepEqual(rows.map(row => analyticsShare(row, "a")), [501, -51, 0]);
  assert.equal(rows.reduce((sum, row) => sum + analyticsShare(row, "a"), 0), report.people[0].share);
});

test("personal ledger amounts use the converted allocation and fall back to the exact native refund share", () => {
  const native = expense("refund", 1001, 501, { kind: "refund", currency: "EUR" });
  const converted = expense("refund", 1201, 601, { kind: "refund" });
  const report = analyze([native], () => converted, "USD", { memberID: "b" }, ["a", "b"]);
  assert.equal(report.total, -600);
  assert.equal(signedExpenseShare(converted, "b"), report.total);
  assert.equal(signedExpenseShare(native, "b"), -500);
  assert.equal(signedExpenseShare(native, "not-in-split"), 0);
});

test("phase drill honors dates and keeps the existing expense attribution", () => {
  const entries = [
    expense("before", 1001, 501, { createdAt: "2026-06-02T12:00:00Z" }),
    expense("assigned", 301, 0, { phase: "pre" }),
    expense("credit", 101, 51, { kind: "refund", refundOf: "before" }),
    expense("unavailable", 1000, 251, { currency: "JPY", phase: "pre" }),
  ];
  const group = { kind: "trip", startDate: "2026-06-04", endDate: "2026-06-06" };
  const report = analyze(entries, project, "USD", { group, from: "2026-06-04" }, ["a", "b"]);
  const rows = drillRows(report, { kind: "phase", phase: "pre" });
  assert.deepEqual(rows.map(row => [row.entry.id, row.amount, row.original, row.entry.currency]),
    [["assigned", 301, 301, "USD"], ["unavailable", null, 1000, "JPY"]]);
  assert.equal(report.total, 200);
  assert.deepEqual(drillRows(report, { kind: "phase", phase: "during" }), []);
});

test("donut exposes its signed total and keeps zero, credit and unavailable values selectable", () => {
  const rows = [
    { id: "long", label: "A long label for the expense category", amount: 101 },
    { id: "one-cent", label: "One cent", amount: 1 },
    { id: "zero", label: "Zero paid", amount: 0 },
    { id: "credit", label: "Refund", amount: -201 },
    { id: "unavailable", label: "Unpriced", amount: null },
  ].map(row => ({ ...row, detail: "1 entry", color: "var(--chart-1)" }));
  const props = { rows, label: "Net spend", total: -99, format: cents => `${cents} cents` };
  const markup = renderToStaticMarkup(createElement(BreakdownDonut, { ...props, onSelect() {} }));
  assert.match(markup, /class="visually-hidden" id="([^"]+)">Net spend: -99 cents<\/p>.*aria-describedby="\1"/);
  assert.equal((markup.match(/strokeDasharray|stroke-dasharray/g) ?? []).length, 2);
  assert.equal((markup.match(/<button /g) ?? []).length, 5);
  for (const value of ["0 cents", "-201 cents", "Rate unavailable", rows[0].label]) assert.ok(markup.includes(value));
  const staticMarkup = renderToStaticMarkup(createElement(BreakdownDonut, props));
  assert.doesNotMatch(staticMarkup, /<button /);
  assert.match(staticMarkup, /Net spend: -99 cents/);
});

test("built-in categories have distinct, stable chart colors regardless of rank", () => {
  const colors = CATEGORIES.map(({ id }) => categoryChartColor(id));
  assert.equal(new Set(colors).size, CATEGORIES.length);
  assert.equal(categoryChartColor("Lodging"), "var(--chart-1)");
  assert.equal(categoryChartColor("Dining"), "var(--chart-2)");
  assert.equal(categoryChartColor("Flights"), "var(--chart-3)");
  assert.equal(categoryChartColor("Transport"), "var(--chart-5)");
});
