import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Sunrise, Sparkles, TrendingUp, Target, Shield,
  ArrowRight, BookOpen, Loader2, Activity,
} from 'lucide-react'
import { useMarket } from '../MarketContext'
import { useAuth } from '../AuthContext'
import { useNav } from '../App'
import { useTradeSettings, computePositionSize } from '../TradeSettingsContext'
import { API_BASE } from '../config'
import { logTrade, listTrades, computeStats, strategyBreakdown, buildEquityCurve, computeLivePnL } from '../journalStore'
import { evaluateTrade, evaluatePortfolio } from '../riskGuards'
import { useTickerBacktestStats, preloadBacktestStats } from '../backtestStats'
import { AlertTriangle, ShieldAlert, ShieldCheck, History as HistoryIcon } from 'lucide-react'

function cur(market) { return market === 'nse' ? '₹' : '$' }
function fmt(n, sym) {
  if (n == null) return '—'
  return `${sym}${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
}
function fmtMoney(n, sym) {
  if (n == null) return '—'
  const abs = Math.abs(n)
  if (abs >= 10000000) return `${sym}${(n / 10000000).toFixed(1)}Cr`
  if (abs >= 100000) return `${sym}${(n / 100000).toFixed(1)}L`
  if (abs >= 1000) return `${sym}${(n / 1000).toFixed(1)}K`
  return `${sym}${Math.round(n)}`
}

function timeOfDayGreeting() {
  const h = new Date().getHours()
  if (h < 5) return 'Trading late'
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

function todayStr() {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  })
}

function RegimePill({ regime }) {
  if (!regime || regime.regime === 'unknown') return null
  return (
    <div className="brief-regime-pill" style={{ borderColor: regime.color + '60', background: regime.color + '15' }}>
      <span className="brief-regime-dot" style={{ background: regime.color }} />
      <span style={{ color: regime.color, fontWeight: 600 }}>{regime.label}</span>
      <span className="brief-regime-meta">
        · {regime.index} {regime.index_price?.toLocaleString()}
        · RSI {regime.rsi}
        · 1M <span className={regime.chg_1m >= 0 ? 'pos' : 'neg'}>
          {regime.chg_1m >= 0 ? '+' : ''}{regime.chg_1m}%
        </span>
      </span>
    </div>
  )
}

function GuardChip({ check, label }) {
  if (!check || check.level === 'ok') return null
  const cls = check.level === 'block' ? 'block' : 'caution'
  return (
    <div className={`brief-guard-chip ${cls}`}>
      <AlertTriangle size={11} />
      <span><strong>{label}:</strong> {check.reason}</span>
    </div>
  )
}

// ─── Historical backtest stats footer — shown on every recommendation card ───
function HistoricalStats({ ticker, market, scanType, compact = false }) {
  const stats = useTickerBacktestStats({ ticker, market, scanType })
  if (!stats || stats.trades === 0) {
    // No history → show strategy-level totals if available as context
    if (stats?.strategyTotals?.total_trades) {
      const s = stats.strategyTotals
      return (
        <div className={`hist-stats ${compact ? 'compact' : ''} muted`}>
          <HistoryIcon size={11} />
          <span>
            No prior <strong>{ticker}</strong> trades.
            {' '}Strategy-wide: <strong>{s.win_rate}%</strong> over {s.total_trades} trades · {s.expectancy_r >= 0 ? '+' : ''}{s.expectancy_r}R avg
          </span>
        </div>
      )
    }
    return null
  }
  const winColor = stats.win_rate >= 60 ? '#4ade80' : stats.win_rate >= 45 ? '#a3e635' : '#fbbf24'
  const rColor = stats.avg_r > 0 ? '#4ade80' : '#f87171'
  return (
    <div className={`hist-stats ${compact ? 'compact' : ''}`}>
      <HistoryIcon size={11} />
      <span className="hist-stats-label">5y backtest on <strong>{ticker}</strong>:</span>
      <span className="hist-stats-pill" style={{ color: winColor, borderColor: winColor + '50', background: winColor + '12' }}>
        {stats.win_rate}% win
      </span>
      <span className="hist-stats-meta">
        {stats.trades} trade{stats.trades === 1 ? '' : 's'} ·
        <span style={{ color: rColor, fontWeight: 600 }}>
          {' '}{stats.avg_r >= 0 ? '+' : ''}{stats.avg_r}R avg
        </span>
        {' '}· best {stats.best_r >= 0 ? '+' : ''}{stats.best_r}R / worst {stats.worst_r}R
      </span>
    </div>
  )
}

function HeroTradeCard({ stock, sym, market, onTake, onAskMore, regime, openTrades }) {
  const { portfolio, riskPct } = useTradeSettings(market)
  const plan = stock?.trade_plan
  if (!plan || plan.action !== 'buy') return null

  // Compute hold days from hold_time string ("1-3 days" → 3, "1-4 weeks" → 28)
  const holdDays = /week/i.test(plan.hold_time)
    ? (parseInt(plan.hold_time.match(/\d+/g)?.pop()) || 1) * 7
    : (parseInt(plan.hold_time.match(/\d+/g)?.pop()) || 3)

  // Initial size with no regime adjustment
  const baseSize = computePositionSize(plan, portfolio, riskPct)

  // Run guards
  const guards = evaluateTrade({
    trade: {
      ticker: stock.ticker,
      market: stock.market,
      sector: stock.sector,
      shares: baseSize?.shares,
      avgVolume: stock.avg_volume,
      planEntryMid: (plan.entry_low + plan.entry_high) / 2,
      currentPrice: stock.price,  // freshness check
      holdDays,
    },
    regime,
    openTrades,
  })

  // Apply regime-aware multiplier to actual position size
  const effectiveRiskPct = riskPct * guards.sizeMultiplier
  const size = computePositionSize(plan, portfolio, effectiveRiskPct)

  return (
    <div className="brief-hero-trade">
      <div className="brief-hero-top">
        <span className="brief-hero-eyebrow">📈 Also consider · Growth Bet</span>
        <span className="brief-hero-score">Score {stock.scan_score}</span>
      </div>
      <div className="brief-hero-ticker-row">
        <div className="brief-hero-ticker">{stock.ticker}</div>
        <div className="brief-hero-strategy">{stock.scan_label}</div>
      </div>
      <div className="brief-hero-name">{stock.name}</div>

      <div className="brief-hero-trade-grid">
        <div className="brief-hero-trade-cell buy">
          <span className="brief-hero-cell-label">Buy zone</span>
          <span className="brief-hero-cell-val">
            {fmt(plan.entry_low, sym)} – {fmt(plan.entry_high, sym)}
          </span>
        </div>
        <div className="brief-hero-trade-cell stop">
          <span className="brief-hero-cell-label">Stop loss</span>
          <span className="brief-hero-cell-val">
            {fmt(plan.stop_loss, sym)} <span className="neg">(-{plan.risk_pct}%)</span>
          </span>
        </div>
        <div className="brief-hero-trade-cell target">
          <span className="brief-hero-cell-label">Target</span>
          <span className="brief-hero-cell-val">
            {fmt(plan.target_2, sym)} <span className="pos">(+{plan.reward_2_pct}%)</span>
          </span>
        </div>
      </div>

      {size && (
        <div className="brief-hero-sizing">
          <strong>Buy {size.shares} shares</strong> · {fmtMoney(size.capitalUsed, sym)} ·
          Risk {fmtMoney(size.totalRisk, sym)} ({size.riskOfPortfolio}% of portfolio) ·
          Hold {plan.hold_time}
          {guards.sizeMultiplier < 1 && (
            <span className="brief-hero-size-adj">
              {' '}· Size reduced to {(guards.sizeMultiplier * 100).toFixed(0)}% (regime adjustment)
            </span>
          )}
        </div>
      )}

      {/* Per-trade risk guards */}
      {(guards.overall !== 'ok') && (
        <div className="brief-guard-stack">
          <GuardChip check={guards.checks.event} label="Event risk" />
          <GuardChip check={guards.checks.regime} label="Regime" />
          <GuardChip check={guards.checks.liquidity} label="Liquidity" />
          <GuardChip check={guards.checks.sector} label="Concentration" />
          <GuardChip check={guards.checks.freshness} label="Plan freshness" />
        </div>
      )}

      {/* Historical backtest stats — proof this setup has worked on this ticker */}
      <HistoricalStats ticker={stock.ticker} market={stock.market} scanType={stock.scan_type} />

      <div className="brief-hero-actions">
        <button
          className="btn btn-primary brief-hero-btn-primary"
          onClick={() => onTake(stock, plan, size)}
          disabled={guards.overall === 'block'}
          title={guards.overall === 'block' ? 'A guard is blocking this trade — see warnings above' : ''}
        >
          <BookOpen size={14} /> {guards.overall === 'block' ? 'Blocked — see warnings' : "I'll take this trade"}
        </button>
        <button className="btn btn-outline brief-hero-btn-secondary" onClick={() => onAskMore(stock)}>
          <Sparkles size={14} /> Ask AI more
        </button>
      </div>
    </div>
  )
}

// ─── Income Play hero — top covered call by risk-adjusted income ───
// ─── High-probability options grid — compact tile + container ───

function strategyBadge(strategy) {
  const s = (strategy || '').toLowerCase()
  if (s.includes('cover')) return { label: 'COVERED CALL', color: '#fbbf24' }
  if (s.includes('naked')) return { label: 'CASH-SECURED PUT', color: '#a78bfa' }
  if (s.includes('leap') || s.includes('pmcc')) return { label: 'LEAPS / PMCC', color: '#60a5fa' }
  if (s.includes('spread') || s.includes('condor')) return { label: 'CREDIT SPREAD', color: '#34d399' }
  return { label: (strategy || 'OPTIONS').toUpperCase(), color: '#94a3b8' }
}

function IncomeTile({ play, sym, market, onTake, onAskMore }) {
  const prob = play.probability_of_profit
  const probColor = prob >= 80 ? '#4ade80' : prob >= 70 ? '#a3e635' : '#fbbf24'
  const badge = strategyBadge(play.strategy_label || 'Covered Call')
  const totalPremium = play.premium * 100
  const capital = play.underlying_price * 100

  return (
    <div className="opt-tile">
      <div className="opt-tile-header">
        <div className="opt-tile-ticker-row">
          <span className="opt-tile-ticker">{play.ticker}</span>
          <span className="opt-tile-strategy" style={{ color: badge.color, background: badge.color + '14', borderColor: badge.color + '40' }}>
            {badge.label}
          </span>
        </div>
        <span className="opt-tile-prob" style={{ color: probColor, borderColor: probColor + '50', background: probColor + '12' }}>
          {prob}%
        </span>
      </div>

      <div className="opt-tile-action">
        Sell <strong>{sym}{play.strike}</strong> · <strong>{play.dte}d</strong>
      </div>

      <div className="opt-tile-stats">
        <div className="opt-tile-stat">
          <span className="opt-tile-stat-label">Premium</span>
          <span className="opt-tile-stat-val pos">{sym}{play.premium.toFixed(2)}</span>
        </div>
        <div className="opt-tile-stat">
          <span className="opt-tile-stat-label">Annualized</span>
          <span className="opt-tile-stat-val pos">+{play.annualized_yield_pct}%</span>
        </div>
        <div className="opt-tile-stat">
          <span className="opt-tile-stat-label">OTM</span>
          <span className="opt-tile-stat-val">{play.otm_pct}%</span>
        </div>
      </div>

      <div className="opt-tile-cap">
        Capital: {fmtMoney(capital, sym)} · Earns {fmtMoney(totalPremium, sym)}/contract
        {play.isSynthetic && <span className="opt-tile-synth"> · ⚠ modeled</span>}
      </div>

      <div className="opt-tile-actions">
        <button className="opt-tile-btn-take" onClick={() => onTake(play)}>📓 Log this</button>
        <button className="opt-tile-btn-ask" onClick={() => onAskMore(play)}>✨ Ask AI</button>
      </div>
    </div>
  )
}

function HighProbabilityOptionsGrid({ plays, sym, market, onTake, onAskMore }) {
  if (!plays || plays.length === 0) return null
  return (
    <div className="opt-grid-section">
      <div className="opt-grid-header">
        <div>
          <h3 className="opt-grid-title">💰 High-Probability Options Plays</h3>
          <p className="opt-grid-sub">
            Ranked by <strong>risk-adjusted income</strong> (probability × annualized yield) ·
            All have ≥60% probability of full premium based on delta
          </p>
        </div>
        <span className="opt-grid-count">{plays.length} setups</span>
      </div>
      <div className="opt-grid">
        {plays.map((p, i) => (
          <IncomeTile
            key={`${p.ticker}-${p.strike}-${i}`}
            play={p}
            sym={sym}
            market={market}
            onTake={onTake}
            onAskMore={onAskMore}
          />
        ))}
      </div>
    </div>
  )
}

function IncomeHeroCard({ play, sym, market, onTake, onAskMore }) {
  if (!play) return null
  const prob = play.probability_of_profit
  const totalPremium = play.premium * 100
  const sharesNeeded = 100  // one contract = 100 shares
  const capitalAtRisk = play.underlying_price * 100 || 0

  // Probability tier color
  const probColor = prob >= 80 ? '#4ade80' : prob >= 70 ? '#a3e635' : '#fbbf24'

  return (
    <div className="brief-income-hero">
      <div className="brief-hero-top">
        <span className="brief-income-eyebrow">💰 Today's #1 Play · Premium Income</span>
        <span className="brief-income-prob" style={{ color: probColor, borderColor: probColor + '50', background: probColor + '15' }}>
          {prob}% probability
        </span>
      </div>

      <div className="brief-hero-ticker-row">
        <div className="brief-hero-ticker">{play.ticker}</div>
        <div className="brief-income-strategy">COVERED CALL</div>
      </div>
      <div className="brief-income-action">
        Sell <strong>{sym}{play.strike}</strong> call · <strong>{play.dte} days</strong> to expiry
      </div>

      <div className="brief-income-stats">
        <div className="brief-income-stat">
          <span className="brief-income-stat-label">Premium collected</span>
          <span className="brief-income-stat-val pos">
            {sym}{play.premium.toFixed(2)}/share
            <span className="brief-income-stat-sub">{sym}{totalPremium.toFixed(0)} per contract</span>
          </span>
        </div>
        <div className="brief-income-stat">
          <span className="brief-income-stat-label">Annualized yield</span>
          <span className="brief-income-stat-val pos">+{play.annualized_yield_pct}%</span>
        </div>
        <div className="brief-income-stat">
          <span className="brief-income-stat-label">OTM buffer</span>
          <span className="brief-income-stat-val">{play.otm_pct}%</span>
        </div>
        <div className="brief-income-stat">
          <span className="brief-income-stat-label">If unchanged</span>
          <span className="brief-income-stat-val pos">+{((play.premium / play.underlying_price) * 100).toFixed(2)}%</span>
        </div>
      </div>

      <div className="brief-income-note">
        <strong>How this works:</strong> You buy 100 shares of {play.ticker}
        ({sym}{(play.underlying_price * 100 / 1000).toFixed(1)}K capital) and sell one call.
        If {play.ticker} stays below {sym}{play.strike} for {play.dte} days, you keep the full
        {' '}{sym}{totalPremium.toFixed(0)} premium ({prob}% historical probability based on delta).
        If it rallies above, you sell your shares at {sym}{play.strike} — still a profit.
      </div>

      {play.isSynthetic && (
        <div className="brief-income-synthetic-note">
          <strong>⚠️ Estimated premium</strong> — NSE options chains aren't available via our data source.
          {' '}This call premium is computed using a 5-year-validated ATR-based pricing model
          {' '}(see Edge Lab → Covered Calls for the backtest). When you sell this on Zerodha/Sensibull,
          {' '}check the live quote — actual premium may vary ±15%.
        </div>
      )}

      {/* Historical CC backtest stats for THIS ticker */}
      <HistoricalStats ticker={play.ticker} market={market} scanType="covered_call" />

      <div className="brief-hero-actions">
        <button className="btn btn-primary brief-hero-btn-primary brief-income-btn" onClick={() => onTake(play)}>
          <BookOpen size={14} /> Log this income play
        </button>
        <button className="btn btn-outline brief-hero-btn-secondary" onClick={() => onAskMore(play)}>
          <Sparkles size={14} /> Ask AI more
        </button>
      </div>
    </div>
  )
}

function SecondaryTradeCard({ stock, sym, market, onTake }) {
  const { portfolio, riskPct } = useTradeSettings(market)
  const plan = stock?.trade_plan
  if (!plan) return null
  const size = plan.action === 'buy' ? computePositionSize(plan, portfolio, riskPct) : null

  return (
    <div className="brief-mini-card">
      <div className="brief-mini-header">
        <span className="brief-mini-ticker">{stock.ticker}</span>
        <span className="brief-mini-score">{stock.scan_score}</span>
      </div>
      <div className="brief-mini-strategy">{stock.scan_label}</div>
      {plan.action === 'wait' ? (
        <div className="brief-mini-wait">⏸ {plan.reason}</div>
      ) : (
        <>
          <div className="brief-mini-prices">
            <div className="brief-mini-price-row">
              <span>Buy</span>
              <strong>{fmt((plan.entry_low + plan.entry_high) / 2, sym)}</strong>
            </div>
            <div className="brief-mini-price-row">
              <span>Stop / Target</span>
              <strong>
                <span className="neg">{fmt(plan.stop_loss, sym)}</span>
                {' / '}
                <span className="pos">{fmt(plan.target_2, sym)}</span>
              </strong>
            </div>
          </div>
          {size && (
            <div className="brief-mini-sizing">
              {size.shares} sh · Risk {fmtMoney(size.totalRisk, sym)}
            </div>
          )}
          {/* Per-ticker history compact */}
          <HistoricalStats ticker={stock.ticker} market={stock.market} scanType={stock.scan_type} compact />
          <button className="brief-mini-take-btn" onClick={() => onTake(stock, plan, size)}>
            Take this →
          </button>
        </>
      )}
    </div>
  )
}

export default function Brief() {
  const { market, isNse } = useMarket()
  const { user } = useAuth()
  const nav = useNav()
  const sym = cur(market)
  const userName = user?.displayName?.split(' ')[0] || user?.email?.split('@')[0] || 'trader'

  const [regime, setRegime] = useState(null)
  const [opportunities, setOpportunities] = useState([])
  const [topIncomePlay, setTopIncomePlay] = useState(null)
  const [incomePlays, setIncomePlays] = useState([])
  const [journalStats, setJournalStats] = useState(null)
  const [portfolioGuards, setPortfolioGuards] = useState(null)
  const [openTradesList, setOpenTradesList] = useState([])
  const [loading, setLoading] = useState(true)
  const [aiBrief, setAiBrief] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const briefAbortRef = useRef(null)
  const briefFiredRef = useRef(false)

  // Load all data on mount / market change
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    briefFiredRef.current = false
    setAiBrief('')

    Promise.all([
      fetch(`${API_BASE}/regime?market=${market}`).then(r => r.json()).catch(() => null),
      fetch(`${API_BASE}/scan/market?mode=all&top=8&market=${market}`).then(r => r.json()).catch(() => []),
      listTrades({ market }).catch(() => []),
      // Top covered call income plays (US only — NSE has no options chain data)
      market === 'us'
        ? fetch(`${API_BASE}/scan/top?market=us&top=20`).then(r => r.json()).catch(() => [])
        : Promise.resolve([]),
    ]).then(([reg, opps, allTrades, ccs]) => {
      if (cancelled) return
      setRegime(reg)
      // Filter to ones with actionable trade plans (action: buy)
      const buyable = (opps || []).filter(o => o.trade_plan?.action === 'buy')
      // If too few buyable, also include "wait" ones for context
      setOpportunities(buyable.length >= 3 ? buyable : (opps || []))
      const stats = computeStats(allTrades || [])
      const breakdown = strategyBreakdown(allTrades || [])
      setJournalStats({ ...stats, breakdown })

      // ── Pick the top income play ──
      // Rank by risk-adjusted income: probability × annualized_yield
      // Filter: probability ≥ 60%, signal=strong, dedupe by ticker (one per name)
      if (Array.isArray(ccs) && ccs.length > 0) {
        // De-dupe by (ticker + strategy) so we get diversity — same ticker can appear
        // across CC, CSP (naked call inverse), LEAPS, etc.
        const seen = new Set()
        const enriched = []
        for (const r of ccs) {
          const key = `${r.ticker}|${r.strategy || ''}`
          if (seen.has(key)) continue
          // Accept any option strategy with a strong signal
          if (r.signal_strength !== 'strong') continue
          const prob = Math.round(Math.max(0, Math.min(100, (1 - Math.abs(r.delta)) * 100)))
          if (prob < 60) continue
          const underlying_price = r.strike / (1 + (r.otm_pct || 0) / 100)
          enriched.push({
            ticker: r.ticker,
            strike: r.strike,
            dte: r.dte,
            premium: r.mid_price,
            annualized_yield_pct: r.annualized_yield_pct,
            otm_pct: r.otm_pct,
            delta: r.delta,
            iv_rank: r.iv_rank,
            probability_of_profit: prob,
            underlying_price,
            expiry: r.expiry,
            sector: r.sector,
            strategy_label: r.strategy,
            score: (prob / 100) * r.annualized_yield_pct,
            isSynthetic: false,
          })
          seen.add(key)
        }
        enriched.sort((a, b) => b.score - a.score)
        setTopIncomePlay(enriched[0] || null)
        setIncomePlays(enriched.slice(0, 10))
      } else if (Array.isArray(opps) && opps.length > 0) {
        // ── NSE fallback: synthesize CC + CSP from market scanner data ──
        // (yfinance has no NSE options chain; we use the same heuristic the backtest does)
        const synthetic = []
        const seen = new Set()
        for (const s of opps) {
          const atrPct = s.atr_pct || 0
          const rsi = s.rsi || 0
          const price = s.price || 0
          const trend = s.trend_score || 0
          if (price <= 0) continue
          if (atrPct < 1.5 || atrPct > 8) continue

          // ─ Covered Call (own the stock, sell upside) ─
          // Gate: trend up + not overbought
          if (trend >= 2 && rsi >= 40 && rsi <= 70 && !seen.has(s.ticker + '|cc')) {
            const otm_pct = 5
            const strike = price * (1 + otm_pct / 100)
            const monthlyAtm = price * (atrPct / 100) * 0.60
            const premium = monthlyAtm * Math.max(0.20, 1 - 0.10 * otm_pct)
            const dte = 30
            const annualized_yield_pct = ((premium / price) * 100) * (365 / dte)
            const delta = 0.30
            const prob = Math.round((1 - delta) * 100)
            synthetic.push({
              ticker: s.ticker, strike: Math.round(strike * 100) / 100, dte,
              premium: Math.round(premium * 100) / 100,
              annualized_yield_pct: Math.round(annualized_yield_pct * 10) / 10,
              otm_pct, delta, iv_rank: 50,
              probability_of_profit: prob,
              underlying_price: price, expiry: '', sector: s.sector,
              strategy_label: 'Covered Call',
              score: (prob / 100) * annualized_yield_pct,
              isSynthetic: true,
            })
            seen.add(s.ticker + '|cc')
          }

          // ─ Cash-Secured Put (want to own the stock, sell downside premium) ─
          // Gate: stock above 200MA (quality) + RSI 45-65 (not euphoric)
          if (trend >= 2 && rsi >= 45 && rsi <= 65 && !seen.has(s.ticker + '|csp')) {
            const otm_pct = 5  // 5% OTM put = strike below current price
            const strike = price * (1 - otm_pct / 100)
            const monthlyAtm = price * (atrPct / 100) * 0.60
            const premium = monthlyAtm * Math.max(0.20, 1 - 0.10 * otm_pct)
            const dte = 30
            // Yield on cash collateral (strike × 100)
            const annualized_yield_pct = ((premium / strike) * 100) * (365 / dte)
            const delta = 0.30
            const prob = Math.round((1 - delta) * 100)
            synthetic.push({
              ticker: s.ticker, strike: Math.round(strike * 100) / 100, dte,
              premium: Math.round(premium * 100) / 100,
              annualized_yield_pct: Math.round(annualized_yield_pct * 10) / 10,
              otm_pct, delta, iv_rank: 50,
              probability_of_profit: prob,
              underlying_price: price, expiry: '', sector: s.sector,
              strategy_label: 'Cash-Secured Put',
              score: (prob / 100) * annualized_yield_pct,
              isSynthetic: true,
            })
            seen.add(s.ticker + '|csp')
          }
        }
        synthetic.sort((a, b) => b.score - a.score)
        setTopIncomePlay(synthetic[0] || null)
        setIncomePlays(synthetic.slice(0, 10))
      } else {
        setTopIncomePlay(null)
        setIncomePlays([])
      }

      // Preload backtest stats for all tickers we're about to show
      const allTickers = []
      for (const o of (opps || []).slice(0, 8)) {
        allTickers.push({ ticker: o.ticker, market: o.market, scanType: o.scan_type })
      }
      // Income play if present
      if (Array.isArray(ccs) && ccs.length > 0) {
        for (const r of ccs.slice(0, 3)) {
          allTickers.push({ ticker: r.ticker, market: 'us', scanType: 'covered_call' })
        }
      }
      preloadBacktestStats(allTickers)

      // ── Portfolio-level guards ──
      const equityCurve = buildEquityCurve(allTrades || [])
      const openTrades = (allTrades || []).filter(t => t.status === 'open')
      setPortfolioGuards(evaluatePortfolio({
        equityCurve,
        openTrades,
        currentUnrealized: 0,  // could fetch live but not critical for guard
      }))
      setOpenTradesList(openTrades)

      setLoading(false)
    })

    return () => { cancelled = true }
  }, [market])

  // Stream AI brief once data is loaded
  const streamBrief = useCallback(async () => {
    if (briefFiredRef.current) return
    if (!regime || opportunities.length === 0) return
    briefFiredRef.current = true
    setAiLoading(true)
    setAiBrief('')

    const top = opportunities.slice(0, 3)
    const marketLabel = isNse ? 'Indian (NSE)' : 'US'

    const ideasStr = top.map((o, i) => {
      const tp = o.trade_plan
      const action = tp?.action === 'buy'
        ? `BUY ${sym}${tp.entry_low}-${sym}${tp.entry_high}, stop ${sym}${tp.stop_loss}, target ${sym}${tp.target_2} (+${tp.reward_2_pct}%)`
        : `WAIT — ${tp?.reason || ''}`
      return `${i + 1}. ${o.ticker} (${o.scan_label}, score ${o.scan_score}): ${action}`
    }).join('\n')

    // Build user track record context (if any closed trades)
    let trackRecordStr = ''
    if (journalStats && journalStats.total_trades > 0) {
      const bd = (journalStats.breakdown || [])
        .map(b => `${b.scan_type} ${b.wins}/${b.count} (${b.win_rate}%)`)
        .join(', ')
      trackRecordStr = (
        `\n\nMY TRACK RECORD SO FAR: ${journalStats.total_trades} closed trades, ` +
        `${journalStats.win_rate}% win rate, ` +
        `total P&L ${sym}${journalStats.total_pnl}. ` +
        `By strategy: ${bd || 'none yet'}. ` +
        `${journalStats.open_trades} open positions right now.`
      )
    }

    // Include the income play context if we have one (US covered call)
    const incomeStr = topIncomePlay
      ? `\nTop income play (high-probability covered call): ` +
        `${topIncomePlay.ticker} sell $${topIncomePlay.strike} call, ${topIncomePlay.dte} DTE, ` +
        `$${topIncomePlay.premium.toFixed(2)} premium ($${(topIncomePlay.premium * 100).toFixed(0)}/contract), ` +
        `${topIncomePlay.annualized_yield_pct}% annualized, ${topIncomePlay.probability_of_profit}% probability of full premium, ` +
        `${topIncomePlay.otm_pct}% OTM buffer.`
      : ''

    const userMsg = (
      `Write a SHORT 2-paragraph morning brief for ${marketLabel} market traders. Use plain English, ` +
      `no jargon. Address me as "you" (informal).\n\n` +
      `Today's regime: ${regime.label} — ${regime.index} at ${regime.index_price}, ` +
      `RSI ${regime.rsi}, 1M ${regime.chg_1m > 0 ? '+' : ''}${regime.chg_1m}%, ` +
      `3M ${regime.chg_3m > 0 ? '+' : ''}${regime.chg_3m}%.\n\n` +
      `PRIMARY focus is INCOME from selling covered calls (premium income on stocks I'd own anyway). ` +
      `Growth/swing trades are SECONDARY — only mention them if they're truly compelling.\n\n` +
      `Top income play:${incomeStr || ' (none today — premium-rich setups not available)'}\n\n` +
      `Secondary growth setups (de-prioritized):\n${ideasStr}` +
      trackRecordStr +
      `\n\n` +
      `Paragraph 1 — Market & Income (3-4 sentences): What's the market doing and what does it mean for SELLING PREMIUM today? Is IV environment favorable for income? ` +
      `Mention regime risks to covered calls (e.g., sharp rallies cap upside; sharp drops eat the premium buffer).\n\n` +
      `Paragraph 2 — The Play (3-4 sentences): If the income play above has 65%+ probability AND positive risk-adjusted yield, RECOMMEND IT as the lead trade — explain the math (premium ${'$'}/share × 100 = monthly income on this capital). ` +
      `Only suggest a growth/swing trade if NO good income setup exists today. ` +
      (trackRecordStr ? `Factor in my track record above. ` : '') +
      `Be opinionated. Lead with "Sell the X call on Y for Z monthly income" if income works; only fall back to "look at swing trade in X" if income doesn't.\n\n` +
      `Do not use markdown headers. Do not list as bullets. Conversational tone like a smart friend.`
    )

    try {
      const controller = new AbortController()
      briefAbortRef.current = controller
      const res = await fetch(`${API_BASE}/agent/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: userMsg }],
          include_market_data: false,  // we already gave it the data
          market,
        }),
        signal: controller.signal,
      })

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let full = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const json = line.slice(6).trim()
          if (!json) continue
          try {
            const data = JSON.parse(json)
            if (data.type === 'content') {
              full += data.text
              setAiBrief(full)
            }
          } catch {}
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') console.error('Brief stream error:', err)
    } finally {
      setAiLoading(false)
    }
  }, [regime, opportunities, topIncomePlay, journalStats, isNse, market, sym])

  useEffect(() => {
    if (!loading && regime && opportunities.length > 0 && !briefFiredRef.current) {
      streamBrief()
    }
  }, [loading, regime, opportunities, streamBrief])

  useEffect(() => () => { briefAbortRef.current?.abort() }, [])

  // Take-trade handler: log to Firestore journal then navigate to My Trades
  async function handleTake(stock, plan, size) {
    if (!plan || !size) return
    try {
      await logTrade({
        ticker: stock.ticker,
        market: stock.market,
        scan_type: stock.scan_type,
        sector: stock.sector,
        avg_volume: stock.avg_volume,
        entry_low: plan.entry_low,
        entry_high: plan.entry_high,
        entry_price: (plan.entry_low + plan.entry_high) / 2,
        stop_loss: plan.stop_loss,
        target_1: plan.target_1,
        target_2: plan.target_2,
        shares: size.shares,
        risk_amount: size.totalRisk,
        hold_time: plan.hold_time,
        signals: (stock.signals || []).join(' · '),
      })
      nav?.navigateTo('journal')
    } catch (e) {
      console.error('Could not log trade:', e)
      alert('Could not save the trade. Make sure you are signed in.')
    }
  }

  function handleAskMore(stock) {
    // Navigate to AI Analyst with a preset question
    nav?.navigateTo('agent', stock.ticker)
  }

  // Log a covered call income play to the journal
  async function handleTakeIncomePlay(play) {
    try {
      await logTrade({
        ticker: play.ticker,
        market: 'us',
        scan_type: 'covered_call',
        sector: play.sector,
        entry_low: play.strike,
        entry_high: play.strike,
        entry_price: play.strike,
        stop_loss: 0,  // covered calls don't have a traditional stop
        target_1: play.premium,        // T1 = full premium collected (most common outcome)
        target_2: play.premium * 100,  // T2 = total premium per contract
        shares: 100,                   // one contract = 100 shares
        risk_amount: 0,                // CC doesn't lose principal in the same way
        hold_time: `${play.dte} days`,
        signals: `Sell ${play.strike} call · ${play.dte}d · ${play.probability_of_profit}% prob · ${play.annualized_yield_pct}% ann · IV rank ${play.iv_rank}`,
      })
      nav?.navigateTo('journal')
    } catch (e) {
      console.error('Could not log income play:', e)
      alert('Could not save the income play. Make sure you are signed in.')
    }
  }

  function handleAskMoreIncome(play) {
    nav?.navigateTo('agent', play.ticker)
  }

  const topPick = opportunities.find(o => o.trade_plan?.action === 'buy')
  const otherIdeas = opportunities.filter(o => o !== topPick).slice(0, 4)

  return (
    <>
      <div className="page-header brief-header">
        <div>
          <h2 className="brief-greeting">
            <Sunrise size={22} /> {timeOfDayGreeting()}, {userName}
          </h2>
          <div className="brief-subtitle">{todayStr()} · {isNse ? 'NSE (India)' : 'US Market'}</div>
        </div>
      </div>

      <div className="page-body brief-body">
        {loading ? (
          <>
            {/* Skeleton: regime pill */}
            <div className="skeleton skeleton-pill" />
            {/* Skeleton: AI brief card */}
            <div className="skeleton-card brief-skeleton-brief">
              <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '90px', marginBottom: 12 }} />
              <div className="skeleton skeleton-line" style={{ width: '95%' }} />
              <div className="skeleton skeleton-line" style={{ width: '88%' }} />
              <div className="skeleton skeleton-line" style={{ width: '92%' }} />
              <div className="skeleton skeleton-line" style={{ width: '70%', marginBottom: 18 }} />
              <div className="skeleton skeleton-line" style={{ width: '93%' }} />
              <div className="skeleton skeleton-line" style={{ width: '85%' }} />
              <div className="skeleton skeleton-line" style={{ width: '78%' }} />
            </div>
            {/* Skeleton: hero trade */}
            <div className="skeleton-card brief-skeleton-hero">
              <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '180px', marginBottom: 12 }} />
              <div className="skeleton skeleton-line skeleton-line-lg" style={{ width: '160px', marginBottom: 6 }} />
              <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '220px', marginBottom: 18 }} />
              <div className="brief-skeleton-grid">
                <div className="skeleton skeleton-block" />
                <div className="skeleton skeleton-block" />
                <div className="skeleton skeleton-block" />
              </div>
              <div className="skeleton skeleton-line" style={{ width: '85%', marginTop: 14, marginBottom: 14 }} />
              <div className="brief-skeleton-actions">
                <div className="skeleton skeleton-button" />
                <div className="skeleton skeleton-button" />
              </div>
            </div>
            {/* Skeleton: secondary ideas */}
            <div className="brief-skeleton-secondary">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className="skeleton-card brief-skeleton-mini">
                  <div className="skeleton skeleton-line skeleton-line-lg" style={{ width: '60px', marginBottom: 8 }} />
                  <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '80px', marginBottom: 14 }} />
                  <div className="skeleton skeleton-line" style={{ width: '90%', marginBottom: 6 }} />
                  <div className="skeleton skeleton-line" style={{ width: '85%' }} />
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            {/* Market regime pill */}
            <RegimePill regime={regime} />

            {/* Portfolio risk guards — drawdown + concentration */}
            {portfolioGuards?.drawdown?.level !== 'ok' && (
              <div className={`brief-guard-banner ${portfolioGuards.drawdown.level}`}>
                <ShieldAlert size={16} />
                <div>
                  <strong>
                    {portfolioGuards.drawdown.level === 'block' ? 'Trading paused — drawdown circuit breaker' : 'Drawdown caution'}
                  </strong>
                  <span>{portfolioGuards.drawdown.reason}</span>
                </div>
              </div>
            )}
            {portfolioGuards?.concentration?.level !== 'ok' && (
              <div className={`brief-guard-banner ${portfolioGuards.concentration.level}`}>
                <AlertTriangle size={16} />
                <div>
                  <strong>Sector concentration risk</strong>
                  <span>{portfolioGuards.concentration.reason}</span>
                </div>
              </div>
            )}

            {/* AI Brief */}
            <div className="brief-ai-card">
              <div className="brief-ai-header">
                <Sparkles size={14} />
                <span>Today's Brief</span>
              </div>
              <div className="brief-ai-body">
                {aiBrief ? (
                  <>
                    {aiBrief.split('\n\n').filter(Boolean).map((p, i) => (
                      <p key={i}>{p.replace(/\*\*/g, '')}</p>
                    ))}
                    {aiLoading && <span className="brief-cursor" />}
                  </>
                ) : (
                  <span className="brief-ai-loading-text">
                    <Loader2 size={12} className="spinner-inline" /> AI is writing your morning brief...
                  </span>
                )}
              </div>
            </div>

            {/* PRIMARY: 10-tile high-probability options grid */}
            <HighProbabilityOptionsGrid
              plays={incomePlays}
              sym={sym}
              market={market}
              onTake={handleTakeIncomePlay}
              onAskMore={handleAskMoreIncome}
            />

            {/* SECONDARY: Growth bet (swing/momentum) — the directional speculation */}
            {topPick && (
              <HeroTradeCard
                stock={topPick}
                sym={sym}
                market={market}
                regime={regime}
                openTrades={openTradesList}
                onTake={handleTake}
                onAskMore={handleAskMore}
              />
            )}

            {/* Other ideas */}
            {otherIdeas.length > 0 && (
              <div className="brief-secondary">
                <h3 className="brief-section-title">Other ideas worth a look</h3>
                <div className="brief-secondary-grid">
                  {otherIdeas.map(s => (
                    <SecondaryTradeCard
                      key={s.ticker + (s.scan_type || '')}
                      stock={s}
                      sym={sym}
                      market={market}
                      onTake={handleTake}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Portfolio quick stats */}
            {journalStats && (journalStats.open_trades > 0 || journalStats.total_trades > 0) && (
              <div className="brief-portfolio">
                <div className="brief-portfolio-stats">
                  <div className="brief-portfolio-stat">
                    <span className="brief-portfolio-label">Open trades</span>
                    <span className="brief-portfolio-val">{journalStats.open_trades}</span>
                  </div>
                  <div className="brief-portfolio-stat">
                    <span className="brief-portfolio-label">Closed</span>
                    <span className="brief-portfolio-val">{journalStats.total_trades}</span>
                  </div>
                  {journalStats.total_trades > 0 && (
                    <>
                      <div className="brief-portfolio-stat">
                        <span className="brief-portfolio-label">Win rate</span>
                        <span className={`brief-portfolio-val ${journalStats.win_rate >= 50 ? 'pos' : 'neg'}`}>
                          {journalStats.win_rate}%
                        </span>
                      </div>
                      <div className="brief-portfolio-stat">
                        <span className="brief-portfolio-label">Total P&L</span>
                        <span className={`brief-portfolio-val ${journalStats.total_pnl >= 0 ? 'pos' : 'neg'}`}>
                          {fmtMoney(journalStats.total_pnl, sym)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
                <button
                  className="brief-portfolio-link"
                  onClick={() => nav?.navigateTo('journal')}
                >
                  View Journal <ArrowRight size={12} />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}
