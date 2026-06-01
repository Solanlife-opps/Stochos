/**
 * Risk guards — the pro-grade safety layer that wraps every trade idea.
 *
 * Each guard returns a structured result with:
 *   - level: 'ok' | 'caution' | 'block'
 *   - reason: plain-English explanation
 *   - data: numbers for the UI to render
 *
 * Composed together by `evaluateTrade()` and `evaluatePortfolio()`.
 */

// ─── Event calendar (2026) ───
// Hardcoded for now; replace with API in v2.
const US_EVENTS_2026 = [
  // FOMC meetings (2-day, flag the second day)
  { date: '2026-01-28', name: 'FOMC decision', severity: 'high' },
  { date: '2026-03-18', name: 'FOMC decision', severity: 'high' },
  { date: '2026-04-29', name: 'FOMC decision', severity: 'high' },
  { date: '2026-06-17', name: 'FOMC decision', severity: 'high' },
  { date: '2026-07-29', name: 'FOMC decision', severity: 'high' },
  { date: '2026-09-16', name: 'FOMC decision', severity: 'high' },
  { date: '2026-10-28', name: 'FOMC decision', severity: 'high' },
  { date: '2026-12-16', name: 'FOMC decision', severity: 'high' },
  // Triple witching (quarterly options/futures expiry)
  { date: '2026-03-20', name: 'Triple witching expiry', severity: 'medium' },
  { date: '2026-06-19', name: 'Triple witching expiry', severity: 'medium' },
  { date: '2026-09-18', name: 'Triple witching expiry', severity: 'medium' },
  { date: '2026-12-18', name: 'Triple witching expiry', severity: 'medium' },
]

const NSE_EVENTS_2026 = [
  // RBI MPC meetings (3-day, flag the final day where rate decision is announced)
  { date: '2026-02-06', name: 'RBI rate decision', severity: 'high' },
  { date: '2026-04-09', name: 'RBI rate decision', severity: 'high' },
  { date: '2026-06-05', name: 'RBI rate decision', severity: 'high' },
  { date: '2026-08-07', name: 'RBI rate decision', severity: 'high' },
  { date: '2026-10-08', name: 'RBI rate decision', severity: 'high' },
  { date: '2026-12-04', name: 'RBI rate decision', severity: 'high' },
  // Budget
  { date: '2026-02-01', name: 'Union Budget', severity: 'high' },
  // F&O expiry (last Thursday of month — approximate; indices)
  { date: '2026-01-29', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-02-26', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-03-26', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-04-30', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-05-28', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-06-25', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-07-30', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-08-27', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-09-24', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-10-29', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-11-26', name: 'F&O monthly expiry', severity: 'medium' },
  { date: '2026-12-31', name: 'F&O monthly expiry', severity: 'medium' },
]

// Add automatic monthly OPEX for US (3rd Friday)
function addUSMonthlyOpex(year) {
  const events = []
  for (let month = 0; month < 12; month++) {
    // Find first Friday, then add 14 days for 3rd Friday
    const first = new Date(year, month, 1)
    const firstFridayOffset = (5 - first.getDay() + 7) % 7
    const thirdFriday = new Date(year, month, 1 + firstFridayOffset + 14)
    events.push({
      date: thirdFriday.toISOString().slice(0, 10),
      name: 'Monthly options expiry',
      severity: 'low',
    })
  }
  return events
}

const ALL_US_EVENTS = [...US_EVENTS_2026, ...addUSMonthlyOpex(2026)]

function getEvents(market) {
  return market === 'nse' ? NSE_EVENTS_2026 : ALL_US_EVENTS
}


/** Guard 1: Event risk — is this trade opening near a major event? */
export function eventRiskGuard({ market = 'us', holdDays = 14 }) {
  const today = new Date().toISOString().slice(0, 10)
  const todayTs = new Date(today).getTime()
  const horizonTs = todayTs + holdDays * 86400000

  const events = getEvents(market)
  const hits = events
    .map(e => ({ ...e, ts: new Date(e.date).getTime() }))
    .filter(e => e.ts >= todayTs && e.ts <= horizonTs)
    .sort((a, b) => a.ts - b.ts)

  if (hits.length === 0) return { level: 'ok', reason: '', events: [] }

  const next = hits[0]
  const daysAway = Math.round((next.ts - todayTs) / 86400000)

  if (next.severity === 'high' && daysAway <= 2) {
    return {
      level: 'block',
      reason: `${next.name} in ${daysAway} day${daysAway === 1 ? '' : 's'} — pros don't open new positions this close to a binary event.`,
      events: hits,
    }
  }
  if (next.severity === 'high' && daysAway <= 7) {
    return {
      level: 'caution',
      reason: `${next.name} in ${daysAway} days — expect elevated volatility. Consider smaller size or waiting.`,
      events: hits,
    }
  }
  if (next.severity === 'medium' && daysAway <= 3) {
    return {
      level: 'caution',
      reason: `${next.name} in ${daysAway} days — option-driven volatility may move the underlying.`,
      events: hits,
    }
  }
  return { level: 'ok', reason: '', events: hits }
}


/** Guard 2: Regime-aware sizing — scale risk by regime quality */
export function regimeSizingGuard({ regime }) {
  if (!regime || regime.regime === 'unknown') {
    return { level: 'ok', multiplier: 1.0, reason: '' }
  }
  const r = regime.regime
  const map = {
    bull: { multiplier: 1.0, reason: '' },
    range: { multiplier: 0.7, reason: 'Choppy regime — size down 30%' },
    overbought: { multiplier: 0.5, reason: 'Overbought regime — size down 50%, expect mean reversion' },
    oversold: { multiplier: 0.6, reason: 'Oversold regime — bottoming risk, size down 40%' },
    bear: { multiplier: 0.3, reason: 'Bearish regime — size down 70%, prefer hedges over longs' },
  }
  const m = map[r] || { multiplier: 1.0, reason: '' }
  return {
    level: m.multiplier < 0.8 ? 'caution' : 'ok',
    multiplier: m.multiplier,
    reason: m.reason,
  }
}


/** Guard 3: Liquidity — won't this size move the market? */
export function liquidityGuard({ shares, avgVolume }) {
  if (!shares || !avgVolume) return { level: 'ok', reason: '' }
  const pctOfADV = (shares / avgVolume) * 100
  if (pctOfADV >= 5) {
    return {
      level: 'block',
      reason: `Position is ${pctOfADV.toFixed(1)}% of average daily volume — too illiquid for this size. Reduce shares or pick a more liquid name.`,
      pctOfADV,
    }
  }
  if (pctOfADV >= 1) {
    return {
      level: 'caution',
      reason: `Position is ${pctOfADV.toFixed(2)}% of average daily volume — expect slippage on entry/exit.`,
      pctOfADV,
    }
  }
  return { level: 'ok', reason: '', pctOfADV }
}


/** Guard 4: Sector concentration — are open positions too correlated? */
export function sectorConcentrationGuard({ openTrades, proposedSector }) {
  if (!openTrades || openTrades.length === 0) {
    return { level: 'ok', reason: '', counts: {} }
  }
  const counts = {}
  for (const t of openTrades) {
    const s = t.sector || 'Unknown'
    counts[s] = (counts[s] || 0) + 1
  }
  const total = openTrades.length

  // Effective check: if proposed sector would push concentration > 40%
  if (proposedSector) {
    const projected = ((counts[proposedSector] || 0) + 1) / (total + 1)
    if (projected > 0.4 && (counts[proposedSector] || 0) >= 2) {
      return {
        level: 'caution',
        reason: `You already have ${counts[proposedSector]} open ${proposedSector} positions. Adding another concentrates ${(projected * 100).toFixed(0)}% in one sector — not 1% portfolio risk, but a sector bet.`,
        counts,
      }
    }
  }

  // General check
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  if (top && top[1] / total > 0.5) {
    return {
      level: 'caution',
      reason: `${Math.round((top[1] / total) * 100)}% of open positions are in ${top[0]} — diversify across sectors.`,
      counts,
    }
  }

  return { level: 'ok', reason: '', counts }
}


/** Guard 5: Drawdown circuit breaker — am I down too much from peak? */
export function drawdownGuard({ equityCurve, currentUnrealized = 0 }) {
  if (!equityCurve || equityCurve.length === 0) {
    return { level: 'ok', reason: '', drawdownPct: 0, peak: 0, current: 0 }
  }
  const peak = Math.max(0, ...equityCurve.map(p => p.cumulative))
  const lastRealized = equityCurve[equityCurve.length - 1]?.cumulative || 0
  const current = lastRealized + currentUnrealized

  if (peak <= 0) {
    return { level: 'ok', reason: '', drawdownPct: 0, peak, current }
  }
  const drawdownPct = ((peak - current) / Math.max(peak, 1)) * 100

  if (drawdownPct >= 20) {
    return {
      level: 'block',
      reason: `You're down ${drawdownPct.toFixed(1)}% from peak. Stop opening new positions and review the journal — something is structurally wrong with the recent setups.`,
      drawdownPct, peak, current,
    }
  }
  if (drawdownPct >= 10) {
    return {
      level: 'caution',
      reason: `Down ${drawdownPct.toFixed(1)}% from peak. Reduce position size by half until you make new equity highs — this is the discipline that separates pros from amateurs.`,
      drawdownPct, peak, current,
    }
  }
  return { level: 'ok', reason: '', drawdownPct, peak, current }
}


/** Guard 6: Trade plan freshness — has price drifted since plan was generated? */
export function freshnessGuard({ planEntryMid, currentPrice, planAgeMinutes }) {
  if (!planEntryMid || !currentPrice) return { level: 'ok', reason: '' }
  const drift = ((currentPrice - planEntryMid) / planEntryMid) * 100
  const absDrift = Math.abs(drift)

  if (absDrift >= 3) {
    return {
      level: 'block',
      reason: `Price has moved ${drift > 0 ? '+' : ''}${drift.toFixed(2)}% since this plan was generated. Recompute the entry/stop — old levels are stale.`,
      drift,
    }
  }
  if (absDrift >= 1.5) {
    return {
      level: 'caution',
      reason: `Price has moved ${drift > 0 ? '+' : ''}${drift.toFixed(2)}% since this plan was generated. Verify the entry zone is still valid.`,
      drift,
    }
  }
  return { level: 'ok', reason: '', drift }
}


/** Combined evaluation: run all per-trade guards. */
export function evaluateTrade({
  trade,        // { ticker, sector, shares, avgVolume, planEntryMid, currentPrice, holdDays, market }
  regime,
  openTrades = [],
}) {
  const checks = {
    event: eventRiskGuard({ market: trade.market, holdDays: trade.holdDays }),
    regime: regimeSizingGuard({ regime }),
    liquidity: liquidityGuard({ shares: trade.shares, avgVolume: trade.avgVolume }),
    sector: sectorConcentrationGuard({ openTrades, proposedSector: trade.sector }),
    freshness: freshnessGuard({
      planEntryMid: trade.planEntryMid,
      currentPrice: trade.currentPrice,
    }),
  }

  const levels = Object.values(checks).map(c => c.level)
  const overall = levels.includes('block') ? 'block'
    : levels.includes('caution') ? 'caution'
    : 'ok'

  // Combined size multiplier (regime × any caution dampening)
  const sizeMultiplier = checks.regime.multiplier || 1.0

  return { overall, sizeMultiplier, checks }
}


/** Portfolio-level evaluation: drawdown + concentration */
export function evaluatePortfolio({ equityCurve, openTrades, currentUnrealized = 0 }) {
  return {
    drawdown: drawdownGuard({ equityCurve, currentUnrealized }),
    concentration: sectorConcentrationGuard({ openTrades }),
  }
}
