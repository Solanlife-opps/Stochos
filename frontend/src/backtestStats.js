/**
 * Per-ticker historical backtest stats — surfaces on recommendation cards.
 *
 * Loads /api/edge-lab/results once per (market, mode) and caches per-ticker
 * stats so every card can show "Historically on this ticker: X trades · Y% · Z R".
 *
 * Maps the scan_type from a stock card to the corresponding backtest mode.
 */
import { useEffect, useState } from 'react'
import { API_BASE } from './config'

// Module-level cache: cache[market][mode] → { per_ticker: {...}, totals: {...} }
const cache = {}

// Map UI scan_type → backtest mode (some scan modes don't have a backtest;
// fall back to the closest analog when reasonable).
const SCAN_TO_BACKTEST_MODE = {
  swing_trade: 'swing_trade',
  mean_reversion: 'mean_reversion',
  momentum: 'momentum',
  covered_call: 'covered_call',
  // No direct backtest for these — use the most similar one:
  growth_10x: 'momentum',         // both chase strong uptrends
  value: 'mean_reversion',        // both pick at lows
  short_squeeze: 'momentum',
  day_trade: 'momentum',
}

async function fetchResults(market, mode) {
  const key = `${market}|${mode}`
  if (cache[key]) return cache[key]
  try {
    const r = await fetch(`${API_BASE}/edge-lab/results?market=${market}&mode=${mode}`)
    if (!r.ok) throw new Error('not ok')
    const d = await r.json()
    cache[key] = {
      per_ticker: d.per_ticker || {},
      win_rate: d.win_rate,
      total_trades: d.total_trades,
      expectancy_r: d.expectancy_r,
      sharpe: d.sharpe,
    }
    return cache[key]
  } catch {
    cache[key] = { per_ticker: {}, win_rate: null, total_trades: 0 }
    return cache[key]
  }
}

/** Sync lookup if already cached. Returns null if not yet loaded. */
export function getCachedTickerStats({ ticker, market, scanType }) {
  if (!ticker || !market || !scanType) return null
  const mode = SCAN_TO_BACKTEST_MODE[scanType] || 'swing_trade'
  const key = `${market}|${mode}`
  const data = cache[key]
  if (!data) return null
  // Normalize ticker for NSE (".NS" suffix may or may not be in cache)
  const t = ticker.toUpperCase()
  const variants = market === 'nse' ? [t, `${t}.NS`, t.replace('.NS', '')] : [t]
  for (const v of variants) {
    if (data.per_ticker[v]) {
      return { ...data.per_ticker[v], mode, strategyTotals: data }
    }
  }
  return { ticker: t, trades: 0, win_rate: 0, mode, strategyTotals: data }
}

/** React hook: returns stats for a single ticker/strategy, loading on first call. */
export function useTickerBacktestStats({ ticker, market, scanType }) {
  const [stats, setStats] = useState(() => getCachedTickerStats({ ticker, market, scanType }))
  const mode = SCAN_TO_BACKTEST_MODE[scanType] || 'swing_trade'

  useEffect(() => {
    if (!ticker || !market || !scanType) return
    let cancelled = false
    fetchResults(market, mode).then(() => {
      if (!cancelled) setStats(getCachedTickerStats({ ticker, market, scanType }))
    })
    return () => { cancelled = true }
  }, [ticker, market, mode, scanType])

  return stats
}

/** Preload backtest results for a list of (ticker, market, scanType) — fire-and-forget. */
export function preloadBacktestStats(items) {
  const seen = new Set()
  for (const it of items) {
    const mode = SCAN_TO_BACKTEST_MODE[it.scanType] || 'swing_trade'
    const key = `${it.market}|${mode}`
    if (seen.has(key)) continue
    seen.add(key)
    fetchResults(it.market, mode)
  }
}
