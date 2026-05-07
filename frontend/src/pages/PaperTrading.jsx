import { useState } from 'react'
import { Briefcase, Search, AlertCircle } from 'lucide-react'
import { API_BASE } from '../config'

export default function PaperTrading() {
  const [market, setMarket] = useState('us')
  const [strategy, setStrategy] = useState('covered_call')
  const [ticker, setTicker] = useState('')
  const [opportunities, setOpportunities] = useState([])
  const [portfolio, setPortfolio] = useState({
    cash: 100000,
    positions: [],
    trades: [],
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  async function scanForTrades() {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ market, strategy, top: '10' })
      if (ticker.trim()) params.set('ticker', ticker.trim().toUpperCase())
      const res = await fetch(`${API_BASE}/screen?${params}`)
      if (!res.ok) throw new Error(`Scan failed (${res.status})`)
      const data = await res.json()
      setOpportunities(data)
    } catch (err) {
      console.error('Scan failed:', err)
      setError('Could not scan for trades. Please try again.')
    }
    setLoading(false)
  }

  function simulateBuy(opp) {
    const premium = opp.mid_price * 100
    const newPosition = {
      id: Date.now(),
      ticker: opp.ticker,
      strike: opp.strike,
      expiry: opp.expiry,
      entry_price: opp.mid_price,
      premium_collected: premium,
      delta: opp.delta,
      strategy: strategy.replace(/_/g, ' '),
      entry_date: new Date().toISOString().split('T')[0],
    }

    setPortfolio(prev => ({
      ...prev,
      cash: prev.cash + premium,
      positions: [...prev.positions, newPosition],
    }))
  }

  function closePosition(index) {
    const pos = portfolio.positions[index]
    const estimatedExit = pos.entry_price * 0.3
    const pnl = (pos.entry_price - estimatedExit) * 100

    setPortfolio(prev => ({
      ...prev,
      cash: prev.cash - estimatedExit * 100,
      positions: prev.positions.filter((_, i) => i !== index),
      trades: [...prev.trades, {
        ...pos,
        exit_price: estimatedExit,
        exit_date: new Date().toISOString().split('T')[0],
        pnl,
      }],
    }))
  }

  const totalPnl = portfolio.trades.reduce((s, t) => s + t.pnl, 0)

  return (
    <>
      <div className="page-header">
        <h2>Paper Trading</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="pt-market">Market</label>
            <select id="pt-market" className="control-select" value={market} onChange={e => setMarket(e.target.value)}>
              <option value="us">US</option>
              <option value="nse">NSE</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="pt-strategy">Strategy</label>
            <select id="pt-strategy" className="control-select" value={strategy} onChange={e => setStrategy(e.target.value)}>
              <option value="covered_call">Covered Call</option>
              <option value="naked_call">Naked Call</option>
              <option value="leaps_pmcc">LEAPS / PMCC</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="pt-ticker">Ticker</label>
            <input id="pt-ticker" className="control-input" placeholder="e.g. AAPL" value={ticker} onChange={e => setTicker(e.target.value)} />
          </div>
          <button className="btn btn-primary" onClick={scanForTrades} disabled={loading}>
            {loading ? 'Scanning...' : <><Search size={14} /> Find Trades</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={scanForTrades}>Retry</button>
          </div>
        )}

        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-label">Cash</div>
            <div className="stat-value">${portfolio.cash.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Open Positions</div>
            <div className="stat-value">{portfolio.positions.length}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Closed Trades</div>
            <div className="stat-value">{portfolio.trades.length}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Realized P&L</div>
            <div className={`stat-value ${totalPnl >= 0 ? 'positive' : 'negative'}`}>
              ${totalPnl.toFixed(2)}
            </div>
          </div>
        </div>

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <span>Scanning for paper trading opportunities...</span>
          </div>
        )}

        {!loading && opportunities.length > 0 && (
          <>
            <h3 className="section-title">Opportunities (click Sell to paper trade)</h3>
            <div className="table-container" style={{ marginBottom: '24px' }}>
              <table>
                <thead>
                  <tr>
                    <th>Ticker</th>
                    <th className="right">Strike</th>
                    <th>Expiry</th>
                    <th className="right">Premium</th>
                    <th className="right">Yield %</th>
                    <th className="right">Delta</th>
                    <th>Signal</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {opportunities.map((opp, i) => (
                    <tr key={`${opp.ticker}-${opp.strike}-${opp.expiry}`}>
                      <td className="ticker-tag">{opp.ticker}</td>
                      <td className="right">{opp.strike.toFixed(2)}</td>
                      <td>{opp.expiry}</td>
                      <td className="right">${opp.mid_price.toFixed(2)}</td>
                      <td className="right">{opp.premium_yield_pct}%</td>
                      <td className="right">{opp.delta.toFixed(3)}</td>
                      <td>
                        <span className={`signal signal-${opp.signal_strength}`}>{opp.signal_strength}</span>
                      </td>
                      <td>
                        <button
                          className="btn btn-primary"
                          style={{ padding: '4px 12px', fontSize: '12px' }}
                          onClick={() => simulateBuy(opp)}
                        >
                          Sell Call
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {portfolio.positions.length > 0 && (
          <>
            <h3 className="section-title">Open Positions</h3>
            <div className="table-container" style={{ marginBottom: '24px' }}>
              <table>
                <thead>
                  <tr>
                    <th>Ticker</th>
                    <th className="right">Strike</th>
                    <th>Expiry</th>
                    <th className="right">Entry</th>
                    <th className="right">Premium</th>
                    <th>Strategy</th>
                    <th>Opened</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolio.positions.map((pos, i) => (
                    <tr key={pos.id}>
                      <td className="ticker-tag">{pos.ticker}</td>
                      <td className="right">{pos.strike.toFixed(2)}</td>
                      <td>{pos.expiry}</td>
                      <td className="right">${pos.entry_price.toFixed(2)}</td>
                      <td className="right pnl-positive">${pos.premium_collected.toFixed(2)}</td>
                      <td>{pos.strategy}</td>
                      <td>{pos.entry_date}</td>
                      <td>
                        <button
                          className="btn"
                          style={{ padding: '4px 12px', fontSize: '12px', background: 'var(--red-bg)', color: 'var(--red)', border: '1px solid var(--red)' }}
                          onClick={() => closePosition(i)}
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {portfolio.trades.length > 0 && (
          <>
            <h3 className="section-title">Trade History</h3>
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Ticker</th>
                    <th className="right">Strike</th>
                    <th>Entry</th>
                    <th>Exit</th>
                    <th className="right">Entry $</th>
                    <th className="right">Exit $</th>
                    <th className="right">P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolio.trades.map((t) => (
                    <tr key={t.id}>
                      <td className="ticker-tag">{t.ticker}</td>
                      <td className="right">{t.strike.toFixed(2)}</td>
                      <td>{t.entry_date}</td>
                      <td>{t.exit_date}</td>
                      <td className="right">${t.entry_price.toFixed(2)}</td>
                      <td className="right">${t.exit_price.toFixed(2)}</td>
                      <td className={`right ${t.pnl >= 0 ? 'pnl-positive' : 'pnl-negative'}`}>
                        ${t.pnl.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {!loading && opportunities.length === 0 && portfolio.positions.length === 0 && portfolio.trades.length === 0 && !error && (
          <div className="empty-state">
            <Briefcase size={40} strokeWidth={1} />
            <p>Click "Find Trades" to scan for paper trading opportunities.</p>
          </div>
        )}
      </div>
    </>
  )
}
