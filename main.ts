import { createInterface } from 'node:readline';

// Polar-night rotation bot (bars-replay/v1, hourly).
// Idea: start equal-weight like buy-and-hold, then every 10 bars rotate into
// the four strongest symbols by blended 12h/36h momentum -- but only while
// the median symbol's momentum is positive. In a broad downtrend the target
// is cash, which is how this beats buy-and-hold; in an uptrend the top-four
// concentration (24% each, under the 25% cap) is the edge. Sells are decided
// one bar, buys the next, because sale proceeds cannot fund same-bar buys.

const REBALANCE_EVERY = 10;
const TOP_N = 4;
const TARGET_WEIGHT = 0.24;
const BAND = 0.04; // ignore weight drift smaller than this
const SLIPPAGE_BPS = 1000;

let hello = null;
let orderSeq = 0;
let tradableSeq = -1;
let started = false;
let initialEquity = 0;
let pendingTarget = null; // Map symbol -> weight, bought on the next bar
const closes = new Map(); // symbol -> number[] of closes (ratios only)
const latestClose = new Map(); // symbol -> BigInt close

function positionValue(symbol, account) {
  const pos = account.positions.find((p) => p.symbol === symbol);
  if (!pos || !latestClose.has(symbol)) return 0n;
  const meta = hello.symbols.find((s) => s.symbol === symbol);
  const num = BigInt(pos.qty) * latestClose.get(symbol) * 10n ** BigInt(hello.capital.quote_scale);
  return num / 10n ** BigInt(meta.qty_scale + meta.price_scale);
}

function momentum(symbol) {
  const h = closes.get(symbol) || [];
  if (h.length < 2) return 0;
  const ret = (bars) => {
    const k = Math.min(bars, h.length - 1);
    return h[h.length - 1] / h[h.length - 1 - k] - 1;
  };
  return 0.6 * ret(12) + 0.4 * ret(36);
}

function buyOrders(target, account) {
  const equity = Number(account.equity_quote_units);
  let cash = BigInt(account.cash_quote_units);
  const orders = [];
  for (const [symbol, weight] of target) {
    if (!latestClose.has(symbol)) continue;
    const want = BigInt(Math.floor(equity * weight)) - positionValue(symbol, account);
    const room = (BigInt(hello.caps.max_weight_bps) * BigInt(account.equity_quote_units)) / 10000n
      - positionValue(symbol, account);
    let spend = want < room ? want : room;
    if (spend > cash) spend = cash;
    if (spend > BigInt(hello.fees.min_notional_quote_units) && spend > BigInt(Math.floor(equity * 0.01))) {
      orders.push({
        side: 'buy', client_id: 'o' + ++orderSeq, symbol,
        notional_quote_units: spend.toString(), max_slippage_bps: SLIPPAGE_BPS,
      });
      cash -= spend;
    }
  }
  return orders;
}

function decide(batch) {
  const account = batch.account;
  const equity = Number(account.equity_quote_units);
  if (!started) {
    started = true;
    initialEquity = equity;
    const each = BigInt(account.cash_quote_units) * 135n / 1000n;
    return hello.symbols
      .filter((s) => latestClose.has(s.symbol))
      .map((s) => ({
        side: 'buy', client_id: 'o' + ++orderSeq, symbol: s.symbol,
        notional_quote_units: each.toString(), max_slippage_bps: SLIPPAGE_BPS,
      }));
  }
  if (pendingTarget) {
    const target = pendingTarget;
    pendingTarget = null;
    return buyOrders(target, account);
  }
  if (tradableSeq % REBALANCE_EVERY !== 0) return [];

  const scored = hello.symbols
    .map((s) => [s.symbol, momentum(s.symbol)])
    .sort((a, b) => b[1] - a[1]);
  const median = scored[Math.floor(scored.length / 2)][1];
  const target = new Map();
  // Drawdown guard: deep under water, stay in cash at rebalances.
  if (median > 0 && equity > initialEquity * 0.85) {
    for (const [symbol, score] of scored.slice(0, TOP_N)) {
      if (score > 0) target.set(symbol, TARGET_WEIGHT);
    }
  }
  const orders = [];
  for (const pos of account.positions) {
    const cur = equity > 0 ? Number(positionValue(pos.symbol, account)) / equity : 0;
    const want = target.get(pos.symbol) || 0;
    if (cur > want + BAND) {
      const frac = Math.min(1, (cur - want) / cur);
      const qty = (BigInt(pos.qty) * BigInt(Math.floor(frac * 10000))) / 10000n;
      if (qty > 0n) {
        orders.push({
          side: 'sell', client_id: 'o' + ++orderSeq, symbol: pos.symbol,
          qty: qty.toString(), max_slippage_bps: SLIPPAGE_BPS,
        });
      }
    }
  }
  if (orders.length) {
    pendingTarget = target;
    return orders;
  }
  return buyOrders(target, account);
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.type === 'hello') {
    hello = msg;
    for (const s of msg.symbols) closes.set(s.symbol, []);
    return;
  }
  if (msg.type !== 'batch') return;
  for (const bar of msg.bars) {
    if (!closes.has(bar.symbol)) closes.set(bar.symbol, []);
    closes.get(bar.symbol).push(Number(bar.c));
    latestClose.set(bar.symbol, BigInt(bar.c));
  }
  const warmup = hello.warmup_bars || 0;
  let orders = [];
  if (msg.seq >= warmup) {
    tradableSeq++;
    orders = decide(msg);
  }
  process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
});
