import { useState, useEffect, useRef } from 'react'
import { RefreshCw, TrendingUp, TrendingDown, Minus, Info, ChevronDown, ChevronUp, Users, DollarSign, AlertCircle } from 'lucide-react'
import { API_BASE } from '../config'

const ACTION_COLORS = {
  buy: { color: 'var(--green)', bg: 'var(--green-bg)', icon: TrendingUp },
  sell: { color: 'var(--red)', bg: 'var(--red-bg)', icon: TrendingDown },
  hold: { color: 'var(--yellow)', bg: 'var(--yellow-bg)', icon: Minus },
}

function CryptoCard({ c }) {
  const [expanded, setExpanded] = useState(false)

  const style = ACTION_COLORS[c.action] || ACTION_COLORS.hold
  const ActionIcon = style.icon

  const rsiLabel = c.rsi < 30 ? 'Oversold' : c.rsi > 70 ? 'Overbought' : 'Normal'
  const rsiColor = c.rsi < 30 ? 'var(--green)' : c.rsi > 70 ? 'var(--red)' : 'var(--text-secondary)'

  return (
    <div className="crypto-card" data-action={c.action}>
      <div
        className="crypto-card-main"
        onClick={() => setExpanded(!expanded)}
        role="button"
        tabIndex={0}
        onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setExpanded(!expanded))}
        aria-expanded={expanded}
      >
        <div className="crypto-left">
          <div className="crypto-name-row">
            <span className="crypto-name">{c.name}</span>
            <span className="crypto-action-badge" style={{ background: style.bg, color: style.color }}>
              <ActionIcon size={12} />
              {c.strength}
            </span>
          </div>
          <div className="crypto-price-row">
            <span className="crypto-price">${c.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: c.price < 1 ? 4 : 2 })}</span>
            <span className={`crypto-change ${c.change_24h >= 0 ? 'positive' : 'negative'}`}>
              {c.change_24h >= 0 ? '+' : ''}{c.change_24h}% today
            </span>
          </div>
          {c.note && <div className="crypto-note">{c.note}</div>}
        </div>

        <div className="crypto-metrics">
          <div className="crypto-metric">
            <div className="crypto-metric-value" style={{ color: 'var(--accent-hover)' }}>{c.dau || 'N/A'}</div>
            <div className="crypto-metric-label">Daily Users</div>
          </div>
          <div className="crypto-metric">
            <div className={`crypto-metric-value ${c.change_7d >= 0 ? 'positive' : 'negative'}`}>
              {c.change_7d >= 0 ? '+' : ''}{c.change_7d}%
            </div>
            <div className="crypto-metric-label">7 days</div>
          </div>
          <div className="crypto-metric">
            <div className={`crypto-metric-value ${c.change_30d >= 0 ? 'positive' : 'negative'}`}>
              {c.change_30d >= 0 ? '+' : ''}{c.change_30d}%
            </div>
            <div className="crypto-metric-label">30 days</div>
          </div>
          <div className="crypto-metric">
            <div className="crypto-metric-value" style={{ color: rsiColor }}>{rsiLabel}</div>
            <div className="crypto-metric-label">RSI {c.rsi}</div>
          </div>
          <div className="crypto-metric">
            <div className="crypto-metric-value">{c.trend === 'up' ? '↑ Up' : '↓ Down'}</div>
            <div className="crypto-metric-label">Trend</div>
          </div>
          <div className="crypto-metric">
            <div className="crypto-metric-value" style={{ color: style.color }}>
              {c.score}/100
            </div>
            <div className="crypto-metric-label">Signal</div>
          </div>
        </div>

        <div className="opp-expand">
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>

      {expanded && (
        <div className="crypto-details">
          <div className="crypto-fundamentals">
            <div className="crypto-fund-item">
              <Users size={14} />
              <span className="crypto-fund-label">Daily Active Users:</span>
              <span className="crypto-fund-value">{c.dau || 'N/A'}</span>
            </div>
            <div className="crypto-fund-item">
              <DollarSign size={14} />
              <span className="crypto-fund-label">Revenue:</span>
              <span className="crypto-fund-value">{c.revenue || 'N/A'}</span>
            </div>
          </div>

          <div className="crypto-detail-section">
            <div className="opp-detail-label">What should you do?</div>
            <div className="opp-detail-text" style={{ fontSize: '14px', fontWeight: 600, color: style.color, marginBottom: '8px' }}>
              {c.action === 'buy'
                ? `Consider buying ${c.name} — technical signals suggest the price may go up`
                : c.action === 'sell'
                ? `Consider taking profits on ${c.name} — signals suggest the price may drop`
                : `Hold ${c.name} for now — no clear direction yet`
              }
            </div>
          </div>

          <div className="crypto-detail-section">
            <div className="opp-detail-label">Why?</div>
            <ul className="crypto-reasons">
              {c.reasons.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ul>
          </div>

          <div className="crypto-detail-grid">
            <div className="crypto-detail-item">
              <span className="crypto-detail-key">Volatility</span>
              <span className="crypto-detail-val">
                {c.atr_pct < 3 ? 'Low' : c.atr_pct < 6 ? 'Medium' : 'High'} ({c.atr_pct}% daily swing)
              </span>
            </div>
            <div className="crypto-detail-item">
              <span className="crypto-detail-key">Volume activity</span>
              <span className="crypto-detail-val">
                {c.volume_surge > 2 ? `${c.volume_surge}x above normal — unusual activity` : c.volume_surge > 1.3 ? `${c.volume_surge}x above normal` : 'Normal volume'}
              </span>
            </div>
            <div className="crypto-detail-item">
              <span className="crypto-detail-key">Position in range</span>
              <span className="crypto-detail-val">
                {c.bb_position < 20 ? 'Near the bottom — may bounce up' : c.bb_position > 80 ? 'Near the top — may pull back' : 'Middle of trading range'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function CategorySection({ category }) {
  const buyCount = category.coins.filter(c => c.action === 'buy').length
  const sellCount = category.coins.filter(c => c.action === 'sell').length

  return (
    <div className="crypto-category">
      <div className="crypto-cat-header">
        <div>
          <h3 className="crypto-cat-title">{category.name}</h3>
          <p className="crypto-cat-desc">{category.description}</p>
        </div>
        <div className="crypto-cat-summary">
          {buyCount > 0 && <span className="crypto-cat-badge buy">{buyCount} Buy</span>}
          {sellCount > 0 && <span className="crypto-cat-badge sell">{sellCount} Sell</span>}
        </div>
      </div>
      <div className="opp-list">
        {category.coins.map(c => (
          <CryptoCard key={c.ticker} c={c} />
        ))}
      </div>
    </div>
  )
}

export default function Crypto() {
  const [categories, setCategories] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [filter, setFilter] = useState('all')
  const didAutoScan = useRef(false)

  async function loadCrypto() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`${API_BASE}/crypto/scan`)
      if (!res.ok) throw new Error(`Scan failed (${res.status})`)
      const data = await res.json()
      setCategories(data)
    } catch (err) {
      console.error('Crypto scan failed:', err)
      setError('Could not scan crypto markets. Please try again.')
    }
    setLoading(false)
  }

  useEffect(() => {
    if (!didAutoScan.current) {
      didAutoScan.current = true
      loadCrypto()
    }
  }, [])

  const allCoins = categories.flatMap(cat => cat.coins || [])
  const buyCount = allCoins.filter(c => c.action === 'buy').length
  const sellCount = allCoins.filter(c => c.action === 'sell').length
  const holdCount = allCoins.filter(c => c.action === 'hold').length

  const filteredCategories = filter === 'all' ? categories : categories.map(cat => ({
    ...cat,
    coins: cat.coins.filter(c => c.action === filter),
  })).filter(cat => cat.coins.length > 0)

  return (
    <>
      <div className="page-header">
        <h2>Crypto Signals</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="crypto-filter">Show</label>
            <select id="crypto-filter" className="control-select" value={filter} onChange={e => setFilter(e.target.value)}>
              <option value="all">All ({allCoins.length})</option>
              <option value="buy">Buy signals ({buyCount})</option>
              <option value="sell">Sell signals ({sellCount})</option>
              <option value="hold">Hold ({holdCount})</option>
            </select>
          </div>
          <button className="btn btn-primary" onClick={loadCrypto} disabled={loading}>
            {loading ? <><RefreshCw size={14} className="spinner-inline" /> Scanning...</> : <><RefreshCw size={14} /> Refresh</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={loadCrypto}>Retry</button>
          </div>
        )}

        {!loading && allCoins.length > 0 && (
          <div className="explainer-banner">
            <Info size={16} />
            <span>
              Coins are ranked by <strong>daily active users</strong> and <strong>protocol revenue</strong> — real
              usage, not just hype. Blue chip coins at the top are safest for consistent returns.
              Growth coins have more upside but more risk. Click any coin for the full breakdown.
            </span>
          </div>
        )}

        {!loading && allCoins.length > 0 && (
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">Buy Signals</div>
              <div className="stat-value positive">{buyCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Sell Signals</div>
              <div className="stat-value" style={{ color: 'var(--red)' }}>{sellCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Hold</div>
              <div className="stat-value" style={{ color: 'var(--yellow)' }}>{holdCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Coins Scanned</div>
              <div className="stat-value">{allCoins.length}</div>
            </div>
          </div>
        )}

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <div>
              <div>Scanning crypto markets for buy & sell signals...</div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Analyzing prices, trends, and momentum across all categories
              </div>
            </div>
          </div>
        )}

        {!loading && filteredCategories.map(cat => (
          <CategorySection key={cat.name} category={cat} />
        ))}

        {!loading && allCoins.length === 0 && !error && (
          <div className="empty-state">
            <TrendingUp size={40} strokeWidth={1} />
            <p>Click Refresh to scan crypto markets for trading signals.</p>
          </div>
        )}
      </div>
    </>
  )
}
