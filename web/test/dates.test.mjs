import assert from "node:assert/strict";
import { test } from "node:test";
import { activityDayLabel, historyBounds, instantDate, instantText, localDay } from "../src/dates.ts";

test("activity labels and filters use the same viewer day across midnight", () => {
  const stamp = "2026-11-21T00:30:00.000Z";
  const now = new Date("2026-11-21T12:00:00.000Z");
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    const west = localDay(new Date(stamp));
    assert.equal(west, "2026-11-20");
    assert.equal(activityDayLabel(west, now), "Yesterday");
    assert.match(instantText(stamp), /4:30.*PM|16:30/);
    assert.deepEqual(historyBounds(west, west), {
      since: "2026-11-20T08:00:00.000Z", until: "2026-11-21T08:00:00.000Z",
    });

    process.env.TZ = "Asia/Tokyo";
    const east = localDay(new Date(stamp));
    assert.equal(east, "2026-11-21");
    assert.equal(activityDayLabel(east, now), "Today");
    assert.match(instantText(stamp), /9:30.*AM|09:30/);
    assert.deepEqual(historyBounds(east, east), {
      since: "2026-11-20T15:00:00.000Z", until: "2026-11-21T15:00:00.000Z",
    });
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("day bounds follow the 23-hour and 25-hour DST transition days", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    for (const [day, since, until] of [
      ["2026-03-08", "2026-03-08T08:00:00.000Z", "2026-03-09T07:00:00.000Z"],
      ["2026-11-01", "2026-11-01T07:00:00.000Z", "2026-11-02T08:00:00.000Z"],
    ]) {
      assert.deepEqual(historyBounds(day, day), { since, until });
    }
    assert.notEqual(instantText("2026-11-01T08:30:00Z"), instantText("2026-11-01T09:30:00Z"));
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("a date-only value or legacy time without an offset never becomes a guessed instant", () => {
  assert.equal(instantDate("2026-11-21"), undefined);
  assert.equal(instantText("2026-11-21T00:30:00"), "2026-11-21T00:30:00");
  assert.equal(+instantDate("2026-11-21T09:30:00+09:00"), Date.parse("2026-11-21T00:30:00Z"));
});
