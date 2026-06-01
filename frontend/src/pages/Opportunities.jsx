import { useState, useEffect, useCallback } from 'react'
import {
  TrendingUp, TrendingDown, Activity, Zap, Rocket, DollarSign,
  BarChart3, ChevronDown, ChevronUp, RefreshCw, Target, Search,
  ArrowUpRight, ArrowDownRight, AlertTriangle, Layers, Download,
  ChartCandlestick, Clock, CalendarRange, Settings as SettingsIcon, X
} from 'lucide-react'
import { useMarket } from '../MarketContext'
import { useNav } from '../App'
import { useTradeSettings, computePositionSize } from '../TradeSettingsContext'
import { logTrade } from '../journalStore'

const API = import.meta.env.VITE_API_URL || ''

const ALL_SCAN_MODES = [
  { id: 'all',             label: 'All',             icon: Layers,         color: '#a78bfa', desc: 'Best from all strategies' },
  { id: 'mean_reversion',  label: 'Mean Reversion',  icon: Activity,       color: '#60a5fa', desc: 'Oversold bounce plays' },
  { id: 'short_squeeze',   label: 'Short Squeeze',   icon: Zap,            color: '#f97316', desc: 'High short interest', usOnly: true },
  { id: 'momentum',        label: 'Momentum',        icon: TrendingUp,     color: '#4ade80', desc: 'Strongest breakouts' },
  { id: 'growth_10x',      label: '10X Growth',      icon: Rocket,         color: '#e879f9', desc: 'Small cap rockets' },
  { id: 'value',           label: 'Value',           icon: DollarSign,     color: '#fbbf24', desc: 'Cheap fundamentals' },
  { id: 'day_trade',       label: 'Day Trade',       icon: Clock,          color: '#f43f5e', desc: 'High ATR + volume setups' },
  { id: 'swing_trade',     label: 'Swing Trade',     icon: CalendarRange,  color: '#06b6d4', desc: 'Trend pullback setups' },
]

function cur(stock) {
  return stock.currency === 'INR' ? '₹' : '$'
}

function ScoreBar({ score, color }) {
  return (
    <div className="opp-score-bar">
      <div className="opp-score-track">
        <div
          className="opp-score-fill"
          style={{ width: `${Math.min(100, score)}%`, background: color || 'var(--accent)' }}
        />
      </div>
      <span className="opp-score-val" style={{ color: score >= 70 ? '#4ade80' : score >= 40 ? '#fbbf24' : '#f87171' }}>
        {score}
      </span>
    </div>
  )
}

function ChangeChip({ value, label }) {
  const pos = value > 0
  return (
    <div className={`opp-change-chip ${pos ? 'positive' : 'negative'}`}>
      <span className="opp-change-label">{label}</span>
      <span className="opp-change-val">
        {pos ? '+' : ''}{value.toFixed(1)}%
      </span>
    </div>
  )
}

function SignalTag({ text }) {
  return <span className="opp-signal-tag">{text}</span>
}

function fmtMoney(n, sym) {
  if (n == null) return '—'
  const abs = Math.abs(n)
  if (abs >= 10000000) return `${sym}${(n / 10000000).toFixed(1)}Cr`
  if (abs >= 100000) return `${sym}${(n / 100000).toFixed(1)}L`
  if (abs >= 1000) return `${sym}${(n / 1000).toFixed(1)}K`
  return `${sym}${n.toFixed(0)}`
}

function TradePlan({ plan, sym, market, stock }) {
  const { portfolio, riskPct } = useTradeSettings(market)
  const [logged, setLogged] = useState(false)
  if (!plan) return null
  if (plan.action === 'wait') {
    return (
      <div className="opp-trade-plan wait">
        <span className="opp-tp-wait-icon">⏸</span>
        <span className="opp-tp-wait-text">{plan.reason || 'Wait for a better entry'}</span>
      </div>
    )
  }
  const size = computePositionSize(plan, portfolio, riskPct)
  return (
    <div className="opp-trade-plan buy" onClick={e => e.stopPropagation()}>
      <div className="opp-tp-header">
        <span className="opp-tp-badge">📋 Trade Plan</span>
        <span className="opp-tp-hold">Hold: {plan.hold_time}</span>
      </div>
      <div className="opp-tp-grid">
        <div className="opp-tp-row buy">
          <span className="opp-tp-label">✅ Buy zone</span>
          <span className="opp-tp-value">{sym}{plan.entry_low} – {sym}{plan.entry_high}</span>
        </div>
        <div className="opp-tp-row stop">
          <span className="opp-tp-label">🛑 Stop loss</span>
          <span className="opp-tp-value">
            {sym}{plan.stop_loss}
            <span className="opp-tp-pct neg"> (-{plan.risk_pct}%)</span>
          </span>
        </div>
        <div className="opp-tp-row target">
          <span className="opp-tp-label">🎯 Target 1 <span className="opp-tp-rr">(2:1)</span></span>
          <span className="opp-tp-value">
            {sym}{plan.target_1}
            <span className="opp-tp-pct pos"> (+{plan.reward_1_pct}%)</span>
          </span>
        </div>
        <div className="opp-tp-row target">
          <span className="opp-tp-label">🎯 Target 2 <span className="opp-tp-rr">(3:1)</span></span>
          <span className="opp-tp-value">
            {sym}{plan.target_2}
            <span className="opp-tp-pct pos"> (+{plan.reward_2_pct}%)</span>
          </span>
        </div>
      </div>
      {size ? (
        <div className="opp-tp-sizing">
          <div className="opp-tp-sizing-main">
            👉 <strong>Buy {size.shares} shares</strong> = {fmtMoney(size.capitalUsed, sym)}
            <span className="opp-tp-sizing-pct"> ({size.capitalOfPortfolio}% of portfolio)</span>
          </div>
          <div className="opp-tp-sizing-sub">
            Risk {fmtMoney(size.totalRisk, sym)} ({size.riskOfPortfolio}%) to make {fmtMoney(size.totalReward1, sym)}–{fmtMoney(size.totalReward2, sym)}
          </div>
        </div>
      ) : (
        <div className="opp-tp-footer">
          Risk {sym}{plan.risk_per_share} per share to make {sym}{plan.reward_1_per_share}–{sym}{plan.reward_2_per_share}
        </div>
      )}
      {stock && size && (
        <button
          className={`opp-take-trade-btn ${logged ? 'logged' : ''}`}
          disabled={logged}
          onClick={async (e) => {
            e.stopPropagation()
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
              setLogged(true)
            } catch (err) {
              console.error('Could not log trade:', err)
            }
          }}
        >
          {logged ? '✓ Logged to Journal' : '📓 I will take this trade'}
        </button>
      )}
    </div>
  )
}

function StockCard({ stock, modeColor, onViewChart }) {
  const [expanded, setExpanded] = useState(false)
  const pos1d = stock.chg_1d > 0
  const sym = cur(stock)

  return (
    <div className={`opp-card ${expanded ? 'expanded' : ''}`} onClick={() => setExpanded(!expanded)}>
      <div className="opp-card-header">
        <div className="opp-card-left">
          <div className="opp-card-ticker-row">
            <span className="opp-card-ticker">{stock.ticker}</span>
            <span className={`opp-card-type`} style={{ color: modeColor, borderColor: modeColor + '40', background: modeColor + '12' }}>
              {stock.scan_label}
            </span>
          </div>
          <span className="opp-card-name">{stock.name}</span>
        </div>
        <div className="opp-card-right">
          <div className="opp-card-price-row">
            <span className="opp-card-price">{sym}{stock.price.toFixed(2)}</span>
            <span className={`opp-card-day-change ${pos1d ? 'positive' : 'negative'}`}>
              {pos1d ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
              {pos1d ? '+' : ''}{stock.chg_1d.toFixed(2)}%
            </span>
          </div>
          <ScoreBar score={stock.scan_score} color={modeColor} />
        </div>
      </div>

      {/* Signal pills */}
      <div className="opp-card-signals">
        {stock.signals.map((s, i) => <SignalTag key={i} text={s} />)}
      </div>

      {/* Earnings warning (only if within 30 days) */}
      {stock.days_to_earnings != null && stock.days_to_earnings >= 0 && stock.days_to_earnings <= 30 && (
        <div className={`opp-earnings-flag ${stock.days_to_earnings <= 7 ? 'urgent' : ''}`}>
          📅 Earnings in {stock.days_to_earnings} {stock.days_to_earnings === 1 ? 'day' : 'days'}
          {stock.earnings_date && <span className="opp-earnings-date"> ({stock.earnings_date})</span>}
        </div>
      )}

      {/* Beginner-friendly Trade Plan */}
      {stock.trade_plan && <TradePlan plan={stock.trade_plan} sym={sym} market={stock.market} stock={stock} />}

      {/* Quick stats row */}
      <div className="opp-card-quick-stats">
        <div className="opp-quick-stat">
          <span className="opp-quick-label">RSI</span>
          <span className={`opp-quick-val ${stock.rsi < 30 ? 'oversold' : stock.rsi > 70 ? 'overbought' : ''}`}>
            {stock.rsi.toFixed(0)}
          </span>
        </div>
        <div className="opp-quick-stat">
          <span className="opp-quick-label">Vol</span>
          <span className={`opp-quick-val ${stock.vol_ratio > 1.5 ? 'highlight' : ''}`}>
            {stock.vol_ratio.toFixed(1)}x
          </span>
        </div>
        <div className="opp-quick-stat">
          <span className="opp-quick-label">52W</span>
          <span className="opp-quick-val">{stock.range_52w.toFixed(0)}%</span>
        </div>
        <div className="opp-quick-stat">
          <span className="opp-quick-label">Cap</span>
          <span className="opp-quick-val">{stock.market_cap_label}</span>
        </div>
        <div className="opp-quick-stat">
          <span className="opp-quick-label">Trend</span>
          <span className="opp-quick-val">{stock.trend_score}/4</span>
        </div>
      </div>

      {/* Expanded detail */}
      {expanded && (
        <div className="opp-card-detail">
          <div className="opp-detail-section">
            <div className="opp-detail-title">Performance</div>
            <div className="opp-changes-row">
              <ChangeChip value={stock.chg_1d} label="1D" />
              <ChangeChip value={stock.chg_5d} label="5D" />
              <ChangeChip value={stock.chg_20d} label="20D" />
              <ChangeChip value={stock.chg_60d} label="60D" />
            </div>
          </div>

          <div className="opp-detail-grid">
            <div className="opp-detail-item">
              <span className="opp-detail-key">50 MA Distance</span>
              <span className={`opp-detail-val ${stock.dist_50ma > 0 ? 'positive' : 'negative'}`}>
                {stock.dist_50ma > 0 ? '+' : ''}{stock.dist_50ma.toFixed(1)}%
              </span>
            </div>
            <div className="opp-detail-item">
              <span className="opp-detail-key">200 MA Distance</span>
              <span className={`opp-detail-val ${stock.dist_200ma > 0 ? 'positive' : 'negative'}`}>
                {stock.dist_200ma > 0 ? '+' : ''}{stock.dist_200ma.toFixed(1)}%
              </span>
            </div>
            <div className="opp-detail-item">
              <span className="opp-detail-key">Volatility (ATR%)</span>
              <span className="opp-detail-val">{stock.atr_pct.toFixed(1)}%</span>
            </div>
            <div className="opp-detail-item">
              <span className="opp-detail-key">Beta</span>
              <span className="opp-detail-val">{stock.beta.toFixed(2)}</span>
            </div>
            {stock.short_pct > 0 && (
              <>
                <div className="opp-detail-item">
                  <span className="opp-detail-key">Short % of Float</span>
                  <span className="opp-detail-val" style={{ color: stock.short_pct > 20 ? '#f97316' : 'inherit' }}>
                    {stock.short_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="opp-detail-item">
                  <span className="opp-detail-key">Days to Cover</span>
                  <span className="opp-detail-val">{stock.short_ratio.toFixed(1)}</span>
                </div>
              </>
            )}
            {stock.forward_pe > 0 && (
              <div className="opp-detail-item">
                <span className="opp-detail-key">Fwd P/E</span>
                <span className="opp-detail-val">{stock.forward_pe.toFixed(1)}x</span>
              </div>
            )}
            {stock.ps_ratio > 0 && (
              <div className="opp-detail-item">
                <span className="opp-detail-key">P/S Ratio</span>
                <span className="opp-detail-val">{stock.ps_ratio.toFixed(1)}x</span>
              </div>
            )}
            {stock.revenue_growth !== 0 && (
              <div className="opp-detail-item">
                <span className="opp-detail-key">Revenue Growth</span>
                <span className={`opp-detail-val ${stock.revenue_growth > 0 ? 'positive' : 'negative'}`}>
                  {stock.revenue_growth > 0 ? '+' : ''}{stock.revenue_growth.toFixed(1)}%
                </span>
              </div>
            )}
            {stock.profit_margin !== 0 && (
              <div className="opp-detail-item">
                <span className="opp-detail-key">Profit Margin</span>
                <span className={`opp-detail-val ${stock.profit_margin > 0 ? 'positive' : 'negative'}`}>
                  {stock.profit_margin.toFixed(1)}%
                </span>
              </div>
            )}
          </div>

          <div className="opp-detail-sector">
            {stock.sector && <span className="opp-sector-tag">{stock.sector}</span>}
            <span className="opp-cap-tag">{stock.market_cap_label}</span>
            {onViewChart && (
              <button
                className="btn btn-outline btn-sm"
                onClick={e => { e.stopPropagation(); onViewChart(stock.ticker) }}
                style={{ marginLeft: 'auto' }}
              >
                <ChartCandlestick size={13} /> Chart
              </button>
            )}
          </div>
        </div>
      )}

      <div className="opp-card-expand-hint">
        {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </div>
    </div>
  )
}

function PortfolioSettingsModal({ open, onClose, market, sym }) {
  const { portfolio, riskPct, update } = useTradeSettings(market)
  const [p, setP] = useState(portfolio)
  const [r, setR] = useState(riskPct)

  useEffect(() => { setP(portfolio); setR(riskPct) }, [portfolio, riskPct, open])

  if (!open) return null

  function save() {
    update({ portfolio: Number(p) || portfolio, riskPct: Number(r) || riskPct })
    onClose()
  }

  return (
    <div className="opp-modal-overlay" onClick={onClose}>
      <div className="opp-modal" onClick={e => e.stopPropagation()}>
        <div className="opp-modal-header">
          <h3>Portfolio Settings ({market === 'nse' ? 'India' : 'US'})</h3>
          <button className="opp-modal-close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="opp-modal-body">
          <div className="opp-modal-row">
            <label>Portfolio size ({sym})</label>
            <input
              type="number"
              value={p}
              onChange={e => setP(e.target.value)}
              className="control-input"
            />
            <span className="opp-modal-hint">Your total trading capital — used to calculate share counts</span>
          </div>
          <div className="opp-modal-row">
            <label>Risk per trade (%)</label>
            <input
              type="number"
              step="0.25"
              min="0.25"
              max="5"
              value={r}
              onChange={e => setR(e.target.value)}
              className="control-input"
            />
            <span className="opp-modal-hint">Max % of portfolio to lose if stop-loss hits. Standard: 0.5-2%</span>
          </div>
          <div className="opp-modal-preview">
            With {sym}{Number(p).toLocaleString()} at {r}% risk = max {sym}{(Number(p) * Number(r) / 100).toLocaleString()} per trade
          </div>
        </div>
        <div className="opp-modal-actions">
          <button className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  )
}

function RegimeBanner({ market }) {
  const [regime, setRegime] = useState(null)
  useEffect(() => {
    fetch(`${API}/api/regime?market=${market}`)
      .then(r => r.json())
      .then(setRegime)
      .catch(() => setRegime(null))
  }, [market])

  if (!regime || regime.regime === 'unknown') return null

  return (
    <div className="opp-regime-banner" style={{ borderColor: regime.color + '40', background: regime.color + '0d' }}>
      <div className="opp-regime-left">
        <div
          className="opp-regime-dot"
          style={{ background: regime.color, boxShadow: `0 0 8px ${regime.color}` }}
        />
        <div className="opp-regime-meta">
          <span className="opp-regime-label" style={{ color: regime.color }}>
            Market Regime: {regime.label}
          </span>
          <span className="opp-regime-index">
            {regime.index} {regime.index_price?.toLocaleString()} ·
            RSI {regime.rsi} ·
            <span className={regime.chg_1m >= 0 ? 'positive' : 'negative'}> 1M {regime.chg_1m >= 0 ? '+' : ''}{regime.chg_1m}%</span>
          </span>
        </div>
      </div>
      <div className="opp-regime-advice">{regime.advice}</div>
    </div>
  )
}

export default function Opportunities() {
  const { market, isNse } = useMarket()
  const nav = useNav()
  const [mode, setMode] = useState('all')
  const [universe, setUniverse] = useState('core')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [scanTime, setScanTime] = useState(null)
  const [lastScanAt, setLastScanAt] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const { portfolio, riskPct } = useTradeSettings(market)
  const sym = isNse ? '₹' : '$'

  // Filter scan modes based on market
  const scanModes = isNse
    ? ALL_SCAN_MODES.filter(m => !m.usOnly)
    : ALL_SCAN_MODES

  // Reset mode if switching to NSE while on short_squeeze
  useEffect(() => {
    if (isNse && mode === 'short_squeeze') {
      setMode('all')
    }
  }, [isNse])

  const runScan = useCallback(async () => {
    setLoading(true)
    setError(null)
    const start = Date.now()
    try {
      const res = await fetch(`${API}/api/scan/market?mode=${mode}&top=30&universe=${universe}&market=${market}`)
      if (!res.ok) throw new Error(`Server error: ${res.status}`)
      const data = await res.json()
      setResults(data)
      setScanTime(((Date.now() - start) / 1000).toFixed(1))
      setLastScanAt(new Date())
    } catch (e) {
      setError(e.message)
      setResults([])
    } finally {
      setLoading(false)
    }
  }, [mode, universe, market])

  function exportCsv() {
    if (results.length === 0) return
    const headers = ['Ticker', 'Name', 'Price', 'Score', 'Scan Type', 'RSI', 'Trend', 'Beta', '1D Chg', '5D Chg', '20D Chg', 'Sector']
    const rows = results.map(s => [
      s.ticker, s.name, s.price.toFixed(2), s.scan_score, s.scan_label,
      s.rsi.toFixed(0), s.trend_score, s.beta.toFixed(2),
      s.chg_1d.toFixed(2), s.chg_5d.toFixed(2), s.chg_20d.toFixed(2), s.sector || ''
    ])
    const csv = [headers, ...rows].map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `opportunities_${mode}_${new Date().toISOString().slice(0,10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  useEffect(() => { runScan() }, [mode, universe, market])

  const activeModeObj = scanModes.find(m => m.id === mode) || scanModes[0]

  const stockCount = isNse
    ? (universe === 'full' ? '~55' : '~30')
    : (universe === 'full' ? '~150' : '~60')

  // Group results by scan_type for "all" mode
  const grouped = mode === 'all' && results.length > 0
    ? scanModes.filter(m => m.id !== 'all').reduce((acc, m) => {
        const items = results.filter(r => r.scan_type === m.id)
        if (items.length) acc.push({ mode: m, items })
        return acc
      }, [])
    : null

  return (
    <>
      <div className="page-header">
        <h2>Market Opportunities</h2>
        <div className="controls">
          <div className="control-group">
            <label>Universe</label>
            <select
              className="control-select"
              value={universe}
              onChange={e => setUniverse(e.target.value)}
            >
              <option value="core">Core ({isNse ? '~30' : '~60'} stocks)</option>
              <option value="full">Full ({isNse ? '~55' : '~150'} stocks)</option>
            </select>
          </div>
          <button
            className="btn btn-outline opp-settings-btn"
            onClick={() => setSettingsOpen(true)}
            title="Portfolio settings"
          >
            <SettingsIcon size={14} />
            <span>{sym}{portfolio >= 100000 ? `${(portfolio / (isNse ? 100000 : 1000)).toFixed(0)}${isNse ? 'L' : 'K'}` : portfolio} · {riskPct}%</span>
          </button>
          <button className="btn btn-primary" onClick={runScan} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'spinner-inline' : ''} />
            {loading ? 'Scanning...' : 'Scan'}
          </button>
        </div>
      </div>

      <PortfolioSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        market={market}
        sym={sym}
      />

      <div className="page-body">
        {/* Market regime banner */}
        <RegimeBanner market={market} />

        {/* Mode tabs */}
        <div className="opp-mode-tabs">
          {scanModes.map(m => {
            const Icon = m.icon
            const isActive = mode === m.id
            return (
              <button
                key={m.id}
                className={`opp-mode-tab ${isActive ? 'active' : ''}`}
                onClick={() => setMode(m.id)}
                style={isActive ? { borderColor: m.color, color: m.color } : {}}
              >
                <Icon size={16} />
                <span className="opp-mode-label">{m.label}</span>
                <span className="opp-mode-desc">{m.desc}</span>
              </button>
            )
          })}
        </div>

        {/* Status bar */}
        <div className="opp-status-bar">
          <div className="opp-status-left">
            {results.length > 0 && (
              <>
                <span className="opp-result-count">{results.length} opportunities</span>
                {scanTime && <span className="opp-scan-time">{scanTime}s</span>}
                {lastScanAt && (
                  <span className="opp-scan-time">Updated {lastScanAt.toLocaleTimeString()}</span>
                )}
              </>
            )}
          </div>
          <div className="opp-status-right">
            {results.length > 0 && (
              <button className="btn btn-outline btn-sm" onClick={exportCsv}>
                <Download size={13} /> CSV
              </button>
            )}
          </div>
        </div>

        {/* Error */}
        {error && (
          <div className="error-banner">
            <AlertTriangle size={16} />
            {error}
            <button onClick={runScan}>Retry</button>
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="loading">
            <div className="spinner" />
            <span>Scanning {stockCount} {isNse ? 'Indian' : 'US'} stocks for {activeModeObj.label.toLowerCase()} opportunities...</span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>This may take 10-20 seconds on first scan</span>
          </div>
        )}

        {/* Results */}
        {!loading && !error && results.length === 0 && (
          <div className="empty-state">
            <Search size={36} />
            <p>No {activeModeObj.label.toLowerCase()} opportunities found. Try a different scan mode or the full universe.</p>
          </div>
        )}

        {!loading && results.length > 0 && (
          <div className="opp-results">
            {grouped ? (
              // "All" mode — show by category
              grouped.map(({ mode: gm, items }) => (
                <div key={gm.id} className="opp-group">
                  <div className="opp-group-header">
                    <gm.icon size={18} style={{ color: gm.color }} />
                    <span className="opp-group-title" style={{ color: gm.color }}>{gm.label}</span>
                    <span className="opp-group-count">{items.length}</span>
                  </div>
                  <div className="opp-cards-grid">
                    {items.map(s => <StockCard key={s.ticker + s.scan_type} stock={s} modeColor={gm.color} onViewChart={t => nav?.navigateTo('charts', t)} />)}
                  </div>
                </div>
              ))
            ) : (
              // Single mode
              <div className="opp-cards-grid">
                {results.map(s => <StockCard key={s.ticker} stock={s} modeColor={activeModeObj.color} onViewChart={t => nav?.navigateTo('charts', t)} />)}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
}
