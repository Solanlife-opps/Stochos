import { useState, useEffect, useRef, useMemo, Fragment } from 'react'
import { Search, RefreshCw, Filter, ChevronDown, ChevronUp, AlertCircle, ArrowUpDown, X, TrendingUp, TrendingDown, Calendar, ShieldCheck, ShieldAlert, Info, Activity, BarChart3, Zap, Download } from 'lucide-react'
import { API_BASE } from '../config'
import { useMarket } from '../MarketContext'

function LoadingWithTimer({ ticker }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setElapsed(s => s + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const messages = [
    'Connecting to market data...',
    'Fetching live options prices...',
    'Analyzing opportunities...',
    'Almost there...',
  ]
  const msg = messages[Math.min(Math.floor(elapsed / 8), messages.length - 1)]
  return (
    <div className="loading">
      <div className="spinner" />
      <div>
        <div>Scanning {ticker || 'all stocks'} for the best call selling opportunities...</div>
        <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
          {msg} ({elapsed}s)
        </div>
      </div>
    </div>
  )
}

function getRiskLabel(delta) {
  const d = Math.abs(delta)
  if (d <= 0.20) return 'low'
  if (d <= 0.35) return 'med'
  return 'high'
}

function getSignalLabel(s) {
  if (s === 'strong') return 'Strong'
  if (s === 'moderate') return 'Good'
  return 'Weak'
}

function SafetyBadge({ label, status, detail }) {
  const cls = status === 'pass' ? 'safety-pass' : status === 'warn' ? 'safety-warn' : 'safety-fail'
  const Icon = status === 'pass' ? ShieldCheck : ShieldAlert
  return (
    <div className={`scr-safety-badge ${cls}`} title={detail}>
      <Icon size={13} />
      <span>{label}</span>
    </div>
  )
}

function CriteriaBreakdown({ criteria }) {
  if (!criteria || criteria.length === 0) return null
  return (
    <div className="scr-criteria-grid">
      {criteria.map(c => (
        <div key={c.name} className="scr-criteria-item">
          <div className="scr-criteria-header">
            <span className="scr-criteria-name">{c.name}</span>
            <span className={`scr-criteria-score ${c.score >= 70 ? 'good' : c.score >= 40 ? 'ok' : 'bad'}`}>
              {c.score.toFixed(0)}
            </span>
          </div>
          <div className="scr-criteria-bar">
            <div className="scr-criteria-fill" style={{ width: `${Math.min(100, c.score)}%` }} />
          </div>
          <div className="scr-criteria-reason">{c.reason}</div>
        </div>
      ))}
    </div>
  )
}

function DetailContent({ r }) {
  const { currencySymbol: sym } = useMarket()
  const currentPrice = (r.strike / (1 + r.otm_pct / 100)).toFixed(2)
  const incomePerContract = (r.mid_price * 100).toFixed(0)
  const costCovered = (parseFloat(currentPrice) * 100).toFixed(0)

  // Derive safety statuses from criteria_details
  const earningsCrit = r.criteria_details?.find(c => c.name === 'Earnings Safety')
  const dividendCrit = r.criteria_details?.find(c => c.name === 'Dividend Safety')
  const trendCrit = r.criteria_details?.find(c => c.name === 'Trend')

  return (
    <div className="scr-detail-grid">
      <div className="scr-detail-block">
        <div className="scr-detail-title">What to do</div>
        <div className="scr-detail-text">
          {r.strategy === 'Covered Call'
            ? `Buy 100 shares of ${r.ticker} at ~${sym}${currentPrice}, then sell 1 covered call at the ${sym}${r.strike.toFixed(0)} strike. You collect ${sym}${incomePerContract} upfront.`
            : r.strategy === 'Naked Call'
            ? `Sell 1 naked call on ${r.ticker} at the ${sym}${r.strike.toFixed(0)} strike. You collect ${sym}${incomePerContract} upfront. No stock purchase needed but higher risk.`
            : `Buy a long-term ${r.ticker} call (LEAP) and sell a shorter-term call at ${sym}${r.strike.toFixed(0)} against it. You collect ${sym}${incomePerContract} per contract.`
          }
        </div>
      </div>

      <div className="scr-detail-block">
        <div className="scr-detail-title">Safety Checks</div>
        <div className="scr-safety-row">
          <SafetyBadge
            label={`${(100 - Math.abs(r.delta) * 100).toFixed(0)}% expire worthless`}
            status="pass"
            detail={`Strike is ${r.otm_pct}% above current price`}
          />
          {earningsCrit && (
            <SafetyBadge
              label={earningsCrit.score >= 70 ? 'Earnings clear' : 'Earnings risk'}
              status={earningsCrit.score >= 70 ? 'pass' : earningsCrit.score >= 40 ? 'warn' : 'fail'}
              detail={earningsCrit.reason}
            />
          )}
          {dividendCrit && (
            <SafetyBadge
              label={dividendCrit.score >= 70 ? 'No ex-div risk' : 'Ex-div risk'}
              status={dividendCrit.score >= 70 ? 'pass' : 'warn'}
              detail={dividendCrit.reason}
            />
          )}
          {trendCrit && (
            <SafetyBadge
              label={trendCrit.score >= 60 ? 'Uptrend' : 'Weak trend'}
              status={trendCrit.score >= 60 ? 'pass' : 'warn'}
              detail={trendCrit.reason}
            />
          )}
        </div>
        {r.next_earnings && (
          <div className="scr-detail-meta">
            <Calendar size={12} /> Next earnings: {new Date(r.next_earnings).toLocaleDateString()}
          </div>
        )}
        {r.sector && (
          <div className="scr-detail-meta">
            <Info size={12} /> {r.sector}{r.fifty_two_week_pct != null ? ` · 52wk range: ${r.fifty_two_week_pct}%` : ''}
          </div>
        )}
      </div>

      <div className="scr-detail-block">
        <div className="scr-detail-title">Cost to enter</div>
        <div className="scr-detail-text">
          {r.strategy === 'Covered Call'
            ? `${sym}${parseInt(costCovered).toLocaleString()} to buy 100 shares + margin for the option.`
            : r.strategy === 'Naked Call'
            ? `No stock purchase. Margin requirement ~${sym}${(parseFloat(currentPrice) * 20).toFixed(0)} (approx 20% of stock value).`
            : `Cost of LEAP option (varies). Much cheaper than buying 100 shares.`
          }
        </div>
      </div>

      {r.criteria_details && r.criteria_details.length > 0 && (
        <div className="scr-detail-block scr-detail-full-width">
          <div className="scr-detail-title">Score Breakdown</div>
          <CriteriaBreakdown criteria={r.criteria_details} />
        </div>
      )}
    </div>
  )
}

function DetailRow({ r }) {
  return (
    <tr className="scr-detail-row">
      <td colSpan={12}>
        <div className="scr-detail-content">
          <DetailContent r={r} />
        </div>
      </td>
    </tr>
  )
}

function RangeFilter({ label, value, onChange, step }) {
  return (
    <div className="scr-range-filter">
      <label>{label}</label>
      <div className="scr-range-inputs">
        <input
          type="number"
          placeholder="Min"
          value={value.min}
          onChange={e => onChange({ ...value, min: e.target.value })}
          step={step}
          onClick={e => e.stopPropagation()}
        />
        <span className="scr-range-sep">–</span>
        <input
          type="number"
          placeholder="Max"
          value={value.max}
          onChange={e => onChange({ ...value, max: e.target.value })}
          step={step}
          onClick={e => e.stopPropagation()}
        />
      </div>
    </div>
  )
}

function MobileCard({ r, isExpanded, onToggle, sym = '$' }) {
  return (
    <div className={`scr-card ${isExpanded ? 'expanded' : ''}`} onClick={onToggle}>
      <div className="scr-card-top">
        <div className="scr-card-top-left">
          <span className="scr-ticker">{r.ticker}</span>
          <span className="scr-strategy">{r.strategy}</span>
        </div>
        <span className={`scr-signal scr-signal-${r.signal_strength}`}>{getSignalLabel(r.signal_strength)}</span>
      </div>
      <div className="scr-card-price-row">
        <span className="mono">{sym}{r.currentPrice.toFixed(2)}</span>
        <span className="scr-card-arrow">→</span>
        <span className="mono">{sym}{r.strike.toFixed(0)} strike</span>
        <span className="scr-card-buffer">{r.otm_pct}% OTM</span>
      </div>
      <div className="scr-card-stats">
        <div className="scr-card-stat">
          <span className="scr-card-stat-val positive">{sym}{r.profit.toFixed(0)}</span>
          <span className="scr-card-stat-lbl">Profit</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val positive">{r.annualized_yield_pct}%</span>
          <span className="scr-card-stat-lbl">Yield</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{r.composite_score.toFixed(0)}</span>
          <span className="scr-card-stat-lbl">Score</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{r.dte}d</span>
          <span className="scr-card-stat-lbl">DTE</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{sym}{r.costCovered >= 1000 ? (r.costCovered / 1000).toFixed(1) + 'K' : r.costCovered.toFixed(0)}</span>
          <span className="scr-card-stat-lbl">Cost</span>
        </div>
      </div>
      {isExpanded && (
        <div className="scr-card-detail" onClick={e => e.stopPropagation()}>
          <DetailContent r={r} />
        </div>
      )}
      <div className="scr-card-expand">
        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════
// NSE F&O Stock Screener (India market)
// ═══════════════════════════════════════

function FnoSignalPill({ signal }) {
  const cls = signal === 'strong' ? 'scr-signal-strong' : signal === 'moderate' ? 'scr-signal-moderate' : 'scr-signal-weak'
  const label = signal === 'strong' ? 'Strong' : signal === 'moderate' ? 'Good' : 'Weak'
  return <span className={`scr-signal ${cls}`}>{label}</span>
}

function FnoDetailRow({ stock }) {
  return (
    <tr className="scr-detail-row">
      <td colSpan={11}>
        <div className="scr-detail-content">
          <div className="scr-detail-grid">
            {/* What this means */}
            <div className="scr-detail-block">
              <div className="scr-detail-title">Why this stock ranks well</div>
              <div className="scr-detail-text">
                {stock.name} scores <strong>{stock.score}/100</strong> for covered call writing suitability.
                {stock.above_50ma && stock.above_200ma
                  ? ' Trading above both 50 & 200-day moving averages — strong uptrend support.'
                  : stock.above_50ma
                  ? ' Trading above 50-day MA, indicating near-term strength.'
                  : ' Below key moving averages — trend caution.'}
                {stock.hv_rank >= 60 && ` Volatility rank at ${stock.hv_rank.toFixed(0)}% means premiums are elevated vs its own history.`}
              </div>
            </div>

            {/* Key signals */}
            {stock.signals && stock.signals.length > 0 && (
              <div className="scr-detail-block">
                <div className="scr-detail-title">Key Signals</div>
                <div className="scr-safety-row" style={{ flexWrap: 'wrap', gap: '6px' }}>
                  {stock.signals.map((s, i) => (
                    <div key={i} className="scr-safety-badge safety-pass">
                      <Zap size={12} />
                      <span>{s}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Quick stats */}
            <div className="scr-detail-block">
              <div className="scr-detail-title">Stock Metrics</div>
              <div className="fno-metrics-grid">
                <div className="fno-metric">
                  <span className="fno-metric-label">Forward P/E</span>
                  <span className="fno-metric-val">{stock.forward_pe > 0 ? stock.forward_pe.toFixed(1) + 'x' : '—'}</span>
                </div>
                <div className="fno-metric">
                  <span className="fno-metric-label">Profit Margin</span>
                  <span className="fno-metric-val">{stock.profit_margin > 0 ? stock.profit_margin.toFixed(1) + '%' : '—'}</span>
                </div>
                <div className="fno-metric">
                  <span className="fno-metric-label">Dividend Yield</span>
                  <span className="fno-metric-val">{stock.dividend_yield > 0 ? stock.dividend_yield.toFixed(2) + '%' : '—'}</span>
                </div>
                <div className="fno-metric">
                  <span className="fno-metric-label">RSI</span>
                  <span className={`fno-metric-val ${stock.rsi > 70 ? 'negative' : stock.rsi < 30 ? 'positive' : ''}`}>
                    {stock.rsi > 0 ? stock.rsi.toFixed(0) : '—'}
                  </span>
                </div>
                <div className="fno-metric">
                  <span className="fno-metric-label">Dist 50MA</span>
                  <span className={`fno-metric-val ${stock.dist_50ma >= 0 ? 'positive' : 'negative'}`}>{stock.dist_50ma.toFixed(1)}%</span>
                </div>
                <div className="fno-metric">
                  <span className="fno-metric-label">Dist 200MA</span>
                  <span className={`fno-metric-val ${stock.dist_200ma >= 0 ? 'positive' : 'negative'}`}>{stock.dist_200ma.toFixed(1)}%</span>
                </div>
              </div>
            </div>

            {/* Score breakdown */}
            {stock.criteria && stock.criteria.length > 0 && (
              <div className="scr-detail-block scr-detail-full-width">
                <div className="scr-detail-title">Score Breakdown</div>
                <CriteriaBreakdown criteria={stock.criteria} />
              </div>
            )}
          </div>
        </div>
      </td>
    </tr>
  )
}

function FnoMobileCard({ stock, isExpanded, onToggle }) {
  return (
    <div className={`scr-card ${isExpanded ? 'expanded' : ''}`} onClick={onToggle}>
      <div className="scr-card-top">
        <div className="scr-card-top-left">
          <span className="scr-ticker">{stock.ticker}</span>
          <span className="scr-strategy">{stock.sector}</span>
        </div>
        <FnoSignalPill signal={stock.signal} />
      </div>
      <div className="scr-card-price-row">
        <span className="mono">₹{stock.price.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</span>
        <span className="scr-card-buffer">{stock.market_cap_label}</span>
      </div>
      <div className="scr-card-stats">
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{stock.score.toFixed(0)}</span>
          <span className="scr-card-stat-lbl">Score</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{stock.hv_rank.toFixed(0)}%</span>
          <span className="scr-card-stat-lbl">HV Rank</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{stock.trend_score}/4</span>
          <span className="scr-card-stat-lbl">Trend</span>
        </div>
        <div className="scr-card-stat">
          <span className="scr-card-stat-val">{stock.beta.toFixed(1)}</span>
          <span className="scr-card-stat-lbl">Beta</span>
        </div>
        <div className="scr-card-stat">
          <span className={`scr-card-stat-val ${stock.chg_1d >= 0 ? 'positive' : 'negative'}`}>
            {stock.chg_1d >= 0 ? '+' : ''}{stock.chg_1d.toFixed(1)}%
          </span>
          <span className="scr-card-stat-lbl">1D</span>
        </div>
      </div>
      {isExpanded && (
        <div className="scr-card-detail" onClick={e => e.stopPropagation()}>
          {/* Key signals */}
          {stock.signals && stock.signals.length > 0 && (
            <div style={{ marginBottom: 8 }}>
              {stock.signals.map((s, i) => (
                <div key={i} className="scr-safety-badge safety-pass" style={{ marginBottom: 3, display: 'inline-flex', marginRight: 4 }}>
                  <Zap size={11} /><span style={{ fontSize: 11 }}>{s}</span>
                </div>
              ))}
            </div>
          )}
          {stock.criteria && stock.criteria.length > 0 && (
            <CriteriaBreakdown criteria={stock.criteria} />
          )}
        </div>
      )}
      <div className="scr-card-expand">
        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </div>
    </div>
  )
}

function NseFnoScreener() {
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [universe, setUniverse] = useState('core')
  const [expandedRow, setExpandedRow] = useState(null)
  const [sortCol, setSortCol] = useState('score')
  const [sortDir, setSortDir] = useState('desc')
  const [filterSignal, setFilterSignal] = useState('all')
  const [scanTime, setScanTime] = useState(null)
  const [lastScanAt, setLastScanAt] = useState(null)
  const didAutoScan = useRef(false)

  function exportCsv() {
    if (results.length === 0) return
    const headers = ['Ticker', 'Price', 'Score', 'Signal', 'HV Rank', 'Trend', 'Beta', '52W Range', 'ATR%', '1D Chg', 'Sector']
    const rows = results.map(s => [
      s.ticker, s.price.toFixed(1), s.score.toFixed(0), s.signal,
      s.hv_rank.toFixed(0), s.trend_score, s.beta.toFixed(2),
      s.range_52w.toFixed(0), s.atr_pct.toFixed(1), s.chg_1d.toFixed(2), s.sector || ''
    ])
    const csv = [headers, ...rows].map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fno_screener_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function runScan() {
    setLoading(true)
    setError(null)
    setExpandedRow(null)
    const start = Date.now()
    try {
      const res = await fetch(`${API_BASE}/scan/fno-stocks?top=40&universe=${universe}`)
      if (!res.ok) throw new Error(`Scan failed (${res.status})`)
      const data = await res.json()
      setResults(data)
      setScanTime(((Date.now() - start) / 1000).toFixed(1))
      setLastScanAt(new Date())
    } catch (err) {
      console.error('F&O scan failed:', err)
      setError('Could not scan NSE stocks. The service may be warming up — try again in a minute.')
      setResults([])
    }
    setLoading(false)
  }

  useEffect(() => {
    if (!didAutoScan.current) {
      didAutoScan.current = true
      runScan()
    }
  }, [])

  function toggleSort(col) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir('desc') }
  }

  const processed = useMemo(() => {
    let data = [...results]
    if (filterSignal !== 'all') data = data.filter(r => r.signal === filterSignal)

    const mult = sortDir === 'asc' ? 1 : -1
    data.sort((a, b) => {
      switch (sortCol) {
        case 'ticker': return mult * a.ticker.localeCompare(b.ticker)
        case 'price': return mult * (a.price - b.price)
        case 'score': return mult * (a.score - b.score)
        case 'signal': return mult * ((a.signal === 'strong' ? 3 : a.signal === 'moderate' ? 2 : 1) - (b.signal === 'strong' ? 3 : b.signal === 'moderate' ? 2 : 1))
        case 'hv_rank': return mult * (a.hv_rank - b.hv_rank)
        case 'trend': return mult * (a.trend_score - b.trend_score)
        case 'beta': return mult * (a.beta - b.beta)
        case 'range': return mult * (a.range_52w - b.range_52w)
        case 'atr': return mult * (a.atr_pct - b.atr_pct)
        case 'chg_1d': return mult * (a.chg_1d - b.chg_1d)
        default: return 0
      }
    })
    return data
  }, [results, sortCol, sortDir, filterSignal])

  const strongCount = processed.filter(r => r.signal === 'strong').length

  function SortHeader({ col, children, className }) {
    const active = sortCol === col
    return (
      <th className={`scr-sortable ${active ? 'active' : ''} ${className || ''}`} onClick={() => toggleSort(col)}>
        <span>{children}</span>
        {active && <ArrowUpDown size={11} className={sortDir === 'asc' ? 'sort-asc' : 'sort-desc'} />}
      </th>
    )
  }

  return (
    <>
      <div className="page-header">
        <h2>F&O Screener</h2>
        <div className="controls">
          <div className="control-group">
            <label>Universe</label>
            <select className="control-select" value={universe} onChange={e => { setUniverse(e.target.value) }}>
              <option value="core">Core (~30)</option>
              <option value="full">Full (~55)</option>
            </select>
          </div>
          <button className="btn btn-primary" onClick={runScan} disabled={loading}>
            {loading ? <><RefreshCw size={14} className="spinner-inline" /> Scanning...</> : <><Search size={14} /> Scan</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {/* Info banner */}
        <div className="fno-info-banner">
          <Activity size={14} />
          <span>
            NSE F&O stocks ranked for <strong>covered call writing</strong> — higher score = better premium potential.
            Est. Premium shows estimated monthly income as % of stock price.
          </span>
        </div>

        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={runScan}>Retry</button>
          </div>
        )}

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <div>
              <div>Scanning NSE F&O stocks...</div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Analyzing {universe === 'full' ? '~55' : '~30'} stocks across sectors
              </div>
            </div>
          </div>
        )}

        {!loading && results.length === 0 && !error && (
          <div className="empty-state">
            <Search size={40} strokeWidth={1} />
            <p>No results yet. Click Scan to analyze NSE F&O stocks.</p>
          </div>
        )}

        {!loading && results.length > 0 && (
          <>
            <div className="scr-toolbar">
              <div className="scr-toolbar-left">
                <span className="scr-result-count">{processed.length} stocks</span>
                {strongCount > 0 && <span className="scr-strong-count">{strongCount} strong</span>}
                {scanTime && <span className="scr-scan-time">{scanTime}s</span>}
                {lastScanAt && <span className="scr-scan-time">Updated {lastScanAt.toLocaleTimeString()}</span>}
              </div>
              <div className="scr-toolbar-right">
                <div className="scr-filter-pills" style={{ gap: '4px' }}>
                  {[['all', 'All'], ['strong', 'Strong'], ['moderate', 'Good'], ['weak', 'Weak']].map(([v, l]) => (
                    <button key={v} className={`scr-pill ${filterSignal === v ? 'active' : ''}`} onClick={() => setFilterSignal(v)}>{l}</button>
                  ))}
                </div>
                <button className="btn btn-outline btn-sm" onClick={exportCsv}>
                  <Download size={13} /> CSV
                </button>
              </div>
            </div>

            {/* Desktop Table */}
            <div className="scr-table-wrap">
              <table className="scr-table">
                <thead>
                  <tr>
                    <SortHeader col="ticker">Ticker</SortHeader>
                    <SortHeader col="price" className="right">Price</SortHeader>
                    <SortHeader col="score" className="right">Score</SortHeader>
                    <SortHeader col="signal">Signal</SortHeader>
                    <SortHeader col="hv_rank" className="right">HV Rank</SortHeader>
                    <SortHeader col="trend" className="right">Trend</SortHeader>
                    <th className="right">Est. Premium</th>
                    <th className="right">P/E</th>
                    <SortHeader col="atr" className="right">ATR%</SortHeader>
                    <SortHeader col="chg_1d" className="right">1D Chg</SortHeader>
                    <th style={{ width: 28 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {processed.map((stock) => {
                    const key = stock.ticker
                    const isExpanded = expandedRow === key
                    // Estimate monthly premium from ATR (conservative: ~60% of ATR)
                    const estPremPct = (stock.atr_pct * 0.6).toFixed(1)
                    const estPremRs = (stock.price * stock.atr_pct * 0.006).toFixed(0)
                    return (
                      <Fragment key={key}>
                        <tr
                          className={`scr-row ${isExpanded ? 'expanded' : ''}`}
                          onClick={() => setExpandedRow(isExpanded ? null : key)}
                        >
                          <td>
                            <span className="scr-ticker">{stock.ticker}</span>
                            {stock.above_50ma && <TrendingUp size={11} className="scr-trend-up" />}
                            {!stock.above_50ma && <TrendingDown size={11} className="scr-trend-down" />}
                          </td>
                          <td className="right mono">₹{stock.price.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</td>
                          <td className="right mono">
                            <span className={`fno-score ${stock.score >= 70 ? 'high' : stock.score >= 45 ? 'mid' : 'low'}`}>
                              {stock.score.toFixed(0)}
                            </span>
                          </td>
                          <td><FnoSignalPill signal={stock.signal} /></td>
                          <td className="right mono">{stock.hv_rank.toFixed(0)}%</td>
                          <td className="right mono">{stock.trend_score}/4</td>
                          <td className="right mono" title={`~₹${estPremRs}/share/month`}>
                            <span className="positive">~{estPremPct}%</span>
                          </td>
                          <td className="right mono">{stock.forward_pe ? stock.forward_pe.toFixed(1) + 'x' : '—'}</td>
                          <td className="right mono">{stock.atr_pct.toFixed(1)}%</td>
                          <td className={`right mono ${stock.chg_1d >= 0 ? 'positive' : 'negative'}`}>
                            {stock.chg_1d >= 0 ? '+' : ''}{stock.chg_1d.toFixed(1)}%
                          </td>
                          <td className="scr-expand-cell">
                            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </td>
                        </tr>
                        {isExpanded && <FnoDetailRow stock={stock} />}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="scr-cards">
              {processed.map((stock) => (
                <FnoMobileCard
                  key={stock.ticker}
                  stock={stock}
                  isExpanded={expandedRow === stock.ticker}
                  onToggle={() => setExpandedRow(expandedRow === stock.ticker ? null : stock.ticker)}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  )
}

// ═══════════════════════════════════════
// US Options Screener (original)
// ═══════════════════════════════════════

export default function Screener() {
  const { market, currencySymbol, isNse } = useMarket()

  // Route to NSE F&O screener when India is selected
  if (isNse) return <NseFnoScreener />

  const [strategy, setStrategy] = useState('covered_call')
  const [ticker, setTicker] = useState('')
  const [minDte, setMinDte] = useState('20')
  const [maxDte, setMaxDte] = useState('45')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [scanTime, setScanTime] = useState(null)
  const [lastScanAt, setLastScanAt] = useState(null)
  const [expandedRow, setExpandedRow] = useState(null)
  const [sortCol, setSortCol] = useState('score')
  const [sortDir, setSortDir] = useState('desc')
  const [showFilters, setShowFilters] = useState(false)
  const [filterSignal, setFilterSignal] = useState('all')
  const [filterRisk, setFilterRisk] = useState('all')
  const [filterPrice, setFilterPrice] = useState({ min: '', max: '' })
  const [filterYield, setFilterYield] = useState({ min: '', max: '' })
  const [filterBuffer, setFilterBuffer] = useState({ min: '', max: '' })
  const [filterCost, setFilterCost] = useState({ min: '', max: '' })
  const [filterScore, setFilterScore] = useState('')
  const didAutoScan = useRef(false)

  const activeFilterCount = [
    filterSignal !== 'all',
    filterRisk !== 'all',
    filterPrice.min || filterPrice.max,
    filterYield.min || filterYield.max,
    filterBuffer.min || filterBuffer.max,
    filterCost.min || filterCost.max,
    filterScore,
  ].filter(Boolean).length

  function resetFilters() {
    setFilterSignal('all')
    setFilterRisk('all')
    setFilterPrice({ min: '', max: '' })
    setFilterYield({ min: '', max: '' })
    setFilterBuffer({ min: '', max: '' })
    setFilterCost({ min: '', max: '' })
    setFilterScore('')
  }

  async function runScreen() {
    setLoading(true)
    setHasSearched(true)
    setError(null)
    setExpandedRow(null)
    const start = Date.now()
    try {
      let res
      if (strategy === 'all' && !ticker.trim()) {
        const params = new URLSearchParams({ market, top: '40' })
        if (minDte) params.set('min_dte', minDte)
        if (maxDte) params.set('max_dte', maxDte)
        res = await fetch(`${API_BASE}/scan/top?${params}`)
      } else {
        const params = new URLSearchParams({ market, top: '30' })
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
      setLastScanAt(new Date())
    } catch (err) {
      console.error('Screen failed:', err)
      setError('Could not scan. Market data service may be temporarily unavailable.')
      setResults([])
    }
    setLoading(false)
  }

  function exportCsv() {
    if (results.length === 0) return
    const headers = ['Ticker', 'Strategy', 'Price', 'Strike', 'DTE', 'Profit', 'Yield %', 'OTM %', 'Signal', 'Score']
    const rows = results.map(r => {
      const p = r.strike / (1 + r.otm_pct / 100)
      return [r.ticker, r.strategy, p.toFixed(2), r.strike.toFixed(0), r.dte,
        (r.mid_price * 100).toFixed(0), r.annualized_yield_pct, r.otm_pct, r.signal_strength, r.composite_score.toFixed(0)]
    })
    const csv = [headers, ...rows].map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `screener_${strategy}_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  useEffect(() => {
    if (!didAutoScan.current) {
      didAutoScan.current = true
      runScreen()
    }
  }, [])

  // Re-scan when market changes
  useEffect(() => {
    if (didAutoScan.current) runScreen()
  }, [market])

  function toggleSort(col) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir('desc') }
  }

  const processed = useMemo(() => {
    let data = results.map(r => {
      const currentPrice = r.strike / (1 + r.otm_pct / 100)
      const costCovered = currentPrice * 100
      const profit = r.mid_price * 100
      return { ...r, currentPrice, costCovered, profit, risk: getRiskLabel(r.delta) }
    })

    if (filterSignal !== 'all') data = data.filter(r => r.signal_strength === filterSignal)
    if (filterRisk !== 'all') data = data.filter(r => r.risk === filterRisk)
    if (filterPrice.min) data = data.filter(r => r.currentPrice >= parseFloat(filterPrice.min))
    if (filterPrice.max) data = data.filter(r => r.currentPrice <= parseFloat(filterPrice.max))
    if (filterYield.min) data = data.filter(r => r.annualized_yield_pct >= parseFloat(filterYield.min))
    if (filterYield.max) data = data.filter(r => r.annualized_yield_pct <= parseFloat(filterYield.max))
    if (filterBuffer.min) data = data.filter(r => r.otm_pct >= parseFloat(filterBuffer.min))
    if (filterBuffer.max) data = data.filter(r => r.otm_pct <= parseFloat(filterBuffer.max))
    if (filterCost.min) data = data.filter(r => r.costCovered >= parseFloat(filterCost.min))
    if (filterCost.max) data = data.filter(r => r.costCovered <= parseFloat(filterCost.max))
    if (filterScore) data = data.filter(r => r.composite_score >= parseFloat(filterScore))

    const mult = sortDir === 'asc' ? 1 : -1
    data.sort((a, b) => {
      switch (sortCol) {
        case 'ticker': return mult * a.ticker.localeCompare(b.ticker)
        case 'strategy': return mult * a.strategy.localeCompare(b.strategy)
        case 'price': return mult * (a.currentPrice - b.currentPrice)
        case 'strike': return mult * (a.strike - b.strike)
        case 'cost': return mult * (a.costCovered - b.costCovered)
        case 'profit': return mult * (a.profit - b.profit)
        case 'yield': return mult * (a.annualized_yield_pct - b.annualized_yield_pct)
        case 'buffer': return mult * (a.otm_pct - b.otm_pct)
        case 'dte': return mult * (a.dte - b.dte)
        case 'signal': return mult * ((a.signal_strength === 'strong' ? 3 : a.signal_strength === 'moderate' ? 2 : 1) - (b.signal_strength === 'strong' ? 3 : b.signal_strength === 'moderate' ? 2 : 1))
        case 'score': return mult * (a.composite_score - b.composite_score)
        default: return 0
      }
    })
    return data
  }, [results, sortCol, sortDir, filterSignal, filterRisk, filterPrice, filterYield, filterBuffer, filterCost, filterScore])

  const strongCount = processed.filter(r => r.signal_strength === 'strong').length

  function SortHeader({ col, children, className }) {
    const active = sortCol === col
    return (
      <th className={`scr-sortable ${active ? 'active' : ''} ${className || ''}`} onClick={() => toggleSort(col)}>
        <span>{children}</span>
        {active && <ArrowUpDown size={11} className={sortDir === 'asc' ? 'sort-asc' : 'sort-desc'} />}
      </th>
    )
  }

  return (
    <>
      <div className="page-header">
        <h2>Screener</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="scr-strategy">Strategy</label>
            <select id="scr-strategy" className="control-select" value={strategy} onChange={e => setStrategy(e.target.value)}>
              <option value="all">All</option>
              <option value="covered_call">Covered Call</option>
              <option value="naked_call">Naked Call</option>
              <option value="leaps_pmcc">LEAPS</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="scr-ticker">Ticker</label>
            <input
              id="scr-ticker"
              className="control-input"
              placeholder="All"
              value={ticker}
              onChange={e => setTicker(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && runScreen()}
              style={{ width: '70px' }}
            />
          </div>
          <div className="control-group control-group-dte">
            <label htmlFor="scr-min-dte">DTE</label>
            <input id="scr-min-dte" className="control-input" type="number" min="1" value={minDte} onChange={e => setMinDte(e.target.value)} style={{ width: '50px' }} />
            <span className="dte-sep">–</span>
            <input id="scr-max-dte" className="control-input" type="number" min="1" value={maxDte} onChange={e => setMaxDte(e.target.value)} style={{ width: '50px' }} />
          </div>
          <button className="btn btn-primary" onClick={runScreen} disabled={loading}>
            {loading ? <><RefreshCw size={14} className="spinner-inline" /> Scanning...</> : <><Search size={14} /> Scan</>}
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

        {loading && <LoadingWithTimer ticker={ticker} />}

        {!loading && hasSearched && results.length === 0 && !error && (
          <div className="empty-state">
            <Search size={40} strokeWidth={1} />
            {market === 'nse' ? (
              <>
                <p>No NSE options data available.</p>
                <p style={{ fontSize: 13, color: 'var(--text-muted)', maxWidth: 400 }}>
                  NSE options data requires access from an Indian network. If you're in India and still seeing this, try refreshing. The Opportunities and Charts pages work globally.
                </p>
              </>
            ) : (
              <p>No opportunities found. Try different filters or check back later.</p>
            )}
          </div>
        )}

        {!loading && results.length > 0 && (
          <>
            <div className="scr-toolbar">
              <div className="scr-toolbar-left">
                <span className="scr-result-count">{processed.length} results</span>
                {strongCount > 0 && <span className="scr-strong-count">{strongCount} strong</span>}
                {scanTime && <span className="scr-scan-time">{scanTime}s</span>}
                {lastScanAt && <span className="scr-scan-time">Updated {lastScanAt.toLocaleTimeString()}</span>}
              </div>
              <div className="scr-toolbar-right">
                <button className="btn btn-outline btn-sm" onClick={exportCsv}>
                  <Download size={13} /> CSV
                </button>
                <button className={`scr-filter-btn ${showFilters ? 'active' : ''}`} onClick={() => setShowFilters(!showFilters)}>
                  <Filter size={13} />
                  Filters
                  {activeFilterCount > 0 && <span className="scr-filter-count">{activeFilterCount}</span>}
                </button>
              </div>
            </div>

            {showFilters && (
              <div className="scr-filter-panel">
                <div className="scr-filter-row">
                  <div className="scr-filter-group">
                    <label>Signal</label>
                    <div className="scr-filter-pills">
                      {[['all', 'All'], ['strong', 'Strong'], ['moderate', 'Good'], ['weak', 'Weak']].map(([v, l]) => (
                        <button key={v} className={`scr-pill ${filterSignal === v ? 'active' : ''}`} onClick={() => setFilterSignal(v)}>{l}</button>
                      ))}
                    </div>
                  </div>
                  <div className="scr-filter-group">
                    <label>Risk</label>
                    <div className="scr-filter-pills">
                      {[['all', 'All'], ['low', 'Low'], ['med', 'Medium'], ['high', 'High']].map(([v, l]) => (
                        <button key={v} className={`scr-pill ${filterRisk === v ? 'active' : ''}`} onClick={() => setFilterRisk(v)}>{l}</button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="scr-filter-divider" />

                <div className="scr-filter-row scr-filter-ranges">
                  <RangeFilter label={`Stock Price (${currencySymbol})`} value={filterPrice} onChange={setFilterPrice} step="1" />
                  <RangeFilter label="Annual Yield (%)" value={filterYield} onChange={setFilterYield} step="1" />
                  <RangeFilter label="Safety Buffer (%)" value={filterBuffer} onChange={setFilterBuffer} step="0.5" />
                  <RangeFilter label={`Capital Needed (${currencySymbol})`} value={filterCost} onChange={setFilterCost} step="1000" />
                </div>

                <div className="scr-filter-row scr-filter-footer">
                  <div className="scr-range-filter">
                    <label>Min Score</label>
                    <div className="scr-range-inputs single">
                      <input
                        type="number"
                        placeholder="0"
                        value={filterScore}
                        onChange={e => setFilterScore(e.target.value)}
                        min="0"
                        max="100"
                        onClick={e => e.stopPropagation()}
                      />
                    </div>
                  </div>
                  <div className="scr-filter-spacer" />
                  {activeFilterCount > 0 && (
                    <button className="scr-reset-btn" onClick={resetFilters}>
                      <X size={12} /> Clear all
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Desktop Table */}
            <div className="scr-table-wrap">
              <table className="scr-table">
                <thead>
                  <tr>
                    <SortHeader col="ticker">Ticker</SortHeader>
                    <SortHeader col="strategy">Strategy</SortHeader>
                    <SortHeader col="price" className="right">Price</SortHeader>
                    <SortHeader col="strike" className="right">Strike</SortHeader>
                    <SortHeader col="dte" className="right">DTE</SortHeader>
                    <SortHeader col="cost" className="right">Cost</SortHeader>
                    <SortHeader col="profit" className="right">Profit</SortHeader>
                    <SortHeader col="yield" className="right">Yield</SortHeader>
                    <SortHeader col="buffer" className="right">Buffer</SortHeader>
                    <SortHeader col="signal">Signal</SortHeader>
                    <SortHeader col="score" className="right">Score</SortHeader>
                    <th style={{ width: 28 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {processed.map((r) => {
                    const key = `${r.ticker}-${r.strike}-${r.expiry}-${r.strategy}`
                    const isExpanded = expandedRow === key
                    return (
                      <Fragment key={key}>
                        <tr
                          className={`scr-row ${isExpanded ? 'expanded' : ''}`}
                          onClick={() => setExpandedRow(isExpanded ? null : key)}
                        >
                          <td>
                            <span className="scr-ticker">{r.ticker}</span>
                            {r.trend_above_50ma === true && <TrendingUp size={11} className="scr-trend-up" />}
                            {r.trend_above_50ma === false && <TrendingDown size={11} className="scr-trend-down" />}
                          </td>
                          <td><span className="scr-strategy">{r.strategy}</span></td>
                          <td className="right mono">{currencySymbol}{r.currentPrice.toFixed(2)}</td>
                          <td className="right mono">{currencySymbol}{r.strike.toFixed(0)}</td>
                          <td className="right mono">{r.dte}d</td>
                          <td className="right mono">{currencySymbol}{r.costCovered >= 1000 ? (r.costCovered / 1000).toFixed(1) + 'K' : r.costCovered.toFixed(0)}</td>
                          <td className="right mono positive">{currencySymbol}{r.profit.toFixed(0)}</td>
                          <td className="right mono positive">{r.annualized_yield_pct}%</td>
                          <td className="right mono">{r.otm_pct}%</td>
                          <td><span className={`scr-signal scr-signal-${r.signal_strength}`}>{getSignalLabel(r.signal_strength)}</span></td>
                          <td className="right mono">{r.composite_score.toFixed(0)}</td>
                          <td className="scr-expand-cell">
                            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </td>
                        </tr>
                        {isExpanded && <DetailRow r={r} />}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="scr-cards">
              {processed.map((r) => {
                const key = `${r.ticker}-${r.strike}-${r.expiry}-${r.strategy}`
                return (
                  <MobileCard
                    key={key}
                    r={r}
                    sym={currencySymbol}
                    isExpanded={expandedRow === key}
                    onToggle={() => setExpandedRow(expandedRow === key ? null : key)}
                  />
                )
              })}
            </div>
          </>
        )}
      </div>
    </>
  )
}
