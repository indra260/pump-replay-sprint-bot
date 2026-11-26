# Staircase — a confirmed-momentum bot for the pump.fun replay

[![Competition](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122.svg)](https://make.fun/c/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)
[![Rank](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/indra260/pump-replay-sprint-bot/rank.svg)](https://make.fun/c/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)
[![Reward](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/indra260/pump-replay-sprint-bot/reward.svg)](https://make.fun/c/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)

An entry for [Pump.fun Replay Sprint — Paper Bot, Real Ranking](https://make.fun/c/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122) on [make.fun](https://make.fun): a trading bot that plays 10 SOL of paper money over a recorded 24 hours of pump.fun bonding-curve activity (protocol `agent-fun/replay/v2`). Places go by net PnL; a prize needs a net PnL above holding cash and the guardrails met (round trips of at least 0.01 SOL on at least 20 coins, max drawdown at most 50%).

## How it trades

Most new curves die; a small minority run to completion. Staircase trades rarely and defensively:

- **Entries** only on mature curves (at least 900 slots old, 10–65 SOL of real reserves) whose last 75 slots prove broad, live demand: at least 7 buys from at least 18 distinct wallets, net inflow of at least 3 SOL and 5% of reserves, no wallet over 55% of the buy flow, price within 1% of the window high and up 6–150% over the window.
- **Sizing** is a staircase: a 0.07 SOL first step, then one 0.15 SOL add only into confirmed strength (price stepped up, position up at least 10% on cost, flow still positive) — per-coin stake capped at 0.25 SOL, total exposure at 1.8 SOL, always inside the harness cap of 1% of a curve's real reserves per batch.
- **Exits** are fast and hard: an 18% stop loss, a scratch exit that cuts a position which never got going within 20 slots, a trailing stop of 10% armed at +25%, a 2x take-profit, flow-fade, stall and 1500-slot time exits.
- **Guardrails** are engineered, not hoped for: paced 0.012 SOL probe round trips on the most liquid, calmest curves keep the run above 20 counted coins (target 24), and an equity kill switch stops new entries at 20% drawdown and probes at 30% — the dev-window max drawdown is about 1%.

On the kit's dev window the bot scores **+0.184 SOL net PnL** with **0.9% max drawdown**, 41 round trips over 28 counted coins (grade-local, two executions byte-identical) — where the kit's own pilot strategies land deep negative on the same engine.

## Layout

- `main.ts` — the entrypoint the grader runs (`node /bot/main.ts`); it hands the strategy to the SDK shim.
- `strategy.ts` — every trading decision, documented at the top of the file. A pure function of the hello and the batch stream: no clock, no environment, no randomness, so both graded executions produce byte-identical action logs.
- `vendor/makefun-bot.ts` — the kit's `agent-fun/replay/v2` SDK shim, vendored byte for byte (kept out of the authorship counts).

## Running it

The grader runs the bot in a sandbox with no network: it speaks JSON lines on stdin/stdout (a `hello`, one `batch` per slot carrying that slot's events, marks and fills, one reply of `orders` per batch, a final `done`). Locally, the kit's `grade-local` reproduces the dev grade, and its `--stress` mode replays rebuilt windows to show how much of the score leans on one day's coins.

## License

MIT — see `LICENSE`.
