# wavetrend-replay

A terminal tool that replays candle history bar by bar and paper-trades a strategy against it — like TradingView's Bar Replay, but scriptable, with a reconstructed Market Cipher B / WaveTrend oscillator driving the signals. Zero dependencies, Node 22+.

<!-- network-map:start -->
## Network map

A Node 22 command-line tool replays BitGet candles and paper-trades a reconstructed Market Cipher strategy in the terminal. With --live, it also takes TradingView alerts on port 8787. Backtest scripts read TradingView chart values over the Chrome DevTools port 9222.

```mermaid
flowchart LR
  subgraph h_local["Machine that runs the replay command"]
    n_terminal[["Person at a terminal"]]
    n_cli["Replay and live paper trader, with the alert webhook"]
    n_backtest["Market Cipher backtest scripts"]
    n_state[("Backtest state folder named by MC_STATE_DIR")]
  end
  n_bitget(["BitGet public candles API"])
  n_tv(["TradingView alerts for the Market Cipher indicator"])
  n_chart(["TradingView chart page open in the local browser"])
  n_terminal -->|"keypresses"| n_cli
  n_cli -->|"HTTPS GET"| n_bitget
  n_tv -->|"HTTP POST to /alert on port 8787"| n_cli
  n_backtest -->|"Chrome DevTools protocol on port 9222"| n_chart
  n_backtest -->|"writes"| n_state
  classDef process fill:#e8f1ff,stroke:#3567b5,color:#10233f
  classDef job fill:#fff4dd,stroke:#b07a12,color:#3a2700
  classDef client fill:#eefbea,stroke:#3b8a2e,color:#12300c
  classDef store fill:#f3ecff,stroke:#6a46b0,color:#24133f
  classDef external fill:#f4f4f4,stroke:#777,color:#222,stroke-dasharray: 4 3
  class n_cli,n_backtest process
  class n_terminal client
  class n_state store
  class n_bitget,n_tv,n_chart external
```

Boxes are processes in this repo, slanted boxes are scheduled or CI jobs, double boxes are clients, cylinders are data stores, and dashed rounded boxes are outside services. Each outer box is a host boundary. Every part cites a file and line in this repo, checked at commit `032c02d`.
<!-- network-map:end -->

## What it does

- **Replay** past market data one bar at a time and watch a strategy trade a paper portfolio.
- **Reconstruct** Market Cipher B (WaveTrend crosses + money-flow + RSI) from raw candles. The signal math is implemented from the formulas, not pulled from a library.
- **Live paper mode** watches recent candles and can ingest real Market Cipher TradingView alerts over a local webhook.
- **Manual mode** — trade by hand (`b` / `x`) to feel a strategy out.

Paper only. No real orders are ever placed.

## Run it

```bash
node replay.js                    # replay recent history
node replay.js --from 2025-11-02  # replay forward from a date
node replay.js --random           # replay from a random past window
node replay.js --live             # live paper mode (webhook for real alerts)
node replay.js --headless         # play to the end, print stats
npm test                          # node --test
```

In the TUI, `[m]` toggles manual/auto and `[r]` reloads a fresh random window. Candles come from BitGet's public candle endpoint; no key needed.

The `--symbol` / `--tf` defaults also read from the `SYMBOL`, `TIMEFRAME`, and `BITGET_BASE_URL` environment variables — set them in your shell, or run `node --env-file=.env replay.js` to load them from a file.

## Flags

Any option not listed here stops the run with exit code 1, and so do a value option with no value and an option given twice. A number below its minimum runs at the minimum and prints one line that says so.

| Flag | Modes | What it does |
| --- | --- | --- |
| `--symbol BTCUSDT` | both | pair to load, default BTCUSDT or `SYMBOL` |
| `--tf 4H` | both | timeframe, default 4H or `TIMEFRAME` |
| `--timeframe 4H` | both | same as `--tf`, not with it |
| `--strategy cipher-cross` | both | starting strategy, default the first one |
| `--bars 800` | both | candles to load, default 800 in replay and 300 live, minimum 120 |
| `--manual` | both | start in manual mode, strategy off, not with `--headless` |
| `--from 2025-11-02` | replay | replay forward from a date, with fewer than `--bars` candles when the date is recent |
| `--random` | replay | replay from a random past window, not with `--from` |
| `--speed 4` | replay | bars per second, default 3, not with `--headless` |
| `--headless` | replay | play to the end and print stats |
| `--live` | live | live paper mode with the alert webhook |
| `--port 8787` | live | webhook port |
| `--host 127.0.0.1` | live | webhook bind address, or `WEBHOOK_HOST` |
| `--poll 5000` | live | milliseconds between candle polls, minimum 250 |

Values go after a space or an `=`, as in `--tf 1H` or `--tf=1H`. Replay-only flags with `--live` exit with code 1, and so do live-only flags without it.

## Live alerts

`--live` starts a webhook on `127.0.0.1:8787` that takes real Market Cipher alerts from TradingView. TradingView only reaches a public URL, so on a laptop point a tunnel such as `ngrok http 8787` at it. On a VPS, pass `--host 0.0.0.0` (or set `WEBHOOK_HOST`).

Set a secret so only your alerts count. Start live mode with it in the environment:

```bash
WEBHOOK_SECRET=pick-a-long-random-value node replay.js --live
```

Put the same value in the TradingView alert message, set the webhook URL to `https://YOUR_TUNNEL/alert`, and use:

```json
{"signal":"green","symbol":"BTCUSDT","secret":"pick-a-long-random-value"}
```

Use `"red"` for a red dot. An alert waits for the next closed bar. If a second alert arrives first, the last alert wins, and the live screen shows how many were replaced. Live mode starts flat at the first live bar: the history it loads is shown, not traded, and a strategy swap keeps the alerts already applied. After a pause, such as a laptop asleep, the next poll backfills every bar it missed, in order.

A POST without the matching `secret` gets 401 and changes nothing. Without `WEBHOOK_SECRET`, any caller that reaches the port can post signals, and the startup line warns about it. Keep the secret out of the repo.

## How it's built

- **`src/engine.js`** — a high-water-mark bar processor: step back to review the chart without double-counting trades, warm-up nulls handled, state reset cleanly on a mode switch.
- **`src/cipher.js`** — the WaveTrend / Market Cipher reconstruction, over a small pure-function indicator layer (`src/series.js`).
- **`src/http.js`** — a bounded-timeout fetch wrapper that retries only idempotent GETs and tells a recoverable outage apart from a real bug.
- **`src/portfolio.js`** — paper positions, equity, drawdown. **`src/tui.js`** / **`src/chart.js`** — the terminal chart, the controls, and the live-poll timer (re-entrancy guarded).
- **`src/live.js`** — the live poll step. It acts only on closed bars, 15 seconds after the close, so each bar is judged once on its final prices, and it holds a webhook signal until the next closed bar uses it. The TUI shows alerts received apart from alerts applied.
- Tests (`node --test`) run `test/*.test.js` and `backtest/**/*.test.mjs`. The first set covers the indicator math, the cipher warm-up and crosses, the portfolio accounting, the replay window, the webhook and the live poll step. The second covers the Market Cipher backtester in `backtest/`. No network, synthetic candles.

The combo tester, which tests small combinations of indicator signals on the live chart's history, is not in this repo. It lives in `scripts/combo` in [MrToAster13/tradingview-mcp](https://github.com/MrToAster13/tradingview-mcp/tree/main/scripts/combo), and that repo's `docs/combo-tester.md` describes it.

## Honest origin

This repo was extracted from a fork of someone else's Claude + TradingView trading bot — that's its origin, and I flag it first. What ships here is only the replay/backtest engine, and I wrote that engine from scratch, end to end. The bot's live-order code is not mine, does not ship here, and no third-party trading code is included.

The Market Cipher reconstruction approximates the paid indicator from public WaveTrend formulas, so treat backtest results as directional, not precise. This is a learning and backtesting tool, not trading advice.

## License

MIT © Elijah Zion
