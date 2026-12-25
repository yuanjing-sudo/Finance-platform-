import assert from "node:assert/strict";
import { toNormalizedYahooBars } from "../server/data/yahooBarPersistence.ts";

const mapped = toNormalizedYahooBars({
  symbol: " nvda ",
  observedAt: "2026-12-24T21:00:00.000Z",
  bars: [{
    time: "2026-12-24", open: 100, high: 110, low: 95,
    close: 108, volume: 12345, vwap: 104,
  }],
}, "2026-12-25T00:00:00.000Z");

assert.equal(mapped.length, 1);
assert.equal(mapped[0].symbol, "NVDA");
assert.equal(mapped[0].provider, "yahoo");
assert.equal(mapped[0].interval, "1d");
assert.equal(mapped[0].currency, "USD");
assert.equal(mapped[0].time, "2026-12-24T00:00:00.000Z");
assert.equal(mapped[0].observedAt, "2026-12-24T21:00:00.000Z");
assert.equal(mapped[0].ingestedAt, "2026-12-25T00:00:00.000Z");
assert.equal(mapped[0].sourceRecordId, "NVDA:2026-12-24T00:00:00.000Z");
console.log("✓ Yahoo daily-bar persistence mapping tests passed.");
