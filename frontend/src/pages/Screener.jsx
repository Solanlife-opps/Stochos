import { useState, useEffect, useRef } from 'react'
import { Search, RefreshCw, Star, ChevronDown, ChevronUp, Info, AlertCircle } from 'lucide-react'
import { API_BASE } from '../config'

function getRiskLevel(delta) {
  const d = Math.abs(delta)
  if (d <= 0.20) return { label: 'Low Risk', color: 'var(--green)', bg: 'var(--green-bg)' }
  if (d <= 0.35) return { label: 'Medium Risk', color: 'var(--yellow)', bg: 'var(--yellow-bg)' }
  return { label: 'Higher Risk', color: 'var(--red)', bg: 'var(--red-bg)' }
}

function getRating(score) {
  if (score >= 80) return { stars: 5, label: 'Excellent' }
  if (score >= 70) return { stars: 4, label: 'Very Good' }
  if (score >= 60) return { stars: 3, label: 'Good' }
  if (score >= 50) return { stars: 2, label: 'Fair' }
  return { stars: 1, label: 'Weak' }
}

function getVerdictText(signal) {
  if (signal === 'strong') return 'Great opportunity — high income with good safety'
  if (signal === 'moderate') return 'Decent opportunity — consider if it fits your portfolio'
  return 'Risky — low income or tight safety margin'
}

function OpportunityCard({ r, rank }) {
  const [expanded, setExpanded] = useState(false)
  const risk = getRiskLevel(r.delta)
  const rating = getRating(r.composite_score)
  const incomePerContract = (r.mid_price * 100).toFixed(0)
  const currentPrice = (r.strike / (1 + r.otm_pct / 100)).toFixed(2)

  return (
    <div className="opp-card">
      <div
        className="opp-card-main"
        onClick={() => setExpanded(!expanded)}
        role="button"
        tabIndex={0}
        onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setExpanded(!expanded))}
        aria-expanded={expanded}
      >
        <div className="opp-rank">#{rank}</div>

        <div className="opp-info">
          <div className="opp-header">
            <span className="opp-ticker">{r.ticker}</span>
            <span className="strategy-tag">{r.strategy}</span>
            <span className="opp-verdict-badge" data-signal={r.signal_strength}>
              {r.signal_strength === 'strong' ? 'Great Pick' : r.signal_strength === 'moderate' ? 'Good Pick' : 'Okay'}
            </span>
          </div>
          <div className="opp-summary">
            Sell a call at ${r.strike.toFixed(0)} strike, expiring in <strong>{r.dte} days</strong>
          </div>
        </div>

        <div className="opp-metrics">
          <div className="opp-metric opp-metric-income">
            <div className="opp-metric-value">${incomePerContract}</div>
            <div className="opp-metric-label">Income / contract</div>
          </div>
          <div className="opp-metric">
            <div className="opp-metric-value">{r.annualized_yield_pct}%</div>
            <div className="opp-metric-label">Yearly return</div>
          </div>
          <div className="opp-metric">
            <div className="opp-metric-value" style={{ color: risk.color }}>{risk.label}</div>
            <div className="opp-metric-label">Risk level</div>
          </div>
          <div className="opp-metric">
            <div className="opp-metric-value">{r.otm_pct}%</div>
            <div className="opp-metric-label">Safety buffer</div>
          </div>
          <div className="opp-metric">
            <div className="opp-stars">
              {[...Array(5)].map((_, i) => (
                <Star key={i} size={14} fill={i < rating.stars ? '#f59e0b' : 'transparent'} color={i < rating.stars ? '#f59e0b' : '#444'} />
              ))}
            </div>
            <div className="opp-metric-label">Rating</div>
          </div>
        </div>

        <div className="opp-expand">
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>

      {expanded && (
        <div className="opp-details">
          <div className="opp-detail-grid">
            <div className="opp-detail-item">
              <div className="opp-detail-label">What this means</div>
              <div className="opp-detail-text">
                {r.strategy === 'Covered Call'
                  ? `You own ${r.ticker} shares and sell someone the right to buy them at $${r.strike.toFixed(0)}. You earn $${incomePerContract} per contract (100 shares) upfront as income.`
                  : r.strategy === 'Naked Call'
                  ? `You sell someone the right to buy ${r.ticker} at $${r.strike.toFixed(0)} without owning the stock. You earn $${incomePerContract} per contract upfront. Higher risk but no stock purchase needed.`
                  : `Buy a long-term call (LEAP) and sell a shorter-term call against it. You earn $${incomePerContract} per contract. A cheaper way to do covered calls.`
                }
              </div>
            </div>
            <div className="opp-detail-item">
              <div className="opp-detail-label">Safety buffer explained</div>
              <div className="opp-detail-text">
                Stock is at ~${currentPrice}. The strike is {r.otm_pct}% above the current price.
                The stock would need to rise above ${r.strike.toFixed(0)} before you risk losing money. The bigger this buffer, the safer the trade.
              </div>
            </div>
            <div className="opp-detail-item">
              <div className="opp-detail-label">Risk level explained</div>
              <div className="opp-detail-text">
                {Math.abs(r.delta) <= 0.15
                  ? `Low risk — there's roughly a ${(100 - Math.abs(r.delta) * 100).toFixed(0)}% chance this option expires worthless (you keep all the income).`
                  : Math.abs(r.delta) <= 0.30
                  ? `Medium risk — there's roughly a ${(100 - Math.abs(r.delta) * 100).toFixed(0)}% chance this option expires worthless (you keep all the income).`
                  : `Higher risk — there's roughly a ${(100 - Math.abs(r.delta) * 100).toFixed(0)}% chance this option expires worthless. The trade-off is higher income.`
                }
              </div>
            </div>
            <div className="opp-detail-item">
              <div className="opp-detail-label">Verdict</div>
              <div className="opp-detail-text">{getVerdictText(r.signal_strength)}</div>
            </div>
          </div>
          <div className="opp-fine-print">
            Expiry: {r.expiry} &middot; Premium: ${r.mid_price.toFixed(2)}/share &middot; Yield: {r.premium_yield_pct}% &middot; Score: {r.composite_score}/100
          </div>
        </div>
      )}
    </div>
  )
}

export default function Screener() {
  const [market, setMarket] = useState('us')
  const [strategy, setStrategy] = useState('all')
  const [ticker, setTicker] = useState('')
  const [minDte, setMinDte] = useState('20')
  const [maxDte, setMaxDte] = useState('45')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [scanTime, setScanTime] = useState(null)
  const didAutoScan = useRef(false)

  async function runScreen() {
    setLoading(true)
    setHasSearched(true)
    setError(null)
    const start = Date.now()
    try {
      let res
      if (strategy === 'all' && !ticker.trim()) {
        const params = new URLSearchParams({ market, top: '30' })
        if (minDte) params.set('min_dte', minDte)
        if (maxDte) params.set('max_dte', maxDte)
        res = await fetch(`${API_BASE}/scan/top?${params}`)
      } else {
        const params = new URLSearchParams({ market, top: '20' })
        if (strategy !== 'all') params.set('strategy', strategy)
        if (ticker.trim()) params.set('ticker', ticker.trim().toUpperCase())
        if (minDte) params.set('min_dte', minDte)
        if (maxDte) params.set('max_dte', maxDte)
        res = await fetch(`${API_BASE}/screen?${params}`)
      }
      if (!res.ok) throw new Error(`Scan failed (${res.status})`)
      const data = await res.json()
      setResults(data)
      setScanTime(((Date.now() - start) / 1000).toFixed(1))
    } catch (err) {
      console.error('Screen failed:', err)
      setError('Could not scan for opportunities. The market data service may be temporarily unavailable. Please try again.')
      setResults([])
    }
    setLoading(false)
  }

  useEffect(() => {
    if (!didAutoScan.current) {
      didAutoScan.current = true
      runScreen()
    }
  }, [])

  const strongCount = results.filter(r => r.signal_strength === 'strong').length
  const uniqueTickers = [...new Set(results.map(r => r.ticker))].length
  const bestReturn = results.length > 0 ? Math.max(...results.map(r => r.annualized_yield_pct)) : 0

  return (
    <>
      <div className="page-header">
        <h2>Find Opportunities</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="scr-market">Market</label>
            <select id="scr-market" className="control-select" value={market} onChange={e => setMarket(e.target.value)}>
              <option value="us">US</option>
              <option value="nse">NSE (India)</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="scr-strategy">Strategy</label>
            <select id="scr-strategy" className="control-select" value={strategy} onChange={e => setStrategy(e.target.value)}>
              <option value="all">All Strategies</option>
              <option value="covered_call">Covered Call</option>
              <option value="naked_call">Naked Call</option>
              <option value="leaps_pmcc">LEAPS / PMCC</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="scr-ticker">Stock</label>
            <input
              id="scr-ticker"
              className="control-input"
              placeholder="All stocks"
              value={ticker}
              onChange={e => setTicker(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && runScreen()}
            />
          </div>
          <div className="control-group">
            <label htmlFor="scr-min-dte">Days</label>
            <input id="scr-min-dte" className="control-input" type="number" min="1" value={minDte} onChange={e => setMinDte(e.target.value)} style={{ width: '55px' }} />
            <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>to</span>
            <input id="scr-max-dte" className="control-input" type="number" min="1" value={maxDte} onChange={e => setMaxDte(e.target.value)} style={{ width: '55px' }} />
          </div>
          <button className="btn btn-primary" onClick={runScreen} disabled={loading}>
            {loading ? <><RefreshCw size={14} className="spinner-inline" /> Scanning...</> : <><Search size={14} /> Find Trades</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={runScreen}>Retry</button>
          </div>
        )}

        {hasSearched && !loading && results.length > 0 && (
          <>
            <div className="explainer-banner">
              <Info size={16} />
              <span>
                These are <strong>call selling</strong> opportunities — you earn income by selling options.
                The bot scanned {uniqueTickers} stocks across {strategy === 'all' ? 'all strategies' : strategy.replace(/_/g, ' ')} and
                ranked them by income potential, safety, and market conditions.
                Click any card to see a plain English explanation.
              </span>
            </div>

            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-label">Opportunities Found</div>
                <div className="stat-value">{results.length}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Great Picks</div>
                <div className="stat-value positive">{strongCount}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Best Yearly Return</div>
                <div className="stat-value positive">{bestReturn}%</div>
              </div>
              {scanTime && (
                <div className="stat-card">
                  <div className="stat-label">Scan Time</div>
                  <div className="stat-value">{scanTime}s</div>
                </div>
              )}
            </div>
          </>
        )}

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <div>
              <div>Scanning {ticker || 'all stocks'} for the best call selling opportunities...</div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Checking live options prices — this may take a minute on the first run
              </div>
            </div>
          </div>
        )}

        {!loading && hasSearched && results.length === 0 && !error && (
          <div className="empty-state">
            <Search size={40} strokeWidth={1} />
            <p>No good opportunities found right now. Try a different market or check back later.</p>
          </div>
        )}

        {!loading && results.length > 0 && (
          <div className="opp-list">
            {results.map((r, i) => (
              <OpportunityCard key={`${r.ticker}-${r.strike}-${r.expiry}-${r.strategy}`} r={r} rank={i + 1} />
            ))}
          </div>
        )}
      </div>
    </>
  )
}
