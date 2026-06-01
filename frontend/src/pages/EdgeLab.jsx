import { useState, useEffect, useMemo } from 'react'
import {
  FlaskConical, TrendingUp, TrendingDown, Target, Shield, Activity,
  Trophy, AlertCircle, Loader2, Calendar, BarChart3, Info,
} from 'lucide-react'
import { useMarket } from '../MarketContext'
import { API_BASE } from '../config'

// Order matters — Covered Calls first because income is the primary product focus
const MODES = [
  { id: 'covered_call',   label: 'Covered Calls',  desc: 'Sell 30-day 5% OTM call · 1R = 1% return · primary income strategy' },
  { id: 'swing_trade',    label: 'Swing Trade',    desc: 'Trend pullback in established uptrend' },
  { id: 'mean_reversion', label: 'Mean Reversion', desc: 'Oversold quality near 52-week low' },
  { id: 'momentum',       label: 'Momentum',       desc: 'Strong uptrend near 52-week high' },
]

function fmt(n, decimals = 2) {
  if (n == null || isNaN(n)) return '—'
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: decimals })
}

function StatCard({ label, value, sub, tone = 'neutral', icon: Icon }) {
  const colorMap = {
    pos: '#4ade80', neg: '#f87171', warn: '#fbbf24', neutral: 'var(--text-primary)'
  }
  return (
    <div className="edge-stat-card">
      <div className="edge-stat-head">
        {Icon && <Icon size={12} />}
        <span>{label}</span>
      </div>
      <div className="edge-stat-value" style={{ color: colorMap[tone] }}>{value}</div>
      {sub && <div className="edge-stat-sub">{sub}</div>}
    </div>
  )
}

// ─── Equity curve SVG (cumulative R-multiples over time) ───
function EquityCurveChart({ data }) {
  if (!data || data.length < 2) return null
  const w = 900
  const h = 280
  const pad = { l: 60, r: 30, t: 20, b: 40 }
  const innerW = w - pad.l - pad.r
  const innerH = h - pad.t - pad.b

  const values = data.map(d => d.cumulative_r)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const range = (max - min) || 1

  const xStep = innerW / (data.length - 1)
  const points = data.map((d, i) => ({
    x: pad.l + i * xStep,
    y: pad.t + innerH - ((d.cumulative_r - min) / range) * innerH,
    ...d,
  }))

  const pathD = 'M ' + points.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')
  const fillD = pathD +
    ` L ${points[points.length - 1].x.toFixed(1)} ${pad.t + innerH}` +
    ` L ${points[0].x.toFixed(1)} ${pad.t + innerH} Z`

  const zeroY = pad.t + innerH - ((0 - min) / range) * innerH
  const lastValue = values[values.length - 1]
  const isPositive = lastValue >= 0

  // Year markers
  const years = new Set(data.map(d => d.date.slice(0, 4)))
  const yearMarkers = Array.from(years).map(year => {
    const firstIdx = data.findIndex(d => d.date.startsWith(year))
    return { year, x: pad.l + firstIdx * xStep }
  })

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="edge-equity-svg" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="edgeEquityFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={isPositive ? '#4ade80' : '#f87171'} stopOpacity="0.3" />
          <stop offset="100%" stopColor={isPositive ? '#4ade80' : '#f87171'} stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Year grid lines */}
      {yearMarkers.map(m => (
        <g key={m.year}>
          <line x1={m.x} y1={pad.t} x2={m.x} y2={pad.t + innerH}
            stroke="rgba(255,255,255,0.05)" strokeDasharray="2 4" />
          <text x={m.x} y={h - 12} fill="#888" fontSize="10" textAnchor="middle">{m.year}</text>
        </g>
      ))}
      {/* Zero line */}
      <line x1={pad.l} y1={zeroY} x2={w - pad.r} y2={zeroY}
        stroke="rgba(255,255,255,0.18)" strokeDasharray="4 4" />
      {/* Y-axis labels */}
      <text x="12" y={pad.t + 5} fill="#888" fontSize="11">{`+${fmt(max, 1)}R`}</text>
      <text x="12" y={zeroY + 4} fill="#888" fontSize="11">0R</text>
      <text x="12" y={pad.t + innerH + 4} fill="#888" fontSize="11">{`${fmt(min, 1)}R`}</text>
      {/* Fill + line */}
      <path d={fillD} fill="url(#edgeEquityFill)" />
      <path d={pathD} fill="none" stroke={isPositive ? '#4ade80' : '#f87171'} strokeWidth="2.5" />
      {/* Final value badge */}
      <g>
        <circle cx={points[points.length - 1].x} cy={points[points.length - 1].y} r="4" fill={isPositive ? '#4ade80' : '#f87171'} />
      </g>
    </svg>
  )
}

// ─── R-multiple distribution histogram ───
function RHistogram({ data }) {
  if (!data || data.length === 0) return null
  const w = 600
  const h = 200
  const pad = { l: 40, r: 20, t: 20, b: 50 }
  const innerW = w - pad.l - pad.r
  const innerH = h - pad.t - pad.b
  const maxCount = Math.max(...data.map(d => d.count), 1)
  const barW = innerW / data.length - 4

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="edge-histo-svg" preserveAspectRatio="xMidYMid meet">
      {data.map((d, i) => {
        const x = pad.l + i * (innerW / data.length) + 2
        const barH = (d.count / maxCount) * innerH
        const y = pad.t + innerH - barH
        const isLoss = d.bucket.startsWith('-') || d.bucket === '0 to 1' && false
        const isLossBucket = ['<-3', '-3 to -2', '-2 to -1', '-1 to 0'].includes(d.bucket)
        const color = isLossBucket ? '#f87171' : '#4ade80'
        return (
          <g key={d.bucket}>
            <rect x={x} y={y} width={barW} height={barH} fill={color} opacity="0.75" rx="2" />
            <text x={x + barW / 2} y={y - 4} fill="#aaa" fontSize="10" textAnchor="middle">
              {d.count > 0 ? d.count : ''}
            </text>
            <text x={x + barW / 2} y={h - 18} fill="#888" fontSize="9" textAnchor="middle">
              {d.bucket}
            </text>
          </g>
        )
      })}
      {/* Axis label */}
      <text x={w / 2} y={h - 4} fill="#666" fontSize="10" textAnchor="middle">
        R-multiple buckets (negative = losers, positive = winners)
      </text>
    </svg>
  )
}

// ─── Year-by-year table ───
function YearlyBreakdown({ data }) {
  if (!data || data.length === 0) return null
  return (
    <div className="edge-yearly-grid">
      {data.map(y => {
        const positive = y.total_r > 0
        return (
          <div key={y.year} className={`edge-year-card ${positive ? 'pos' : 'neg'}`}>
            <div className="edge-year-label">{y.year}</div>
            <div className="edge-year-r" style={{ color: positive ? '#4ade80' : '#f87171' }}>
              {positive ? '+' : ''}{fmt(y.total_r, 1)}R
            </div>
            <div className="edge-year-meta">
              {y.trades} trades · {y.win_rate}% win
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ─── Top / worst trades table ───
function SampleTrades({ title, trades, market }) {
  const sym = market === 'nse' ? '₹' : '$'
  if (!trades || trades.length === 0) return null
  return (
    <div className="edge-trades-card">
      <h4 className="edge-trades-title">{title}</h4>
      <table className="edge-trades-table">
        <thead>
          <tr>
            <th>Ticker</th>
            <th>Entry</th>
            <th>Exit</th>
            <th>Held</th>
            <th>P&L</th>
            <th>R</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t, i) => (
            <tr key={i}>
              <td><strong>{t.ticker}</strong></td>
              <td className="mono">{t.entry_date}</td>
              <td className="mono">
                {t.exit_date}
                <span className="edge-exit-reason">{t.exit_reason}</span>
              </td>
              <td className="mono">{t.hold_days}d</td>
              <td className={`mono ${t.pnl_pct >= 0 ? 'pos' : 'neg'}`}>
                {t.pnl_pct >= 0 ? '+' : ''}{t.pnl_pct}%
              </td>
              <td className={`mono ${t.r_multiple >= 0 ? 'pos' : 'neg'}`}>
                {t.r_multiple >= 0 ? '+' : ''}{t.r_multiple}R
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─── Per-Ticker Lookup ── search any ticker, see how every strategy has performed
function TickerLookup({ market }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)  // { swing_trade: stats, mean_reversion: stats, ... }
  const [loading, setLoading] = useState(false)

  async function search(t) {
    const ticker = (t || '').trim().toUpperCase()
    if (!ticker) { setResults(null); return }
    setLoading(true)
    // Pull per_ticker data from all 4 strategies in parallel
    const modes = ['swing_trade', 'mean_reversion', 'momentum', 'covered_call']
    const responses = await Promise.all(modes.map(m =>
      fetch(`${API_BASE}/edge-lab/results?market=${market}&mode=${m}`)
        .then(r => r.ok ? r.json() : null)
        .catch(() => null)
    ))
    const out = {}
    for (let i = 0; i < modes.length; i++) {
      const data = responses[i]
      if (!data) { out[modes[i]] = null; continue }
      const variants = market === 'nse' ? [ticker, `${ticker}.NS`] : [ticker]
      let stats = null
      for (const v of variants) {
        if (data.per_ticker?.[v]) { stats = data.per_ticker[v]; break }
      }
      out[modes[i]] = stats
    }
    setResults({ ticker, byMode: out })
    setLoading(false)
  }

  return (
    <div className="edge-lookup-card">
      <div className="edge-lookup-header">
        <h3 className="edge-section-title">
          <span>🔎 Look up any ticker</span>
          <span className="edge-section-sub">See how every strategy has performed on this name</span>
        </h3>
      </div>
      <div className="edge-lookup-input">
        <input
          type="text"
          className="control-input"
          placeholder={market === 'nse' ? 'TATASTEEL' : 'AAPL'}
          value={query}
          onChange={e => setQuery(e.target.value.toUpperCase())}
          onKeyDown={e => { if (e.key === 'Enter') search(query) }}
        />
        <button className="btn btn-primary" onClick={() => search(query)} disabled={loading || !query.trim()}>
          {loading ? 'Looking up...' : 'Look up'}
        </button>
      </div>

      {results && (
        <div className="edge-lookup-results">
          <div className="edge-lookup-ticker">📊 {results.ticker}</div>
          <table className="edge-lookup-table">
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Trades</th>
                <th>Win Rate</th>
                <th>Avg R</th>
                <th>Best / Worst</th>
              </tr>
            </thead>
            <tbody>
              {MODES.map(m => {
                const s = results.byMode[m.id]
                return (
                  <tr key={m.id}>
                    <td><strong>{m.label}</strong></td>
                    {s ? (
                      <>
                        <td className="mono">{s.trades}</td>
                        <td className={`mono ${s.win_rate >= 50 ? 'pos' : 'neg'}`}>{s.win_rate}%</td>
                        <td className={`mono ${s.avg_r >= 0 ? 'pos' : 'neg'}`}>
                          {s.avg_r >= 0 ? '+' : ''}{s.avg_r}R
                        </td>
                        <td className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          <span className="pos">+{s.best_r}R</span> / <span className="neg">{s.worst_r}R</span>
                        </td>
                      </>
                    ) : (
                      <td colSpan={4} className="edge-lookup-empty">— no signals fired on this ticker over 5y</td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="edge-lookup-note">
            <strong>Pick the strategy with the strongest combination of win rate AND positive avg R.</strong>
            {' '}Avoid strategies where the ticker has fewer than 3 historical signals — sample too small to trust.
          </div>
        </div>
      )}
    </div>
  )
}


export default function EdgeLab() {
  const { market } = useMarket()
  const [mode, setMode] = useState('covered_call')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setData(null)
    fetch(`${API_BASE}/edge-lab/results?market=${market}&mode=${mode}`)
      .then(r => {
        if (!r.ok) throw new Error(`No backtest cache for ${market}/${mode}`)
        return r.json()
      })
      .then(d => { if (!cancelled) { setData(d); setLoading(false) } })
      .catch(e => { if (!cancelled) { setError(e.message); setLoading(false) } })
    return () => { cancelled = true }
  }, [market, mode])

  // Compute "vs buy & hold" placeholder comparison
  const expectancyTone = data?.expectancy_r > 0 ? 'pos' : 'neg'

  return (
    <>
      <div className="page-header">
        <h2>
          <FlaskConical size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />
          Edge Lab <span className="edge-beta">5-year backtest</span>
        </h2>
        <div className="controls">
          <div className="edge-mode-tabs">
            {MODES.map(m => (
              <button
                key={m.id}
                className={`edge-mode-tab ${mode === m.id ? 'active' : ''}`}
                onClick={() => setMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="page-body edge-body">
        {/* Methodology callout */}
        <div className="edge-methodology">
          <Info size={14} />
          <div>
            <strong>How this is computed:</strong> We replay the {MODES.find(m => m.id === mode)?.label} signal
            day-by-day over the last 5 years using only data available at each historical point (no lookahead).
            Every signal becomes a simulated trade — entry at next day's open, exit at the first of stop / T1 / T2 /
            timeout. Returns are measured in <strong>R-multiples</strong> (your risk per trade = 1R).
            Costs and slippage <em>are not modeled</em> — real-world returns will be lower.
          </div>
        </div>

        {loading && (
          <div className="edge-loading">
            <Loader2 size={20} className="spinner-inline" />
            <span>Loading backtest results...</span>
          </div>
        )}

        {error && (
          <div className="edge-error">
            <AlertCircle size={16} />
            <div>
              <strong>{error}</strong>
              <p>
                Backtest results are precomputed and bundled with the deployment. If you're seeing this,
                the cache wasn't generated for {market}/{mode}. Run <code>python3 -m src.backtest.scan_backtest</code> locally
                and redeploy.
              </p>
            </div>
          </div>
        )}

        {data && (
          <>
            {/* Hero stats */}
            <div className="edge-hero-stats">
              <StatCard
                label="Total Trades"
                value={fmt(data.total_trades, 0)}
                sub={`across ${data.tickers_count} stocks · ${data.years}y`}
                icon={BarChart3}
              />
              <StatCard
                label="Win Rate"
                value={`${fmt(data.win_rate, 1)}%`}
                sub={data.win_rate >= 50 ? 'win-rate strategy' : 'fat-right-tail strategy'}
                tone={data.win_rate >= 40 ? 'pos' : 'warn'}
                icon={Target}
              />
              <StatCard
                label="Expectancy"
                value={`${data.expectancy_r >= 0 ? '+' : ''}${fmt(data.expectancy_r, 2)}R`}
                sub="per trade, on average"
                tone={expectancyTone}
                icon={TrendingUp}
              />
              <StatCard
                label="Sharpe Ratio"
                value={fmt(data.sharpe, 2)}
                sub={data.sharpe > 1 ? 'strong' : data.sharpe > 0.5 ? 'moderate' : 'weak'}
                tone={data.sharpe > 0.8 ? 'pos' : data.sharpe > 0.3 ? 'warn' : 'neg'}
                icon={Activity}
              />
              <StatCard
                label="Max Drawdown"
                value={`${fmt(data.max_drawdown_r, 2)}R`}
                sub="peak-to-trough"
                tone="warn"
                icon={Shield}
              />
              <StatCard
                label="Avg Hold"
                value={`${fmt(data.avg_hold_days, 0)}d`}
                sub={`best +${fmt(data.best_r, 1)}R · worst ${fmt(data.worst_r, 1)}R`}
                icon={Calendar}
              />
            </div>

            {/* Equity curve */}
            <div className="edge-chart-card">
              <div className="edge-chart-head">
                <h3>Cumulative R-Multiple Equity Curve</h3>
                <span className="edge-chart-sub">
                  Sum of every trade's R over time — if a flat line, no edge. Upward = real signal.
                </span>
              </div>
              <EquityCurveChart data={data.equity_curve} />
            </div>

            {/* Distribution + Exit mix side by side */}
            <div className="edge-two-col">
              <div className="edge-chart-card">
                <div className="edge-chart-head">
                  <h3>Trade Outcome Distribution</h3>
                  <span className="edge-chart-sub">
                    How wide is the right tail? Fat winners offset many small losers.
                  </span>
                </div>
                <RHistogram data={data.r_histogram} />
              </div>

              <div className="edge-chart-card">
                <div className="edge-chart-head">
                  <h3>Exit Reason Mix</h3>
                  <span className="edge-chart-sub">
                    What actually closes the trades?
                  </span>
                </div>
                <div className="edge-exit-mix">
                  {[
                    { key: 'stop', label: '🛑 Stop hit', color: '#f87171' },
                    { key: 't1', label: '🎯 Target 1', color: '#fbbf24' },
                    { key: 't2', label: '🎯🎯 Target 2', color: '#4ade80' },
                    { key: 'timeout', label: '⏱ Timeout', color: '#94a3b8' },
                  ].map(({ key, label, color }) => {
                    const count = data.exit_mix?.[key] || 0
                    const pct = data.total_trades > 0 ? (count / data.total_trades * 100) : 0
                    return (
                      <div key={key} className="edge-exit-row">
                        <div className="edge-exit-label">{label}</div>
                        <div className="edge-exit-bar-track">
                          <div className="edge-exit-bar-fill" style={{
                            width: `${pct}%`,
                            background: color,
                          }} />
                        </div>
                        <div className="edge-exit-pct">{fmt(pct, 0)}%</div>
                        <div className="edge-exit-count">({count})</div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Year-by-year */}
            <div className="edge-chart-card">
              <div className="edge-chart-head">
                <h3>Year-by-Year Breakdown</h3>
                <span className="edge-chart-sub">
                  Did the edge persist across regimes? Look for consistency, not just one good year.
                </span>
              </div>
              <YearlyBreakdown data={data.yearly} />
            </div>

            {/* Sample best / worst trades */}
            <div className="edge-two-col">
              <SampleTrades title="🏆 Top 5 Trades" trades={data.best_trades} market={market} />
              <SampleTrades title="💀 Worst 5 Trades" trades={data.worst_trades} market={market} />
            </div>

            {/* Universal ticker lookup — search any ticker across all strategies */}
            <TickerLookup market={market} />

            {/* Methodology footer + honest disclaimers */}
            <div className="edge-disclaimer">
              <strong>Honest Disclosures:</strong>
              <ul>
                <li>This backtest does <strong>not</strong> model transaction costs, slippage, or partial fills. Real returns will be lower (typically 20-40% lower after costs).</li>
                <li>Universe is the CURRENT watchlist — survivorship bias is present. Stocks that delisted are excluded.</li>
                <li>Past performance does not predict future results. A signal that worked 2020-2025 may fail in a different regime.</li>
                <li>R-multiples assume risk per trade is normalized — if you size differently, your actual returns will scale with your position sizing rules.</li>
                <li>Cooldown rule: same ticker can only trigger a new signal 5 days after the previous exit. Prevents overlapping positions in one name.</li>
              </ul>
              <p className="edge-disclaimer-footer">
                Generated: {data.generated_at?.slice(0, 16) || 'unknown'} · Run time: {data.duration_seconds}s
              </p>
            </div>
          </>
        )}
      </div>
    </>
  )
}
