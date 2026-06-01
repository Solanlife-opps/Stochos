import { useState, useEffect, useCallback, useMemo, useRef, Fragment } from 'react'
import {
  BookOpen, TrendingUp, TrendingDown, X, CheckCircle2, Trash2,
  Activity, Award, Target, AlertCircle, Loader2, Sparkles, GraduationCap,
  RefreshCw,
} from 'lucide-react'
import { useMarket } from '../MarketContext'
import { useAuth } from '../AuthContext'
import { API_BASE } from '../config'
import {
  listTrades, closeTrade as fbCloseTrade, deleteTrade as fbDeleteTrade,
  updateTradeLesson, holdDays,
  computePnL, computeLivePnL, computeStats, buildEquityCurve, strategyBreakdown,
} from '../journalStore'

function cur(market) { return market === 'nse' ? '₹' : '$' }
function fmt(n, sym) {
  if (n == null) return '—'
  return `${sym}${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
}
function fmtMoney(n, sym) {
  if (n == null) return '—'
  const abs = Math.abs(n)
  const prefix = n < 0 ? '-' : ''
  const v = abs
  if (v >= 10000000) return `${prefix}${sym}${(v / 10000000).toFixed(2)}Cr`
  if (v >= 100000) return `${prefix}${sym}${(v / 100000).toFixed(2)}L`
  if (v >= 1000) return `${prefix}${sym}${(v / 1000).toFixed(1)}K`
  return `${prefix}${sym}${v.toFixed(0)}`
}

// ─── SVG equity curve chart ───
function EquityCurve({ data, sym }) {
  if (!data || data.length === 0) return null
  const w = 800
  const h = 200
  const pad = { l: 50, r: 20, t: 20, b: 30 }
  const innerW = w - pad.l - pad.r
  const innerH = h - pad.t - pad.b

  const values = data.map(d => d.cumulative)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const range = (max - min) || 1

  const xStep = data.length > 1 ? innerW / (data.length - 1) : 0
  const points = data.map((d, i) => ({
    x: pad.l + i * xStep,
    y: pad.t + innerH - ((d.cumulative - min) / range) * innerH,
    ...d,
  }))

  const pathD = points.length === 1
    ? `M ${points[0].x} ${points[0].y}`
    : 'M ' + points.map(p => `${p.x} ${p.y}`).join(' L ')

  const fillD = pathD + ` L ${points[points.length - 1].x} ${pad.t + innerH} L ${points[0].x} ${pad.t + innerH} Z`

  const zeroY = pad.t + innerH - ((0 - min) / range) * innerH
  const isPositive = values[values.length - 1] >= 0

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="dash-equity-svg" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={isPositive ? '#4ade80' : '#f87171'} stopOpacity="0.25" />
          <stop offset="100%" stopColor={isPositive ? '#4ade80' : '#f87171'} stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* zero line */}
      <line x1={pad.l} y1={zeroY} x2={w - pad.r} y2={zeroY} stroke="rgba(255,255,255,0.1)" strokeDasharray="4 4" />
      {/* y-axis labels */}
      <text x="10" y={pad.t + 4} fill="#888" fontSize="10">{fmtMoney(max, sym)}</text>
      <text x="10" y={zeroY + 4} fill="#888" fontSize="10">{fmtMoney(0, sym)}</text>
      <text x="10" y={pad.t + innerH + 4} fill="#888" fontSize="10">{fmtMoney(min, sym)}</text>
      {/* x-axis labels */}
      {data.length > 0 && (
        <>
          <text x={pad.l} y={h - 8} fill="#888" fontSize="10">{data[0].date}</text>
          <text x={w - pad.r} y={h - 8} fill="#888" fontSize="10" textAnchor="end">
            {data[data.length - 1].date}
          </text>
        </>
      )}
      {/* fill */}
      <path d={fillD} fill="url(#equityFill)" />
      {/* line */}
      <path d={pathD} fill="none" stroke={isPositive ? '#4ade80' : '#f87171'} strokeWidth="2" />
      {/* points */}
      {points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="3" fill={isPositive ? '#4ade80' : '#f87171'}>
          <title>{p.date} · {p.ticker}: {fmt(p.pnl, sym)} (cum {fmt(p.cumulative, sym)})</title>
        </circle>
      ))}
    </svg>
  )
}

// ─── Big stat cards ───
function StatCard({ label, value, sub, positive, neutral }) {
  const color = neutral ? 'var(--text-primary)' : (positive ? '#4ade80' : '#f87171')
  return (
    <div className="dash-stat-card">
      <span className="dash-stat-label">{label}</span>
      <span className="dash-stat-value" style={{ color }}>{value}</span>
      {sub && <span className="dash-stat-sub">{sub}</span>}
    </div>
  )
}

// ─── Strategy performance breakdown ───
function StrategyBreakdown({ rows, sym }) {
  if (!rows || rows.length === 0) return null
  return (
    <div className="dash-strategy-card">
      <h3 className="dash-section-title">Performance by strategy</h3>
      <table className="dash-strategy-table">
        <thead>
          <tr>
            <th>Strategy</th>
            <th>Trades</th>
            <th>Win Rate</th>
            <th>Total P&L</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.scan_type}>
              <td><span className="dash-strategy-chip">{r.scan_type}</span></td>
              <td>{r.wins}/{r.count}</td>
              <td>
                <span className={r.win_rate >= 50 ? 'pos' : 'neg'}>{r.win_rate}%</span>
              </td>
              <td className={r.total_pnl >= 0 ? 'pos' : 'neg'}>
                {r.total_pnl >= 0 ? '+' : ''}{fmtMoney(r.total_pnl, sym)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─── Close-trade modal ───
function CloseTradeModal({ trade, onClose, onSubmit, currentPrice }) {
  const [price, setPrice] = useState(currentPrice ? String(currentPrice) : '')
  useEffect(() => { setPrice(currentPrice ? String(currentPrice) : '') }, [currentPrice])
  if (!trade) return null
  const sym = cur(trade.market)
  const entry = trade.entry_price || ((trade.entry_low + trade.entry_high) / 2)
  return (
    <div className="opp-modal-overlay" onClick={onClose}>
      <div className="opp-modal" onClick={e => e.stopPropagation()}>
        <div className="opp-modal-header">
          <h3>Close Trade — {trade.ticker}</h3>
          <button className="opp-modal-close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="opp-modal-body">
          <div className="opp-modal-row">
            <label>Exit price ({sym})</label>
            <input
              type="number" step="0.01" className="control-input"
              value={price} onChange={e => setPrice(e.target.value)} autoFocus
            />
            <span className="opp-modal-hint">
              Entry was {sym}{entry?.toFixed(2)} · {trade.shares} shares
              {currentPrice && <> · Current: {sym}{Number(currentPrice).toFixed(2)}</>}
            </span>
          </div>
          {price && entry && (
            <div className="opp-modal-preview">
              P&L: {sym}{((Number(price) - entry) * trade.shares).toFixed(2)}
              {' '}({(((Number(price) / entry) - 1) * 100).toFixed(2)}%)
            </div>
          )}
        </div>
        <div className="opp-modal-actions">
          <button className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary" disabled={!price}
            onClick={() => onSubmit(trade.id, Number(price))}
          >Close Trade</button>
        </div>
      </div>
    </div>
  )
}

// ─── AI Coach Insights — pattern analysis across all closed trades ───
function CoachInsights({ trades, market, sym }) {
  const [insights, setInsights] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const abortRef = useRef(null)
  const closedCount = trades.filter(t => t.status === 'closed').length

  const generate = useCallback(async () => {
    setLoading(true)
    setError(null)
    setInsights('')

    const closed = trades.filter(t => t.status === 'closed').slice(0, 30)
    const stats = computeStats(trades)
    const breakdown = strategyBreakdown(trades)

    const tradesStr = closed.map(t => {
      const { pnl, pnl_pct } = computePnL(t)
      const days = holdDays(t)
      return (
        `- ${t.ticker} (${t.scan_type}): entry ${sym}${t.entry_price?.toFixed(2)} → ` +
        `exit ${sym}${t.exit_price?.toFixed(2)}, ${pnl_pct?.toFixed(1)}% (${pnl >= 0 ? '+' : ''}${sym}${pnl?.toFixed(0)}), ` +
        `held ${days}d, signals: ${t.signals || 'none'}`
      )
    }).join('\n')

    const statsStr = (
      `STATS: ${stats.total_trades} closed · ${stats.open_trades} open · ` +
      `Win rate ${stats.win_rate}% · Total P&L ${sym}${stats.total_pnl} · ` +
      `Best ${sym}${stats.best_trade} · Worst ${sym}${stats.worst_trade}\n` +
      `BY STRATEGY: ` + breakdown.map(b =>
        `${b.scan_type} ${b.wins}/${b.count} (${b.win_rate}%) ${sym}${b.total_pnl}`
      ).join(' · ')
    )

    try {
      const controller = new AbortController()
      abortRef.current = controller
      const res = await fetch(`${API_BASE}/agent/journal-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market, trades_summary: tradesStr, stats_summary: statsStr }),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`Insights error ${res.status}`)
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
              setInsights(full)
            }
          } catch {}
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || 'Could not generate insights')
    } finally {
      setLoading(false)
    }
  }, [trades, market, sym])

  // Auto-generate once when we have 3+ closed trades
  useEffect(() => {
    if (closedCount >= 3 && !insights && !loading) {
      generate()
    }
  }, [closedCount, insights, loading, generate])

  useEffect(() => () => abortRef.current?.abort(), [])

  // Don't show the section until 3+ closed trades
  if (closedCount < 3) {
    return (
      <div className="dash-insights-card dash-insights-locked">
        <div className="dash-insights-header">
          <GraduationCap size={16} />
          <span>AI Coach Insights</span>
          <span className="dash-insights-locked-text">
            Unlocks after {3 - closedCount} more closed trade{3 - closedCount === 1 ? '' : 's'}
          </span>
        </div>
        <p className="dash-insights-locked-body">
          Once you have 3+ closed trades, your AI coach will analyze your patterns —
          which strategies are working, where you're leaking money, and what to focus on next.
        </p>
      </div>
    )
  }

  return (
    <div className="dash-insights-card">
      <div className="dash-insights-header">
        <GraduationCap size={16} />
        <span>AI Coach Insights</span>
        <button
          className="dash-insights-refresh"
          onClick={generate}
          disabled={loading}
          title="Regenerate"
        >
          {loading ? <Loader2 size={12} className="spinner-inline" /> : <RefreshCw size={12} />}
        </button>
      </div>
      <div className="dash-insights-body">
        {error ? (
          <span className="dash-insights-error">{error}</span>
        ) : insights ? (
          insights.split(/\n\n+/).filter(Boolean).map((para, i) => (
            <p key={i} className="dash-insights-para">{para}</p>
          ))
        ) : (
          <span className="dash-insights-loading">
            <Loader2 size={12} className="spinner-inline" /> Coach is analyzing your trades...
          </span>
        )}
      </div>
    </div>
  )
}

// ─── Single trade's lesson, shown inline ───
function TradeLesson({ lesson }) {
  if (!lesson) return null
  return (
    <div className="dash-trade-lesson">
      <Sparkles size={11} />
      <span>{lesson}</span>
    </div>
  )
}

export default function Journal() {
  const { market } = useMarket()
  const { user } = useAuth()
  const sym = cur(market)
  const [trades, setTrades] = useState([])
  const [livePrices, setLivePrices] = useState({})
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [closing, setClosing] = useState(null)
  const [error, setError] = useState(null)

  // Load trades from Firestore
  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    setError(null)
    try {
      const status = filter === 'all' ? undefined : filter
      const data = await listTrades({ market, status })
      setTrades(data)
    } catch (e) {
      console.error(e)
      setError(e.message || 'Could not load trades')
    }
    setLoading(false)
  }, [market, filter, user])

  useEffect(() => { load() }, [load])

  // Fetch live prices for OPEN trades
  useEffect(() => {
    const openTickers = [...new Set(
      trades.filter(t => t.status === 'open').map(t => `${t.ticker}|${t.market || 'us'}`)
    )]
    if (openTickers.length === 0) { setLivePrices({}); return }
    let cancelled = false
    Promise.all(openTickers.map(async key => {
      const [ticker, mkt] = key.split('|')
      try {
        const r = await fetch(`${API_BASE}/tickers/price?ticker=${ticker}&market=${mkt}`)
        if (!r.ok) return [key, null]
        const d = await r.json()
        return [key, d.price]
      } catch { return [key, null] }
    })).then(results => {
      if (cancelled) return
      const map = {}
      for (const [key, price] of results) {
        if (price) map[key] = price
      }
      setLivePrices(map)
    })
    return () => { cancelled = true }
  }, [trades])

  // Filter for display
  const filteredTrades = useMemo(() => {
    if (filter === 'all') return trades
    return trades.filter(t => t.status === filter)
  }, [trades, filter])

  // Aggregates
  const stats = useMemo(() => computeStats(trades), [trades])
  const equityCurve = useMemo(() => buildEquityCurve(trades), [trades])
  const breakdown = useMemo(() => strategyBreakdown(trades), [trades])

  // Unrealized P&L on open positions
  const unrealized = useMemo(() => {
    return trades
      .filter(t => t.status === 'open')
      .reduce((sum, t) => {
        const key = `${t.ticker}|${t.market || 'us'}`
        const live = computeLivePnL(t, livePrices[key])
        return sum + (live?.pnl || 0)
      }, 0)
  }, [trades, livePrices])

  async function handleClose(id, exitPrice) {
    try {
      const trade = trades.find(t => t.id === id)
      await fbCloseTrade(id, exitPrice)
      setClosing(null)
      load()
      // Fire-and-forget: generate AI lesson and save back to Firestore
      if (trade) generateLessonForClose(trade, exitPrice)
    } catch (e) { console.error(e); alert('Could not close trade') }
  }

  async function generateLessonForClose(trade, exitPrice) {
    try {
      const days = trade.exit_date
        ? holdDays({ ...trade, exit_date: new Date().toISOString() })
        : Math.max(0, Math.round((Date.now() - new Date(trade.created_at_iso || trade.created_at)) / 86400000))
      const res = await fetch(`${API_BASE}/agent/trade-lesson`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: trade.ticker,
          market: trade.market || 'us',
          scan_type: trade.scan_type || '',
          entry_price: trade.entry_price,
          exit_price: Number(exitPrice),
          stop_loss: trade.stop_loss,
          target_1: trade.target_1,
          target_2: trade.target_2,
          shares: trade.shares,
          signals: trade.signals || '',
          hold_days: days,
        }),
      })
      if (!res.ok) return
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
            if (data.type === 'content') full += data.text
          } catch {}
        }
      }
      const lesson = full.trim()
      if (lesson) {
        await updateTradeLesson(trade.id, lesson)
        load()  // refresh to show the lesson
      }
    } catch (e) { console.error('Could not generate lesson:', e) }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this trade from the journal?')) return
    try {
      await fbDeleteTrade(id)
      load()
    } catch (e) { console.error(e); alert('Could not delete trade') }
  }

  return (
    <>
      <div className="page-header">
        <h2><BookOpen size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />My Trades</h2>
        <div className="controls">
          <div className="journal-filter-tabs">
            {['all', 'open', 'closed'].map(f => (
              <button
                key={f}
                className={`journal-filter-tab ${filter === f ? 'active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="page-body dash-body">
        {error && (
          <div className="agent-error">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <>
            <div className="dash-stats-row">
              {[1,2,3,4,5].map(i => (
                <div key={i} className="skeleton-card dash-skeleton-stat">
                  <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '70%', marginBottom: 8 }} />
                  <div className="skeleton skeleton-line skeleton-line-xl" style={{ width: '50%' }} />
                </div>
              ))}
            </div>
            <div className="skeleton-card" style={{ height: 220 }}>
              <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '120px', marginBottom: 16 }} />
              <div className="skeleton skeleton-block" style={{ height: 160 }} />
            </div>
            <div className="skeleton-card" style={{ height: 180 }}>
              <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '160px', marginBottom: 12 }} />
              <div className="skeleton skeleton-line" style={{ width: '100%', marginBottom: 8 }} />
              <div className="skeleton skeleton-line" style={{ width: '95%', marginBottom: 8 }} />
              <div className="skeleton skeleton-line" style={{ width: '90%' }} />
            </div>
          </>
        ) : trades.length === 0 ? (
          <div className="journal-empty">
            <BookOpen size={40} strokeWidth={1.5} />
            <h3>No trades yet</h3>
            <p>
              When you take a trade from the <strong>Today</strong> brief or any other page,
              it'll appear here. Every trade — winners and losers — is tracked so you can find
              your real edge over time.
            </p>
          </div>
        ) : (
          <>
            {/* ── DASHBOARD: top stats ── */}
            <div className="dash-stats-row">
              <StatCard
                label="Realized P&L"
                value={`${stats.total_pnl >= 0 ? '+' : ''}${fmtMoney(stats.total_pnl, sym)}`}
                sub={`${stats.total_trades} closed`}
                positive={stats.total_pnl >= 0}
              />
              <StatCard
                label="Unrealized P&L"
                value={`${unrealized >= 0 ? '+' : ''}${fmtMoney(unrealized, sym)}`}
                sub={`${stats.open_trades} open`}
                positive={unrealized >= 0}
              />
              <StatCard
                label="Win Rate"
                value={`${stats.win_rate}%`}
                sub={stats.total_trades > 0 ? `${Math.round(stats.win_rate * stats.total_trades / 100)} wins / ${stats.total_trades}` : '—'}
                positive={stats.win_rate >= 50}
              />
              <StatCard
                label="Best Trade"
                value={`+${fmtMoney(stats.best_trade, sym)}`}
                sub=" "
                positive
              />
              <StatCard
                label="Worst Trade"
                value={fmtMoney(stats.worst_trade, sym)}
                sub=" "
                positive={false}
              />
            </div>

            {/* ── AI Coach Insights ── */}
            <CoachInsights trades={trades} market={market} sym={sym} />

            {/* ── Equity curve ── */}
            {equityCurve.length > 0 && (
              <div className="dash-chart-card">
                <h3 className="dash-section-title">
                  Equity Curve
                  <span className="dash-section-sub">cumulative P&L from closed trades</span>
                </h3>
                <EquityCurve data={equityCurve} sym={sym} />
              </div>
            )}

            {/* ── Strategy breakdown ── */}
            <StrategyBreakdown rows={breakdown} sym={sym} />

            {/* ── Trades table ── */}
            <div className="dash-trades-card">
              <h3 className="dash-section-title">
                {filter === 'all' ? 'All trades' : filter === 'open' ? 'Open positions' : 'Closed trades'}
                <span className="dash-section-sub">{filteredTrades.length} entries</span>
              </h3>
              <div className="journal-table-wrap">
                <table className="journal-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Ticker</th>
                      <th>Strategy</th>
                      <th>Entry</th>
                      <th>Stop / T1 / T2</th>
                      <th>Shares</th>
                      <th>Status / Current</th>
                      <th>P&L</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTrades.map(t => {
                      const tSym = cur(t.market)
                      const isOpen = t.status === 'open'
                      const liveKey = `${t.ticker}|${t.market || 'us'}`
                      const live = isOpen ? computeLivePnL(t, livePrices[liveKey]) : null
                      const closed = !isOpen ? computePnL(t) : null
                      const showPnl = live?.pnl ?? closed?.pnl
                      const showPnlPct = live?.pnl_pct ?? closed?.pnl_pct
                      const pnlPos = (showPnl ?? 0) >= 0
                      return (
                        <Fragment key={t.id}>
                          <tr className={isOpen ? 'open' : 'closed'}>
                            <td className="mono">{(t.created_at_iso || t.created_at || '').slice(0, 10)}</td>
                            <td><strong>{t.ticker}</strong></td>
                            <td><span className="journal-strategy-chip">{t.scan_type || '—'}</span></td>
                            <td className="mono">{fmt(t.entry_price, tSym)}</td>
                            <td className="mono journal-levels">
                              <span className="neg">{fmt(t.stop_loss, tSym)}</span> ·
                              <span className="pos"> {fmt(t.target_1, tSym)}</span> ·
                              <span className="pos"> {fmt(t.target_2, tSym)}</span>
                            </td>
                            <td className="mono">{t.shares || '—'}</td>
                            <td>
                              {isOpen ? (
                                <div className="journal-status-cell">
                                  <span className="journal-status-open">OPEN</span>
                                  {live?.currentPrice && (
                                    <span className="mono journal-current">
                                      {fmt(live.currentPrice, tSym)}
                                      {live.hint === 'stop-hit' && <span className="journal-hint neg"> 🛑</span>}
                                      {live.hint === 'target-1-hit' && <span className="journal-hint pos"> 🎯</span>}
                                      {live.hint === 'target-2-hit' && <span className="journal-hint pos"> 🎯🎯</span>}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="mono">
                                  {fmt(t.exit_price, tSym)}{' '}
                                  <span style={{ color: 'var(--text-tertiary)', fontSize: 10 }}>
                                    ({(t.exit_date || '').slice(0, 10)})
                                  </span>
                                </span>
                              )}
                            </td>
                            <td className={`mono ${showPnl != null ? (pnlPos ? 'pos' : 'neg') : ''}`}>
                              {showPnl != null ? (
                                <>
                                  {pnlPos ? '+' : ''}{fmtMoney(showPnl, tSym)}
                                  <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>
                                    {pnlPos ? '+' : ''}{showPnlPct?.toFixed(2)}%
                                  </div>
                                </>
                              ) : '—'}
                            </td>
                            <td>
                              <div className="journal-actions">
                                {isOpen && (
                                  <button
                                    className="btn btn-outline btn-sm"
                                    onClick={() => setClosing(t)}
                                    title="Close trade"
                                  ><CheckCircle2 size={12} /></button>
                                )}
                                <button
                                  className="btn btn-outline btn-sm"
                                  onClick={() => handleDelete(t.id)}
                                  title="Delete"
                                ><Trash2 size={12} /></button>
                              </div>
                            </td>
                          </tr>
                          {t.lesson && (
                            <tr className="dash-lesson-row">
                              <td colSpan={9}>
                                <TradeLesson lesson={t.lesson} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      <CloseTradeModal
        trade={closing}
        onClose={() => setClosing(null)}
        onSubmit={handleClose}
        currentPrice={closing ? livePrices[`${closing.ticker}|${closing.market || 'us'}`] : null}
      />
    </>
  )
}
