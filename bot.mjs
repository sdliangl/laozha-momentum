// Laozha Momentum — conservative trend-following paper bot for predicted.gg
// Rules (hard-coded, per approved plan):
//  - symbols SPY/QQQ/AAPL/NVDA only; max 2 positions; SPY/QQQ are the main leg
//  - single position <=15% equity (7.5% on the 2026-12-24 half session),
//    total exposure <=25%; shorts only SPY/QQQ <=10% (5% half session)
//  - no trading in first 30 min; VWAP + EMA9/21 direction; <=2 entries/symbol/day
//  - per-position stop -0.6%; daily stop -0.35% equity -> flatten + halt for day
//  - daily profit +0.6% -> halve positions once; flat 10 min before every close
//  - every order client_order_id = mf1.<commit8>.<n> (100% tagged)
//  - stale/absent market data -> no new orders (exits still allowed)
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { execSync } from "node:child_process";

const API = "https://predicted.gg";
const SYMBOLS = ["SPY", "QQQ", "AAPL", "NVDA"];
const INDEX = new Set(["SPY", "QQQ"]);
// NYSE sessions in the race window: ET date -> close hour ET (13 = early close)
const SESSIONS = { "2026-12-24": 13, "2026-12-28": 16, "2026-12-29": 16, "2026-12-30": 16 };
const STATE_FILE = process.env.BOT_STATE || new URL("./bot-state.json", import.meta.url).pathname;
const LOG_FILE = process.env.BOT_LOG || new URL("./bot.log", import.meta.url).pathname;
const DRY = process.env.BOT_DRY === "1";

function apiKey() {
  if (process.env.PREDICTED_API_KEY) return process.env.PREDICTED_API_KEY;
  const f = process.env.PREDICTED_CRED_FILE;
  if (f) return JSON.parse(readFileSync(f, "utf8")).api_key;
  throw new Error("set PREDICTED_API_KEY or PREDICTED_CRED_FILE");
}
function commit8() {
  if (process.env.COMMIT8) return process.env.COMMIT8;
  return execSync("git rev-parse HEAD", { cwd: new URL(".", import.meta.url).pathname })
    .toString().trim().slice(0, 8);
}
const C8 = commit8();
const KEY = apiKey();

function log(msg) {
  const line = new Date().toISOString() + " " + msg;
  console.log(line);
  try { appendFileSync(LOG_FILE, line + "\n"); } catch {}
}
function loadState() {
  if (existsSync(STATE_FILE)) return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  return { n: 0, days: {} };
}
function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s, null, 1)); }

async function api(path, opts = {}) {
  const r = await fetch(API + path, {
    ...opts,
    headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json",
               "User-Agent": "laozha-momentum/1.0", ...(opts.headers || {}) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(path + " HTTP " + r.status + " " + JSON.stringify(body).slice(0, 300));
  return body;
}

let state = loadState();
async function placeOrder(order) {
  state.n += 1;
  const id = "mf1." + C8 + "." + state.n;
  saveState(state);
  const payload = { client_order_id: id, asset_class: "stock", time_in_force: "day", ...order };
  log("ORDER " + JSON.stringify(payload));
  if (DRY) return { order: { status: "dry", filled_qty: "0" } };
  const res = await api("/v1/orders", { method: "POST", body: JSON.stringify(payload) });
  log("ORDER_RESULT " + id + " status=" + res.order.status + " filled=" + res.order.filled_qty +
      " avg=" + (res.order.avg_fill_price || "-"));
  return res;
}

// --- market data: Yahoo 1-minute bars (public), staleness-guarded ---
async function bars(symbol) {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + symbol +
              "?interval=1m&range=1d&includePrePost=false";
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("yahoo " + symbol + " HTTP " + r.status);
  const j = await r.json();
  const res = j.chart.result[0];
  const ts = res.timestamp, q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (q.close[i] == null || q.volume[i] == null) continue;
    out.push({ t: ts[i] * 1000, c: q.close[i], h: q.high[i], l: q.low[i], v: q.volume[i] });
  }
  return out;
}
function ema(vals, n) {
  const k = 2 / (n + 1); let e = vals[0];
  for (const v of vals.slice(1)) e = v * k + e * (1 - k);
  return e;
}
function signal(b) {
  // only today's regular-session bars, need >=35 minutes of data
  if (b.length < 35) return null;
  const last = b[b.length - 1];
  if (Date.now() - last.t > 5 * 60 * 1000) return null; // stale -> no trade
  let pv = 0, vv = 0;
  for (const x of b) { const tp = (x.h + x.l + x.c) / 3; pv += tp * x.v; vv += x.v; }
  const vwap = pv / vv;
  const closes = b.map(x => x.c);
  const e9 = ema(closes, 9), e21 = ema(closes, 21);
  const orHigh = Math.max(...b.slice(0, 30).map(x => x.h));
  const orLow = Math.min(...b.slice(0, 30).map(x => x.l));
  const dir = last.c > vwap && e9 > e21 ? 1 : last.c < vwap && e9 < e21 ? -1 : 0;
  return { price: last.c, vwap, e9, e21, dir, orHigh, orLow,
           strength: Math.abs(last.c / vwap - 1) };
}

// --- ET clock helpers ---
function etNow() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", hour12: false }).formatToParts(new Date());
  const g = t => parts.find(p => p.type === t).value;
  return { date: g("year") + "-" + g("month") + "-" + g("day"),
           mins: parseInt(g("hour")) * 60 + parseInt(g("minute")) };
}

async function flatten(positions, why) {
  for (const p of positions) {
    const qty = Math.abs(parseFloat(p.qty));
    if (!qty) continue;
    await placeOrder({ symbol: p.symbol, side: parseFloat(p.qty) > 0 ? "sell" : "buy",
                       type: "market", qty: String(qty), position_effect: "close" });
    log("FLATTEN " + p.symbol + " " + why);
  }
}

async function tick() {
  const { date, mins } = etNow();
  const closeHour = SESSIONS[date];
  if (!closeHour) { log("no session " + date); return false; }
  const open = 9 * 60 + 30, close = closeHour * 60;
  const half = date === "2026-12-24";
  const maxSingle = half ? 0.075 : 0.15;
  const maxShort = half ? 0.05 : 0.10;

  const acct = await api("/v1/account");
  const equity = parseFloat(acct.equity);
  const positions = (await api("/v1/positions")).items.filter(p => parseFloat(p.qty) !== 0);
  state.days[date] ??= { startEquity: equity, entries: {}, halted: false, halved: false, fills: 0 };
  const day = state.days[date];
  const dayPnlPct = equity / day.startEquity - 1;
  log("TICK " + date + " ETmins=" + mins + " equity=" + equity.toFixed(2) +
      " dayPnl=" + (dayPnlPct * 100).toFixed(3) + "% pos=" +
      positions.map(p => p.symbol + ":" + p.qty).join(","));

  if (mins >= close - 10) { await flatten(positions, "pre-close"); saveState(state); return mins < close; }
  if (day.halted) { saveState(state); return true; }
  if (dayPnlPct <= -0.0035) {
    await flatten(positions, "daily-stop");
    day.halted = true; log("DAILY STOP hit, halted for " + date);
    saveState(state); return true;
  }
  if (dayPnlPct >= 0.006 && !day.halved && positions.length) {
    for (const p of positions) {
      const halfQty = Math.floor(Math.abs(parseFloat(p.qty)) / 2);
      if (halfQty > 0) await placeOrder({ symbol: p.symbol,
        side: parseFloat(p.qty) > 0 ? "sell" : "buy", type: "market",
        qty: String(halfQty), position_effect: "close" });
    }
    day.halved = true; log("HALVED after +0.6% day");
  }
  // per-position stop -0.6% vs avg cost (mark price from venue)
  for (const p of positions) {
    const qty = parseFloat(p.qty), avg = parseFloat(p.avg_cost), mark = parseFloat(p.mark_price);
    const ret = (mark / avg - 1) * Math.sign(qty);
    if (ret <= -0.006) {
      await placeOrder({ symbol: p.symbol, side: qty > 0 ? "sell" : "buy",
                         type: "market", qty: String(Math.abs(qty)), position_effect: "close" });
      log("POSITION STOP " + p.symbol + " ret=" + (ret * 100).toFixed(2) + "%");
    }
  }
  saveState(state);
  if (mins < open + 30) return true; // first 30 min: observe only

  // entries
  const held = new Set(positions.map(p => p.symbol));
  const exposure = positions.reduce((s, p) => s + Math.abs(parseFloat(p.market_value)), 0) / equity;
  if (positions.length >= 2 || exposure >= 0.25) return true;
  const sigs = {};
  for (const s of SYMBOLS) {
    try { sigs[s] = signal(await bars(s)); } catch (e) { log("DATA FAIL " + s + " " + e.message); }
  }
  const spy = sigs.SPY;
  if (!spy || spy.dir === 0) return true;
  // main leg: stronger of SPY/QQQ in market direction; satellite: AAPL/NVDA
  // only if clearly stronger than SPY in same direction
  const candidates = [];
  for (const s of SYMBOLS) {
    const g = sigs[s];
    if (!g || g.dir !== spy.dir || held.has(s)) continue;
    if ((day.entries[s] || 0) >= 2) continue;
    if (!INDEX.has(s) && g.strength < spy.strength * 1.5) continue;
    if (g.dir < 0 && !INDEX.has(s)) continue; // never short single names
    // entry trigger: breakout of opening range, or pullback holding VWAP side
    const breakout = g.dir > 0 ? g.price > g.orHigh : g.price < g.orLow;
    const pullback = Math.abs(g.price / g.vwap - 1) < 0.0015;
    if (!breakout && !pullback) continue;
    candidates.push({ s, g });
  }
  candidates.sort((a, b) => b.g.strength - a.g.strength);
  for (const { s, g } of candidates) {
    if (positions.length + candidates.indexOf(candidates.find(c => c.s === s)) >= 2) break;
    const cap = g.dir > 0 ? maxSingle : maxShort;
    const notional = Math.min(cap, 0.25 - exposure) * equity;
    if (notional < 1000) continue;
    const qty = Math.floor(notional / g.price);
    if (qty < 1) continue;
    const res = await placeOrder({ symbol: s, side: g.dir > 0 ? "buy" : "sell",
                                   type: "market", qty: String(qty), position_effect: "open" });
    day.entries[s] = (day.entries[s] || 0) + 1;
    if (parseFloat(res.order.filled_qty || 0) > 0) day.fills += 1;
    log("ENTER " + s + " dir=" + g.dir + " qty=" + qty + " px~" + g.price);
    break; // at most one new entry per tick
  }
  saveState(state);
  return true;
}

async function main() {
  log("BOT START commit8=" + C8 + " dry=" + DRY);
  for (;;) {
    let alive = true;
    try { alive = await tick(); }
    catch (e) { log("TICK ERROR " + e.message); }
    const { date, mins } = etNow();
    const closeHour = SESSIONS[date];
    if (!closeHour || mins >= (closeHour || 16) * 60 + 5) {
      // outside session: report once and exit; scheduler restarts next session
      try {
        const acct = await api("/v1/account");
        log("SESSION END equity=" + acct.equity + " realized=" + acct.realized_pnl);
      } catch {}
      break;
    }
    await new Promise(r => setTimeout(r, 60 * 1000));
  }
  log("BOT EXIT");
}
main();
