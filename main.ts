// Entry point for the pump.fun replay bot (agent-fun/replay/v2).
// The grader runs `node /bot/main.ts`: the SDK shim in vendor/ owns the wire
// protocol (hello, then one batch per slot, one reply of orders per batch),
// and strategy.ts holds every trading decision. Nothing here reads the clock,
// the environment or a random source, so the two graded executions produce
// byte-identical action logs.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
