import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false,
  envFile: false,
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
});
test.after(() => vite.close());

const { REPEAT_CADENCES, canRepeat, cadenceLabel } = await vite.ssrLoadModule("/src/repeat.ts");

function entry(fields = {}) {
  return {
    id: "e1", groupID: "g1", title: "Rent", amount: 120000, currency: "USD",
    paidBy: "m1", splits: [{ memberID: "m1", amount: 120000 }],
    kind: "expense", splitMode: "equal", createdAt: "2026-11-01T12:00:00Z",
    editable: true,
    ...fields,
  };
}

test("cadences match the Worker and iOS schedule choices", () => {
  assert.deepEqual(REPEAT_CADENCES.map(({ value, label }) => [value, label]), [
    ["off", "Off"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["yearly", "Yearly"],
  ]);
  assert.equal(cadenceLabel(null), "Off");
  assert.equal(cadenceLabel("off"), "Off");
  assert.equal(cadenceLabel("monthly"), "Monthly");
  assert.equal(cadenceLabel("unknown"), "Off");
});

test("only ordinary editable expenses can be scheduled", () => {
  assert.equal(canRepeat(entry()), true);
  assert.equal(canRepeat(entry({ recurrence: "monthly" })), true);
  for (const fields of [
    { editable: false },
    { kind: "refund" },
    { kind: "settlement" },
    { bill: { closed: false, items: [] } },
    { exchange: { rateE8: 1e8, target: "USD" } },
    { spread: { start: "2026-11-01", end: "2026-11-05" } },
    { combinedCount: 2, editable: false },
  ]) {
    assert.equal(canRepeat(entry(fields)), false, JSON.stringify(fields));
  }
});
