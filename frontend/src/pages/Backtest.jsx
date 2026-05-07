import { useState } from 'react'
import { BarChart3, Play, AlertCircle } from 'lucide-react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { API_BASE } from '../config'

export default function Backtest() {
  const [market, setMarket] = useState('us')
  const [strategy, setStrategy] = useState('covered_call')
  const [ticker, setTicker] = useState('AAPL')
  const [days, setDays] = useState('365')
  const [capital, setCapital] = useState('100000')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  async function runBacktest() {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        market, strategy,
        ticker: ticker.trim().toUpperCase(),
        days, capital,
      })
      const res = await fetch(`${API_BASE}/backtest?${params}`)
      if (!res.ok) throw new Error(`Backtest failed (${res.status})`)
      const data = await res.json()
      setResults(data)
    } catch (err) {
      console.error('Backtest failed:', err)
      setError('Backtest failed. Check the ticker and try again.')
    }
    setLoading(false)
  }

  const m = results?.metrics || {}
  const equityCurve = (results?.equity_curve || [])
    .filter((_, i, arr) => i % Math.max(1, Math.floor(arr.length / 100)) === 0)
    .map(p => ({
      date: p.date?.slice(5) || '',
      value: Math.round(p.value),
    }))

  return (
    <>
      <div className="page-header">
        <h2>Backtest</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="bt-market">Market</label>
            <select id="bt-market" className="control-select" value={market} onChange={e => setMarket(e.target.value)}>
              <option value="us">US</option>
              <option value="nse">NSE</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="bt-strategy">Strategy</label>
            <select id="bt-strategy" className="control-select" value={strategy} onChange={e => setStrategy(e.target.value)}>
              <option value="covered_call">Covered Call</option>
              <option value="naked_call">Naked Call</option>
              <option value="leaps_pmcc">LEAPS / PMCC</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="bt-ticker">Ticker</label>
            <input id="bt-ticker" className="control-input" value={ticker} onChange={e => setTicker(e.target.value)} />
          </div>
          <div className="control-group">
            <label htmlFor="bt-days">Days</label>
            <input id="bt-days" className="control-input" type="number" value={days} onChange={e => setDays(e.target.value)} style={{ width: '70px' }} />
          </div>
          <div className="control-group">
            <label htmlFor="bt-capital">Capital</label>
            <input id="bt-capital" className="control-input" type="number" value={capital} onChange={e => setCapital(e.target.value)} style={{ width: '100px' }} />
          </div>
          <button className="btn btn-primary" onClick={runBacktest} disabled={loading}>
            {loading ? 'Running...' : <><Play size={14} /> Run</>}
          </button>
        </div>
      </div>

      <div className="page-body">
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
            <span>Running backtest on {ticker} ({days} days)...</span>
          </div>
        )}

        {!loading && results && (
          <>
            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-label">Total Trades</div>
                <div className="stat-value">{m.total_trades || 0}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Total P&L</div>
                <div className={`stat-value ${(m.total_pnl || 0) >= 0 ? 'positive' : 'negative'}`}>
                  ${(m.total_pnl || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Return</div>
                <div className={`stat-value ${(m.return_pct || 0) >= 0 ? 'positive' : 'negative'}`}>
                  {(m.return_pct || 0).toFixed(2)}%
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Win Rate</div>
                <div className="stat-value">{(m.win_rate || 0).toFixed(1)}%</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Max Drawdown</div>
                <div className="stat-value negative">{(m.max_drawdown || 0).toFixed(2)}%</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Avg P&L/Trade</div>
                <div className={`stat-value ${(m.avg_pnl || 0) >= 0 ? 'positive' : 'negative'}`}>
                  ${(m.avg_pnl || 0).toFixed(2)}
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Avg Win</div>
                <div className="stat-value positive">${(m.avg_win || 0).toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Avg Loss</div>
                <div className="stat-value negative">${(m.avg_loss || 0).toFixed(2)}</div>
              </div>
            </div>

            {equityCurve.length > 1 && (
              <div className="chart-container">
                <div className="chart-title">Equity Curve</div>
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={equityCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="date" stroke="var(--text-muted)" tick={{ fontSize: 11 }} />
                    <YAxis stroke="var(--text-muted)" tick={{ fontSize: 11 }} tickFormatter={v => `$${(v / 1000).toFixed(0)}k`} />
                    <Tooltip
                      contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '13px' }}
                      labelStyle={{ color: 'var(--text-secondary)' }}
                      formatter={v => [`$${v.toLocaleString()}`, 'Portfolio']}
                    />
                    <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            {results.trades?.length > 0 && (
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Ticker</th>
                      <th>Entry Date</th>
                      <th>Exit Date</th>
                      <th className="right">Entry $</th>
                      <th className="right">Exit $</th>
                      <th className="right">P&L</th>
                      <th className="right">Days</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.trades.map((t, i) => (
                      <tr key={`${t.ticker}-${t.entry_date}-${i}`}>
                        <td className="ticker-tag">{t.ticker}</td>
                        <td>{t.entry_date}</td>
                        <td>{t.exit_date || '-'}</td>
                        <td className="right">${(t.entry_price || 0).toFixed(2)}</td>
                        <td className="right">{t.exit_price != null ? `$${t.exit_price.toFixed(2)}` : '-'}</td>
                        <td className={`right ${t.pnl >= 0 ? 'pnl-positive' : 'pnl-negative'}`}>
                          ${t.pnl.toFixed(2)}
                        </td>
                        <td className="right">{t.holding_days}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {!loading && !results && !error && (
          <div className="empty-state">
            <BarChart3 size={40} strokeWidth={1} />
            <p>Configure your backtest parameters and click Run to see results.</p>
          </div>
        )}
      </div>
    </>
  )
}
