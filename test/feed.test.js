// ELI-1656: a replay that starts at a recent date starts at that date.
//
// Acceptance criteria, written by Claude Code:
//   F1  When fewer than `bars` candles have closed since the start date, the first candle is the
//       start date and the last is the newest closed one.
//   F2  An older start date still gives `bars` candles from that date.
//   F3  A start date between two candles begins at the next candle, never the one before.
//   F4  `replay.js --from` with a date too recent to fill the warm-up says to try an earlier date.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { fetchBarsFrom, TF_MS } from "../src/feed.js";

const H4 = TF_MS["4H"];
const NOW = Date.parse("2026-12-30T13:30:00Z");

/** What BitGet's history-candles returns: the newest `limit` closed candles that open before endTime. */
function historyCandles(url, now) {
  const q = new URL(url).searchParams;
  const newestClosed = Math.floor(now / H4) * H4 - H4;
  const last = Math.min(newestClosed, Math.ceil(Number(q.get("endTime")) / H4) * H4 - H4);
  const rows = [];
  for (let i = Number(q.get("limit")) - 1; i >= 0; i--) rows.push([String(last - i * H4), "1", "2", "0.5", "1.5", "10"]);
  return { code: "00000", data: rows };
}

async function candlesFrom(date, bars) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify(historyCandles(url, NOW)) });
  try {
    const config = { symbol: "BTCUSDT", timeframe: "4H", bitget: { baseUrl: "https://exchange.example" } };
    return await fetchBarsFrom(config, { start: Date.parse(date), bars, now: NOW });
  } finally {
    globalThis.fetch = original;
  }
}

test("F1 a recent start date is the first candle", async () => {
  const candles = await candlesFrom("2026-12-01", 800);
  assert.equal(new Date(candles[0].time).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(new Date(candles.at(-1).time).toISOString(), "2026-12-30T08:00:00.000Z");
  assert.equal(candles.length, 29 * 6 + 3);
});

test("F2 an older start date gives the full window from that date", async () => {
  const candles = await candlesFrom("2025-11-02", 800);
  assert.equal(new Date(candles[0].time).toISOString(), "2025-11-02T00:00:00.000Z");
  assert.equal(candles.length, 800);
});

test("F3 a start between two candles begins at the next one", async () => {
  const candles = await candlesFrom("2026-12-01T01:00:00Z", 800);
  assert.equal(new Date(candles[0].time).toISOString(), "2026-12-01T04:00:00.000Z");
});

test("F4 a start date too recent for the warm-up says to try an earlier one", async () => {
  const server = createServer((req, res) => {
    res.end(JSON.stringify(historyCandles(`http://127.0.0.1${req.url}`, Date.now())));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const from = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const child = spawn(process.execPath, [fileURLToPath(new URL("../replay.js", import.meta.url)), "--headless", "--from", from], {
      env: { ...process.env, BITGET_BASE_URL: `http://127.0.0.1:${server.address().port}`, TIMEFRAME: "4H" },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const code = await new Promise((done) => child.on("close", done));
    assert.equal(code, 1);
    assert.match(stderr, /Try an earlier --from date/);
  } finally {
    server.close();
  }
});
