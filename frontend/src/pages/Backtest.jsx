import { useState } from 'react'
import { History, RefreshCw, AlertCircle, TrendingUp, TrendingDown, ChevronDown, ChevronUp, Download } from 'lucide-react'
import { API_BASE } from '../config'
import { useMarket } from '../MarketContext'

function formatMoney(n, sym = '$') {
  if (Math.abs(n) >= 1000) return sym + n.toLocaleString(undefined, { maximumFractionDigits: 0 })
  return sym + n.toFixed(0)
}

function MetricCard({ label, value, sub, positive }) {
  return (
    <div className="bt-metric">
      <span className="bt-metric-label">{label}</span>
      <span className={`bt-metric-value ${positive === true ? 'positive' : positive === false ? 'negative' : ''}`}>{value}</span>
      {sub && <span className="bt-metric-sub">{sub}</span>}
    </div>
  )
}

function EquityChart({ data, sym }) {
  if (!data || data.length < 2) return null
  const values = data.map(d => d.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const w = 100
  const h = 40

  const points = data.map((d, i) => {
    const x = (i / (data.length - 1)) * w
    const y = h - ((d.value - min) / range) * h
    return `${x},${y}`
  }).join(' ')

  const lastVal = values[values.length - 1]
  const firstVal = values[0]
  const isUp = lastVal >= firstVal

  return (
    <div className="bt-equity-chart">
      <div className="bt-equity-header">
        <span className="bt-equity-title">Equity Curve</span>
        <span className={`bt-equity-change ${isUp ? 'positive' : 'negative'}`}>
          {isUp ? '+' : ''}{((lastVal - firstVal) / firstVal * 100).toFixed(1)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="bt-equity-svg" preserveAspectRatio="none">
        <polyline
          fill="none"
          stroke={isUp ? '#4ade80' : '#f87171'}
          strokeWidth="1"
          points={points}
        />
      </svg>
      <div className="bt-equity-labels">
        <span>{data[0]?.date}</span>
        <span>{data[data.length - 1]?.date}</span>
      </div>
    </div>
  )
}

function TradeRow({ trade, sym, isExpanded, onToggle }) {
  const pnl = trade.pnl || trade.profit || 0
  const isProfit = pnl >= 0
  return (
    <>
      <tr className={`scr-row ${isExpanded ? 'expanded' : ''}`} onClick={onToggle}>
        <td><span className="scr-ticker">{trade.ticker}</span></td>
        <td>{trade.entry_date || trade.date || '—'}</td>
        <td>{trade.exit_date || '—'}</td>
        <td className="right mono">{sym}{(trade.entry_price || 0).toFixed(2)}</td>
        <td className="right mono">{sym}{(trade.exit_price || 0).toFixed(2)}</td>
        <td className={`right mono ${isProfit ? 'positive' : 'negative'}`}>
          {isProfit ? '+' : ''}{formatMoney(pnl, sym)}
        </td>
        <td className="scr-expand-cell">
          {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </td>
      </tr>
      {isExpanded && (
        <tr className="scr-detail-row">
          <td colSpan={7}>
            <div className="scr-detail-content" style={{ padding: '12px 16px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10, fontSize: 12 }}>
                {trade.strategy && <div><span style={{ color: 'var(--text-muted)' }}>Strategy:</span> {trade.strategy}</div>}
                {trade.strike && <div><span style={{ color: 'var(--text-muted)' }}>Strike:</span> {sym}{trade.strike}</div>}
                {trade.premium && <div><span style={{ color: 'var(--text-muted)' }}>Premium:</span> {sym}{trade.premium}</div>}
                {trade.dte != null && <div><span style={{ color: 'var(--text-muted)' }}>DTE:</span> {trade.dte}</div>}
                {trade.contracts && <div><span style={{ color: 'var(--text-muted)' }}>Contracts:</span> {trade.contracts}</div>}
                {trade.reason && <div style={{ gridColumn: '1 / -1' }}><span style={{ color: 'var(--text-muted)' }}>Reason:</span> {trade.reason}</div>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

export default function Backtest() {
  const { market, isNse, currencySymbol } = useMarket()
  const [ticker, setTicker] = useState(isNse ? 'RELIANCE' : 'AAPL')
  const [strategy, setStrategy] = useState('covered_call')
  const [days, setDays] = useState('365')
  const [capital, setCapital] = useState(isNse ? '5000000' : '100000')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [expandedTrade, setExpandedTrade] = useState(null)

  const sym = currencySymbol

  async function runBacktest() {
    setLoading(true)
    setError(null)
    setResult(null)
    setExpandedTrade(null)
    try {
      const t = isNse ? `${ticker.trim().toUpperCase()}.NS` : ticker.trim().toUpperCase()
      const params = new URLSearchParams({
        market, strategy, ticker: t,
        days: days || '365',
        capital: capital || '100000',
      })
      const res = await fetch(`${API_BASE}/backtest?${params}`)
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || `Backtest failed (${res.status})`)
      }
      const data = await res.json()
      setResult(data)
    } catch (err) {
      console.error('Backtest failed:', err)
      setError(err.message || 'Could not run backtest. Try a different ticker or period.')
    }
    setLoading(false)
  }

  function exportCsv() {
    if (!result?.trades?.length) return
    const headers = ['Ticker', 'Entry Date', 'Exit Date', 'Entry Price', 'Exit Price', 'PnL', 'Strategy']
    const rows = result.trades.map(t => [
      t.ticker, t.entry_date || '', t.exit_date || '',
      (t.entry_price || 0).toFixed(2), (t.exit_price || 0).toFixed(2),
      (t.pnl || t.profit || 0).toFixed(2), t.strategy || strategy
    ])
    const csv = [headers, ...rows].map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `backtest_${ticker}_${days}d.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const m = result?.metrics || {}

  return (
    <>
      <div className="page-header">
        <h2>Backtest</h2>
        <div className="controls">
          <div className="control-group">
            <label>Ticker</label>
            <input
              className="control-input"
              placeholder={isNse ? 'RELIANCE' : 'AAPL'}
              value={ticker}
              onChange={e => setTicker(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && runBacktest()}
              style={{ width: '90px' }}
            />
          </div>
          <div className="control-group">
            <label>Strategy</label>
            <select className="control-select" value={strategy} onChange={e => setStrategy(e.target.value)}>
              <option value="covered_call">Covered Call</option>
              <option value="naked_call">Naked Call</option>
              <option value="leaps_pmcc">LEAPS</option>
            </select>
          </div>
          <div className="control-group">
            <label>Period</label>
            <select className="control-select" value={days} onChange={e => setDays(e.target.value)}>
              <option value="90">3 Months</option>
              <option value="180">6 Months</option>
              <option value="365">1 Year</option>
              <option value="730">2 Years</option>
            </select>
          </div>
          <div className="control-group">
            <label>Capital ({sym})</label>
            <input
              className="control-input"
              type="number"
              min="1000"
              step="10000"
              value={capital}
              onChange={e => setCapital(e.target.value)}
              style={{ width: '100px' }}
            />
          </div>
          <button className="btn btn-primary" onClick={runBacktest} disabled={loading}>
            {loading ? <><RefreshCw size={14} className="spinner-inline" /> Running...</> : <><History size={14} /> Run</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {/* Info banner */}
        <div className="fno-info-banner">
          <History size={14} />
          <span>
            Test how a <strong>call selling strategy</strong> would have performed historically.
            Enter a ticker, pick a strategy, and see the simulated trades and returns.
          </span>
        </div>

        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={runBacktest}>Retry</button>
          </div>
        )}

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <div>
              <div>Running backtest on {ticker.toUpperCase()} for {days} days...</div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Simulating {strategy.replace('_', ' ')} trades with {sym}{parseInt(capital).toLocaleString()} capital
              </div>
            </div>
          </div>
        )}

        {!loading && !result && !error && (
          <div className="empty-state">
            <History size={40} strokeWidth={1} />
            <p>Configure your backtest above and click Run to see historical results.</p>
          </div>
        )}

        {result && (
          <>
            {/* Metrics */}
            <div className="bt-metrics-grid">
              <MetricCard
                label="Total Return"
                value={m.total_return != null ? (() => {
                  const v = Math.abs(m.total_return) > 1 ? m.total_return : m.total_return * 100
                  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
                })() : '—'}
                positive={m.total_return >= 0}
              />
              <MetricCard
                label="Total PnL"
                value={m.total_pnl != null ? formatMoney(m.total_pnl, sym) : '—'}
                positive={m.total_pnl >= 0}
              />
              <MetricCard
                label="Win Rate"
                value={m.win_rate != null ? (() => {
                  const v = m.win_rate > 1 ? m.win_rate : m.win_rate * 100
                  return `${v.toFixed(0)}%`
                })() : '—'}
                positive={(m.win_rate > 1 ? m.win_rate : m.win_rate * 100) >= 50}
              />
              <MetricCard
                label="Total Trades"
                value={m.total_trades || result.trades?.length || '—'}
              />
              <MetricCard
                label="Max Drawdown"
                value={m.max_drawdown != null ? (() => {
                  const v = Math.abs(m.max_drawdown) > 1 ? Math.abs(m.max_drawdown) : Math.abs(m.max_drawdown) * 100
                  return `${v.toFixed(1)}%`
                })() : '—'}
                positive={false}
              />
              <MetricCard
                label="Avg Trade PnL"
                value={m.avg_pnl != null ? formatMoney(m.avg_pnl, sym) : '—'}
                positive={m.avg_pnl >= 0}
              />
            </div>

            {/* Equity curve */}
            {result.equity_curve?.length > 1 && (
              <EquityChart data={result.equity_curve} sym={sym} />
            )}

            {/* Trades table */}
            {result.trades?.length > 0 && (
              <>
                <div className="scr-toolbar" style={{ marginTop: 16 }}>
                  <div className="scr-toolbar-left">
                    <span className="scr-result-count">{result.trades.length} trades</span>
                  </div>
                  <div className="scr-toolbar-right">
                    <button className="btn btn-outline btn-sm" onClick={exportCsv}>
                      <Download size={13} /> CSV
                    </button>
                  </div>
                </div>
                <div className="scr-table-wrap">
                  <table className="scr-table">
                    <thead>
                      <tr>
                        <th>Ticker</th>
                        <th>Entry</th>
                        <th>Exit</th>
                        <th className="right">Entry Price</th>
                        <th className="right">Exit Price</th>
                        <th className="right">PnL</th>
                        <th style={{ width: 28 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.trades.map((t, i) => (
                        <TradeRow
                          key={i}
                          trade={t}
                          sym={sym}
                          isExpanded={expandedTrade === i}
                          onToggle={() => setExpandedTrade(expandedTrade === i ? null : i)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  )
}
