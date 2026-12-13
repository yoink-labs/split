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

const { ledgerAmountText, personalLedgerAmounts, personalTransactionFromHash, personalTransactionHash, sortLedgerRows } =
  await vite.ssrLoadModule("/src/ledgerPresentation.ts");
const { LedgerRows } = await vite.ssrLoadModule("/src/ledgerRows.tsx");
const { projectHomeEntry } = await vite.ssrLoadModule("/src/homeMoney.ts");

const day = "2026-11-10";
const expense = {
  id: "dinner", kind: "expense", createdAt: day + "T12:00:00Z", title: "Dinner",
  paidBy: "payer", currency: "EUR", amount: 1001, category: "Dining",
  payers: [{ memberID: "payer", amount: 701 }, { memberID: "other", amount: 300 }],
  splits: [{ memberID: "share-only", amount: 601 }, { memberID: "other", amount: 400 }],
  exchange: { target: "USD", rateE8: 130_000_000, source: "Manual", date: day },
};

test("payer-only and share-only amounts keep their basis at a locked exchange rate", () => {
  const projected = projectHomeEntry(expense, "USD", {});
  const payer = (basis) => personalLedgerAmounts(expense, projected, "payer", 701, 0, "USD", basis);
  assert.equal(payer().amount.cents, 0);
  assert.equal(payer("share").amount.cents, 0);
  assert.equal(payer("paid").amount.cents, 911);
  assert.deepEqual(payer("paid").original, { cents: 701, currency: "EUR" });
  assert.equal(payer("paid").conversion, "Converted to USD at a locked rate");
  assert.equal(payer("paid").amount.approximate, false);

  const participant = (basis) => personalLedgerAmounts(expense, projected, "share-only", 0, 601, "USD", basis);
  assert.equal(participant().amount.cents, -781);
  assert.equal(participant("share").amount.cents, 781);
  assert.equal(participant("paid").amount.cents, 0);
  assert.deepEqual(participant("share").original, { cents: 601, currency: "EUR" });
  assert.equal(participant().conversion, "Converted to USD at a locked rate");
});

test("refund, missing rates, and settlement signs preserve original currencies and meaning", () => {
  const refund = { ...expense, kind: "refund" };
  assert.equal(personalLedgerAmounts(refund, refund, "share-only", 0, 601, "EUR").amount.cents, 601);
  const adjustment = personalLedgerAmounts(refund, null, "payer", 701, 0, "USD", "paid");
  assert.deepEqual(adjustment.amount, { cents: -701, currency: "EUR", unavailable: true });
  assert.equal(ledgerAmountText(adjustment.amount).startsWith("−€"), true);
  const payment = { ...expense, kind: "settlement", payers: undefined, splits: [{ memberID: "share-only", amount: 1001 }] };
  assert.equal(personalLedgerAmounts(payment, payment, "payer", 1001, 0, "EUR", "share").amount.cents, -1001);
  assert.equal(personalLedgerAmounts(payment, payment, "share-only", 0, 1001, "EUR", "paid").amount.cents, 1001);
});

test("spending links carry the exact transaction and basis with legacy fragment support", () => {
  const id = "row?id#1";
  assert.deepEqual(personalTransactionFromHash(personalTransactionHash(id, "paid")), { id, basis: "paid" });
  assert.deepEqual(personalTransactionFromHash(personalTransactionHash(id, "share")), { id, basis: "share" });
  assert.equal(personalTransactionFromHash(personalTransactionHash(id)).id, id);
  assert.equal(personalTransactionFromHash("#personal-transactions").id, "");
  assert.equal(personalTransactionFromHash("#personal-transaction-%Z").id, "");
});

test("shared rows keep stable identifiers, accessible row buttons, batch selection and currency-safe sorting", () => {
  const row = (id, amount) => ({
    entry: { ...expense, id }, description: id, source: "Household", type: "Expense", amount,
  });
  const expensive = row("Dinner", { cents: -2401, currency: "USD" });
  const credit = row("Credit", { cents: 5, currency: "USD" });
  const unknown = row("Taxi", { cents: 9001, currency: "JPY", unavailable: true });
  const rows = [unknown, expensive, credit];
  assert.deepEqual(sortLedgerRows(rows, { field: "amount", ascending: false }), [credit, expensive, unknown]);
  assert.deepEqual(sortLedgerRows(rows, { field: "amount", ascending: true }), [expensive, credit, unknown]);
  const markup = renderToStaticMarkup(createElement(LedgerRows, {
    rows, label: "Group transactions", sourceLabel: "Paid by", pageSize: 10, selectedID: "Dinner",
    onInspect() {},
    selectRow: (entry) => createElement("input", { type: "checkbox", "aria-label": "Select " + entry.id }),
  }));
  assert.match(markup, /data-entry-id="Dinner".*aria-label="Select Dinner".*aria-haspopup="dialog" aria-current="true".*>Dinner<\/button>/);
  assert.match(markup, /aria-sort="descending"/);
  assert.match(markup, /ledger-category-tag[^>]*>Dining<\/span>/);
  assert.match(markup, /ledger-sign">−<\/span>\$24\.01/);
});

test("payment warnings and limits follow the credited currency and posted amount", async () => {
  const { paymentBalance, validatePayment, settlementEntry } = await vite.ssrLoadModule("/src/data.ts");
  const entries = [settlementEntry({ ...expense, pending: true }), { currency: "CAD" }];
  assert.deepEqual(paymentBalance("USD", "USD", entries), { converts: false, target: "USD", pending: 1 });
  assert.deepEqual(paymentBalance("USD", "EUR", entries), { converts: true, target: "USD", pending: 1 });
  assert.deepEqual(paymentBalance("USD", "CAD", entries), { converts: false, target: "CAD", pending: 0 });
  assert.throws(() => validatePayment(100, "CAD", null, "USD", 100), /separate payment/);
  assert.throws(() => validatePayment(100, "USD", expense.exchange, "USD", 129), /up to/);
  assert.throws(() => validatePayment(1, "USD", { rateE8: 1 }, "USD"), /at least one cent/);
  validatePayment(100, "USD", { ...expense.exchange, statementAmount: 129 }, "USD", 129);
  validatePayment(50, "USD", expense.exchange, "USD", 129);
});
