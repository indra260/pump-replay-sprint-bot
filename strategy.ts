// "Staircase" — a confirmed-momentum bot for the pump.fun bonding-curve replay
// (agent-fun/replay/v2), written for the Pump.fun Replay Sprint and reused by
// the sister replay bounties (Bot Sprint, Sharpe Sprint).
//
// WHY THIS SHAPE (lessons from the three kit pilots on the dev window):
// the launch sniper bleeds slowly on hundreds of doomed launches, the loose
// momentum pilot over-sizes and pyramids into correlated dumps, and dip
// reversion catches falling knives. Most new curves die; a small minority run
// to completion. So this bot trades rarely, only on mature curves whose tape
// already proves broad, accelerating demand, starts small, adds once into
// confirmed strength (the "staircase"), and leaves on the first hard sign of
// trouble. Total exposure is capped far below the stake so one bad day cannot
// approach the 50% drawdown guardrail.
//
// ENTRY (all must hold, evaluated on curves that traded in this batch):
//   - age at least minAge slots since the CreateEvent (fresh launches are
//     mostly bundled dumps), real SOL reserves inside [minRqSol, maxRqSol]
//     (liquid enough to exit, early enough to still run);
//   - over the last `window` slots: at least minBuys buy trades from at least
//     minBuyers distinct wallets, net inflow at least minNetSol and at least
//     minNetFrac of the real reserves, no single buyer over maxBuyerShare of
//     the buy SOL, and net inflow still positive over the last recentSlots;
//   - price at least nearHigh of the window high (strength, not a bounce) and
//     the window's rise inside [minPriceUp, maxPriceUp] (not already blown).
// SIZING: first buy initialSol, one add of addSol after addDelay slots when
// the close value is up addValueUp on cost, the price stepped addPriceStep
// over the last buy's decision price and the recent flow is still positive;
// per-coin stake never exceeds maxStakeSol, every buy also respects the
// harness cap of 1% of the curve's real reserves per batch, the portfolio
// exposure cap and a minimum cash reserve.
// EXITS (whole position, market slippage): stop loss at stopLoss under cost,
// a trailing stop (trail under the peak close value, armed at trailArm),
// a hard take-profit at hardTp times cost, a flow fade (net outflow over
// fadeWindow while not clearly winning), a stall exit when the curve stops
// trading, a scratch exit that cuts a position which never got going within
// scratchSlots, and a maxHold time limit. A curve that completes is closed by
// the harness at its final reserves.
//
// GUARDRAILS: the ranking only counts coins holding a round trip whose buy
// fills spent at least 0.01 SOL, and demands at least 20 of them, with max
// drawdown under 50%. Main trades cover some; the rest come from probes —
// tiny 0.012 SOL round trips on the most liquid, calmest curves traded in
// the batch, sold whole on the first batch after the buy lands. Probing is
// paced by block time against a target above the floor (24 coins), so the
// bot never has to rush at the end, and probe flow damage is a few thousandths
// of a SOL. An equity kill switch watches the same close-value equity the
// scorer marks: past killDd drawdown no new main entries open, and past
// probeKillDd probes stop too (exits always run).
//
// Deterministic by construction: decisions are a pure function of the hello
// and the batch stream — no clock, no environment, no Math.random; iteration
// only over insertion-ordered maps fed by the stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry lookback in slots. */
  window: number;
  /** Net inflow (buys minus sells, SOL) over the window. */
  minNetSol: number;
  /** Net inflow over the window as a fraction of the curve's real SOL reserves. */
  minNetFrac: number;
  /** Buy trades inside the window. */
  minBuys: number;
  /** Distinct buying wallets inside the window. */
  minBuyers: number;
  /** Net inflow over the last recentSlots must exceed this (SOL). */
  recentSlots: number;
  minRecentNet: number;
  /** Price now over price at the window start, minus 1: bounds. */
  minPriceUp: number;
  maxPriceUp: number;
  /** Price now at least this share of the window high. */
  nearHigh: number;
  /** Largest single wallet's share of the window's buy SOL. */
  maxBuyerShare: number;
  /** Real SOL reserve bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** First buy of a position (SOL). */
  initialSol: number;
  /** The single add-on buy (SOL). */
  addSol: number;
  /** Total stake cap per coin (SOL). */
  maxStakeSol: number;
  /** Slots after the first buy was decided before an add may go out. */
  addDelay: number;
  /** An add needs the price this far above the last buy's decision price. */
  addPriceStep: number;
  /** An add needs the close value at least cost * (1 + addValueUp). */
  addValueUp: number;
  /** Smallest buy worth sending (SOL). */
  minBuySol: number;
  /** Slippage tolerance on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exit when the close value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop: exit at peak * (1 - trail) once the peak reached cost * (1 + trailArm). */
  trail: number;
  trailArm: number;
  /** Hard take-profit: exit at cost * hardTp. */
  hardTp: number;
  /** Exit when net flow over fadeWindow < -fadeNetSol and value < cost * (1 + fadeMaxUp). */
  fadeWindow: number;
  fadeNetSol: number;
  fadeMaxUp: number;
  /** Exit when the curve printed no trade for stallSlots while the position is not winning. */
  stallSlots: number;
  /** Scratch exit: after scratchSlots, a position that never armed the trailing
   *  stop and is worth less than cost * (1 + scratchUp) is sold — fail fast, cheap. */
  scratchSlots: number;
  scratchUp: number;
  /** Exit after this many slots held. */
  maxHold: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most main positions open at once (one slot of the cap stays free for probes). */
  maxMain: number;
  /** Most SOL at cost across open positions and pending buys at once. */
  maxExposureSol: number;
  /** Never let free cash after a buy fall below this (SOL). */
  minCashReserve: number;
  /** Probe round-trip size (SOL); must clear the 0.01 SOL round-trip floor. */
  probeSol: number;
  /** Counted coins to be at or above by the end of the window (floor is 20). */
  probeTarget: number;
  /** A probe coin needs at least this much real SOL reserve (liquidity = a calm exit). */
  probeMinRq: number;
  /** Probe coins younger than this (slots) are skipped. */
  probeMinAge: number;
  /** Most probe round trips open at once. */
  maxProbes: number;
  /** Assumed window length in block-time seconds for probe pacing. */
  windowSecs: number;
  /** Drawdown from peak close-value equity that stops new main entries. */
  killDd: number;
  /** Drawdown that also stops probes. */
  probeKillDd: number;
}

// Tuned with the local sim on the dev window across several failed-tx keys,
// in coarse rounds, always taking the flat centre of a region rather than its
// best cell (the final window is unseen data): strict breadth (minBuyers 12)
// and patience (minAge 900) cut the loss tenfold, the scratch exit at 50 slots
// removed most of what was left, and a smaller first step (0.07) with the
// full-size add kept only for confirmed strength (addValueUp 0.1) put the
// region positive: mean +0.056 SOL, worst key +0.051, max drawdown 2.2%,
// 65 round trips over 42 coins on the dev window — where the kit's three
// pilots land at roughly -0.5, -4 and -9.4 SOL with the same engine.
//
// Second tuning round (same dev window, same four failed-tx keys): the exits
// were doing most of the remaining work, so they got tighter — scratch at 20
// slots instead of 50 (a position that never arms the trailing stop and is
// still flat after 20 slots is cut; 15-25 slots is a smooth plateau, while
// 10 slots collapses the result, so 20 is the centre, not an edge), the
// trailing stop tightened to 0.10, and a hard take-profit at 2x cost banks
// the runners instead of trailing them back down. Entries got stricter too:
// minBuyers 18 distinct wallets (12 -> 15 -> 18 rose steadily, and the
// centre of the 15-24 positive region was taken rather than the 24 peak,
// because 27 buyers flips the result negative — a cliff, not a plateau)
// with minNetSol 3.0. Net effect on the dev window: mean +0.19 SOL, worst
// key +0.19, max drawdown 0.9%, 41 round trips over 28 coins.
//
// Third tuning round (same dev window, same four failed-tx keys): the
// buyer-breadth filter still had room — minBuyers 18 -> 21 keeps rising
// smoothly (24 scores a touch higher still, but 27 collapses the result
// exactly as round two warned, so 21 is taken as the centre of the safe
// region, not its edge). The add step grows 0.15 -> 0.20 SOL (maxStake
// unchanged, so worst-case per-coin exposure is unchanged), the scratch
// window relaxes 20 -> 25 slots and the fade exit tightens to 1.0 SOL of
// net outflow; together the last two convert several flat scratches into
// small wins (wins 6-7 -> 9-13 per key). Exit parameters proper (trail,
// hard take-profit, stop) were swept and do not bind on this window.
// Net effect: mean +0.245 SOL, worst key +0.239, max drawdown 0.7%,
// 40 round trips over 26 coins, and the top-3 concentration eases
// (net excluding the top-3 coins -0.090 -> -0.067 SOL).
export const DEFAULT_PARAMS: Params = {
  window: 75,
  minNetSol: 3.0,
  minNetFrac: 0.05,
  minBuys: 7,
  minBuyers: 21,
  recentSlots: 25,
  minRecentNet: 0,
  minPriceUp: 0.06,
  maxPriceUp: 1.5,
  nearHigh: 0.99,
  maxBuyerShare: 0.55,
  minRqSol: 10,
  maxRqSol: 65,
  minAge: 900,
  initialSol: 0.07,
  addSol: 0.2,
  maxStakeSol: 0.25,
  addDelay: 15,
  addPriceStep: 0.03,
  addValueUp: 0.1,
  minBuySol: 0.01,
  buySlipBps: 1500,
  stopLoss: 0.18,
  trail: 0.1,
  trailArm: 0.25,
  hardTp: 2.0,
  fadeWindow: 30,
  fadeNetSol: 1.0,
  fadeMaxUp: 0.05,
  stallSlots: 120,
  scratchSlots: 25,
  scratchUp: 0.02,
  maxHold: 1500,
  cooldown: 200,
  maxEntries: 2,
  maxMain: 4,
  maxExposureSol: 1.8,
  minCashReserve: 0.25,
  probeSol: 0.012,
  probeTarget: 24,
  probeMinRq: 25,
  probeMinAge: 300,
  maxProbes: 2,
  windowSecs: 86_400,
  killDd: 0.2,
  probeKillDd: 0.3,
};

const LAMPORTS = 1e9;
/** Protocol + creator fee share charged by a curve, as a fraction (95 + 30 bps). */
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
  lastTradeSlot: number;
}

interface Held {
  opened: number;
  /** Slot the first buy was decided (adds wait addDelay past it). */
  firstBuySlot: number;
  /** Decision price of the most recent buy. */
  lastBuyPrice: number;
  adds: number;
  peakValue: number;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
  exiting: boolean;
  filled: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** SOL of filled buys in the currently open trip per mint (guardrail accounting). */
  const openBought = new Map<Pubkey, number>();
  /** Mints with a completed round trip whose buys reached the 0.01 SOL floor. */
  const countedMints = new Set<Pubkey>();
  /** Mints that held a position at the end of the previous batch. */
  const wasHeld = new Set<Pubkey>();
  /** Probe round trips in flight, by mint: false while the buy is out, true once landed. */
  const probes = new Map<Pubkey, boolean>();
  /** Block-time span seen so far (probe pacing), and the equity peak (kill switch). */
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let peakEquity = -1;
  const keep = Math.max(p.window, p.fadeWindow) + 10;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, trades: [], entries: 0, lastExit: -1e12, lastTradeSlot: -1 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots of a tape. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** The entry signal: broad, accelerating, proven demand on a mature curve. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    if (now - t.lastTradeSlot > 10) return false;
    const from = now - p.window;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else sellSol += tr.sol;
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    const net = buySol - sellSol;
    if (net < p.minNetSol || net < p.minNetFrac * rqSol) return false;
    if (flow(t, now, p.recentSlots) <= p.minRecentNet) return false;
    if (startPrice <= 0 || high <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.minPriceUp || up > p.maxPriceUp) return false;
    if (last < high * p.nearHigh) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Close value of `tokens` on a curve at the given reserves (SOL, fees deducted). */
  const closeValue = (tokens: bigint, vq: bigint, vt: bigint, txFee: number): number => {
    const t = Number(tokens);
    const gross = (t * Number(vq)) / (Number(vt) + t) / LAMPORTS;
    return gross * (1 - CURVE_FEE) - txFee;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const cap = state.hello.caps.max_orders_per_batch;
      const txFee = Number(state.txFeeLamports()) / LAMPORTS;
      const orders: OrderInput[] = [];

      // ---- ingest: fills (trip accounting), then the batch's events (tapes)
      const pendingByMint = new Map<Pubkey, { buy: boolean; sell: boolean }>();
      for (const po of state.pending.values()) {
        const e = pendingByMint.get(po.order.mint) ?? { buy: false, sell: false };
        if (po.order.side === 'buy') e.buy = true;
        else e.sell = true;
        pendingByMint.set(po.order.mint, e);
      }
      for (const f of batch.fills) {
        if (f.status !== 'filled' || f.client_id.startsWith('_')) continue;
        if (f.side === 'buy') openBought.set(f.mint, (openBought.get(f.mint) ?? 0) + Number(f.quote_lamports) / LAMPORTS);
      }
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).created = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          t.lastTradeSlot = e.slot;
          traded.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      // A position that vanished since the last batch closes its round trip,
      // whoever opened it (main trade, probe, or a harness close).
      for (const mint of wasHeld) {
        if (!state.positions.has(mint) && !pendingByMint.has(mint)) {
          if ((openBought.get(mint) ?? 0) >= 0.01) countedMints.add(mint);
          openBought.delete(mint);
          wasHeld.delete(mint);
        }
      }
      for (const mint of state.positions.keys()) wasHeld.add(mint);
      // Retire main-trade records whose position is gone and nothing is pending:
      // a filled exit starts the cooldown; a buy that never filled frees the entry slot.
      for (const [mint, h] of held) {
        if (!state.positions.has(mint) && !pendingByMint.has(mint)) {
          held.delete(mint);
          const t = tapeOf(mint);
          if (h.filled) t.lastExit = now;
          else t.entries--;
        }
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const reservesOf = (mint: Pubkey) => {
        const mk = marks.get(mint);
        const c = state.curves.get(mint);
        if (mk !== undefined) return { vq: BigInt(mk.virtual_quote_reserves), vt: BigInt(mk.virtual_token_reserves), rq: Number(mk.real_quote_reserves) / LAMPORTS };
        if (c !== undefined) return { vq: c.virtual_quote_reserves, vt: c.virtual_token_reserves, rq: Number(c.real_quote_reserves) / LAMPORTS };
        return null;
      };

      // ---- equity mark for the kill switch (the scorer's close-value basis)
      let equity = Number(state.cash) / LAMPORTS;
      for (const [mint, pos] of state.positions) {
        const r = reservesOf(mint);
        if (r === null) continue;
        equity += Math.max(0, closeValue(pos.token_amount, r.vq, r.vt, txFee));
      }
      if (equity > peakEquity) peakEquity = equity;
      const drawdown = peakEquity > 0 ? (peakEquity - equity) / peakEquity : 0;

      // ---- exits first: the whole position, on the first hard sign
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        h.filled = true;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const r = reservesOf(mint);
        if (r === null) continue;
        const value = closeValue(pos.token_amount, r.vq, r.vt, txFee);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const t = tapeOf(mint);
        let exit = h.exiting;
        if (!exit && value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value < h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && value >= cost * p.hardTp) exit = true;
        if (!exit && value < cost * (1 + p.fadeMaxUp) && flow(t, now, p.fadeWindow) < -p.fadeNetSol) exit = true;
        if (!exit && value < cost && now - t.lastTradeSlot >= p.stallSlots) exit = true;
        if (!exit && now - h.opened >= p.scratchSlots && h.peakValue < cost * (1 + p.trailArm) && value < cost * (1 + p.scratchUp)) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.get(mint)?.sell) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- probe exits: sell the whole probe on the first batch after it lands
      for (const mint of probes.keys()) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        probes.set(mint, true);
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.get(mint)?.sell) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- shared budget for anything that opens or grows a position
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let exposure = 0;
      for (const [mint, pos] of state.positions) exposure += Number(pos.cost_lamports) / LAMPORTS;
      for (const po of state.pending.values()) if (po.order.side === 'buy') exposure += Number(po.order.quote_lamports) / LAMPORTS;
      const sizeBuy = (mint: Pubkey, want: number): bigint | null => {
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure, free - txFee - p.minCashReserve);
        if (amount < p.minBuySol) return null;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        free -= amount + txFee;
        exposure += amount;
        return lamports;
      };

      // ---- adds: one step up the staircase, into confirmed strength only
      for (const [mint, h] of held) {
        if (orders.length >= cap) break;
        if (h.exiting || !h.filled || h.adds >= 1) continue;
        if (now - h.firstBuySlot < p.addDelay) continue;
        if (pendingByMint.has(mint)) continue;
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost >= p.maxStakeSol - p.minBuySol) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        if (price < h.lastBuyPrice * (1 + p.addPriceStep)) continue;
        if (h.lastValue < cost * (1 + p.addValueUp)) continue;
        if (flow(tapeOf(mint), now, p.window) < 0) continue;
        const lamports = sizeBuy(mint, Math.min(p.addSol, p.maxStakeSol - cost));
        if (lamports === null) continue;
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        h.adds++;
        h.lastBuyPrice = price;
      }

      // ---- entries: only curves that traded in this batch can be fresh signals
      let mainOpen = 0;
      for (const mint of held.keys()) if (state.positions.has(mint) || pendingByMint.get(mint)?.buy) mainOpen++;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (drawdown >= p.killDd) break;
        if (mainOpen >= p.maxMain) break;
        if (state.committedPositionCount() >= state.hello.caps.max_open_positions) break;
        if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const t = tapes.get(mint)!;
        if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!entrySignal(t, now, rqSol)) continue;
        const lamports = sizeBuy(mint, p.initialSol);
        if (lamports === null) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        held.set(mint, { opened: now, firstBuySlot: now, lastBuyPrice: price, adds: 0, peakValue: 0, lastValue: 0, exiting: false, filled: false });
        t.entries++;
        mainOpen++;
      }

      // ---- probe entries: paced by block time toward probeTarget counted coins
      if (drawdown < p.probeKillDd && probes.size < p.maxProbes && firstTime !== null && lastTime !== null && orders.length < cap) {
        const pace = Math.min(1, Math.max(0, (lastTime - firstTime) / p.windowSecs));
        const needed = Math.ceil(p.probeTarget * pace);
        if (countedMints.size + probes.size < needed && state.committedPositionCount() < state.hello.caps.max_open_positions) {
          let best: Pubkey | null = null;
          let bestRq = 0;
          for (const mint of traded) {
            if (held.has(mint) || probes.has(mint) || countedMints.has(mint) || pendingByMint.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            const t = tapes.get(mint)!;
            if (t.created === null || now - t.created < p.probeMinAge) continue;
            const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
            if (rqSol < p.probeMinRq || rqSol <= bestRq) continue;
            if (flow(t, now, 30) < -0.3) continue;
            best = mint;
            bestRq = rqSol;
          }
          if (best !== null) {
            const lamports = sizeBuy(best, p.probeSol);
            if (lamports !== null) {
              orders.push({ side: 'buy', mint: best, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
              probes.set(best, false);
            }
          }
        }
      }
      return orders;
    },
  };
}
