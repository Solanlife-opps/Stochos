import { useState, useEffect, useRef } from 'react'
import { DollarSign, RefreshCw, AlertCircle, ChevronDown, ChevronUp, Info, Download } from 'lucide-react'
import { API_BASE } from '../config'
import { useMarket } from '../MarketContext'

function formatMoney(n, sym = '$') {
  if (n >= 1000) return sym + n.toLocaleString()
  return sym + n.toFixed(0)
}

function computeStockIncome(opp, capital, lotSize = 100) {
  const stockPrice = opp.strike / (1 + opp.otm_pct / 100)
  const costForLot = stockPrice * lotSize
  const contracts = Math.floor(capital / costForLot)
  if (contracts === 0) return null

  const incomePerContract = opp.mid_price * lotSize
  const incomePerTrade = contracts * incomePerContract
  const tradesPerMonth = Math.min(30 / Math.max(opp.dte, 7), 2)
  const monthlyGross = incomePerTrade * tradesPerMonth
  const monthlyNet = Math.round(monthlyGross * 0.85)

  return {
    stockPrice: Math.round(stockPrice),
    contracts,
    lotSize,
    capitalUsed: Math.round(contracts * costForLot),
    incomePerContract: Math.round(incomePerContract),
    incomePerTrade: Math.round(incomePerTrade),
    dte: opp.dte,
    tradesPerMonth: +tradesPerMonth.toFixed(1),
    monthlyGross: Math.round(monthlyGross),
    monthlyNet,
    annualReturn: +((monthlyNet * 12 / (contracts * costForLot)) * 100).toFixed(1),
    safetyBuffer: opp.otm_pct,
    strike: opp.strike,
    expiry: opp.expiry,
    signal: opp.signal_strength,
    ticker: opp.ticker,
    strategy: opp.strategy,
    delta: opp.delta,
  }
}

function StockBreakdown({ stock, expanded, onToggle, sym = '$' }) {
  return (
    <div className="ic-stock-card">
      <div className="ic-stock-main" onClick={onToggle} role="button" tabIndex={0}
        onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onToggle())}>
        <div className="ic-stock-left">
          <span className="opp-ticker">{stock.ticker}</span>
          <span className="ic-stock-price">~{sym}{stock.stockPrice}/share</span>
        </div>
        <div className="ic-stock-middle">
          <span className="ic-stock-contracts">{stock.contracts} contract{stock.contracts > 1 ? 's' : ''}</span>
          <span className="ic-stock-using">{sym}{stock.capitalUsed.toLocaleString()} used</span>
        </div>
        <div className="ic-stock-income">
          <span className="ic-stock-amount">{sym}{stock.incomePerTrade.toLocaleString()}</span>
          <span className="ic-stock-per">per trade</span>
        </div>
        <div className="ic-stock-monthly">
          <span className="ic-stock-amount positive">{sym}{stock.monthlyNet.toLocaleString()}</span>
          <span className="ic-stock-per">per month</span>
        </div>
        <div className="opp-expand">
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>
      {expanded && (
        <div className="ic-stock-detail">
          <div className="ic-stock-explanation">
            <p>
              <strong>Step 1:</strong> You buy {stock.contracts * stock.lotSize} shares of {stock.ticker} at ~{sym}{stock.stockPrice} each = <strong>{sym}{stock.capitalUsed.toLocaleString()}</strong> invested.
            </p>
            <p>
              <strong>Step 2:</strong> You sell {stock.contracts} covered call{stock.contracts > 1 ? 's' : ''} at the {sym}{stock.strike.toFixed(0)} strike (expires in {stock.dte} days).
              You collect <strong>{sym}{stock.incomePerContract}</strong> per contract = <strong>{sym}{stock.incomePerTrade.toLocaleString()}</strong> total, in your pocket right away.
            </p>
            <p>
              <strong>Step 3:</strong> If the stock stays below {sym}{stock.strike.toFixed(0)} (it has a {stock.safetyBuffer}% buffer), you keep all the money and repeat.
            </p>
            <p>
              <strong>Realistic monthly estimate:</strong> Doing this ~{stock.tradesPerMonth}x per month, accounting for ~15% of trades where you might lose some, you'd earn about <strong>{sym}{stock.monthlyNet.toLocaleString()}/month</strong> ({stock.annualReturn}% per year on this position).
            </p>
          </div>
          <div className="ic-stock-fine-print">
            Strike: {sym}{stock.strike.toFixed(0)} · Expiry: {stock.expiry} · Safety buffer: {stock.safetyBuffer}% · Delta: {Math.abs(stock.delta).toFixed(2)}
          </div>
        </div>
      )}
    </div>
  )
}

export default function IncomeCalculator() {
  const { market, isNse, currencySymbol } = useMarket()
  const [capital, setCapital] = useState(() => isNse ? '5000000' : '50000')
  const [mode, setMode] = useState('forward') // 'forward' = capital → income, 'reverse' = income → capital
  const [targetIncome, setTargetIncome] = useState(() => isNse ? '50000' : '2000')
  const [opportunities, setOpportunities] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [expandedIdx, setExpandedIdx] = useState(null)
  const didAutoLoad = useRef(false)

  async function loadOpportunities() {
    setLoading(true)
    setError(null)
    try {
      if (isNse) {
        const res = await fetch(`${API_BASE}/scan/fno-stocks?top=30&universe=full`)
        if (!res.ok) throw new Error(`Scan failed (${res.status})`)
        const data = await res.json()
        setOpportunities(data)
      } else {
        const res = await fetch(`${API_BASE}/screen?market=us&strategy=covered_call&top=30&min_dte=20&max_dte=45`)
        if (!res.ok) throw new Error(`Scan failed (${res.status})`)
        const data = await res.json()
        setOpportunities(data)
      }
    } catch (err) {
      console.error('Scan failed:', err)
      setError('Could not load market data. Please try again.')
    }
    setLoading(false)
  }

  useEffect(() => {
    if (!didAutoLoad.current) {
      didAutoLoad.current = true
      loadOpportunities()
    }
  }, [])

  useEffect(() => {
    setCapital(isNse ? '5000000' : '50000')
    setOpportunities([])
    setExpandedIdx(null)
    didAutoLoad.current = false
    loadOpportunities()
  }, [market])

  const cap = parseFloat(capital) || 0

  const stockResults = (() => {
    if (cap <= 0) return []
    if (isNse) {
      // NSE: estimate covered call income from stock metrics
      return opportunities
        .filter(s => s.price > 0 && s.score >= 40)
        .map(s => {
          const lotSize = Math.max(1, Math.round(500000 / s.price)) // approximate NSE lot size
          const costPerLot = s.price * lotSize
          const contracts = Math.floor(cap / costPerLot)
          if (contracts === 0) return null
          // Estimate monthly premium as ~2% of stock price for high HV, ~1% for moderate
          const premiumPct = s.hv_rank >= 60 ? 0.02 : s.hv_rank >= 30 ? 0.015 : 0.01
          const premiumPerLot = Math.round(s.price * premiumPct * lotSize)
          const monthlyGross = contracts * premiumPerLot
          const monthlyNet = Math.round(monthlyGross * 0.85)
          return {
            ticker: s.ticker,
            stockPrice: Math.round(s.price),
            contracts,
            lotSize,
            capitalUsed: Math.round(contracts * costPerLot),
            incomePerContract: premiumPerLot,
            incomePerTrade: contracts * premiumPerLot,
            dte: 30,
            tradesPerMonth: 1,
            monthlyGross,
            monthlyNet,
            annualReturn: +((monthlyNet * 12 / (contracts * costPerLot)) * 100).toFixed(1),
            safetyBuffer: 5,
            strike: Math.round(s.price * 1.05),
            expiry: 'Monthly',
            signal: s.signal,
            strategy: 'Covered Call',
            delta: -0.3,
            score: s.score,
            hv_rank: s.hv_rank,
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.monthlyNet - a.monthlyNet)
        .slice(0, 10)
    } else {
      return opportunities
        .map(o => computeStockIncome(o, cap))
        .filter(Boolean)
        .sort((a, b) => b.monthlyNet - a.monthlyNet)
        .slice(0, 10)
    }
  })()

  const totalMonthly = stockResults.length > 0 ? stockResults[0].monthlyNet : 0
  const bestReturn = stockResults.length > 0 ? stockResults[0].annualReturn : 0
  const topThree = stockResults.slice(0, 3)
  const diversifiedMonthly = topThree.length > 0
    ? Math.round(topThree.reduce((s, r) => {
        const shareOfCapital = cap / topThree.length
        const fraction = shareOfCapital / r.capitalUsed
        return s + r.monthlyNet * Math.min(fraction, 1)
      }, 0))
    : 0

  // Reverse calculation: how much capital needed for target income
  const target = parseFloat(targetIncome) || 0
  const reverseResult = (() => {
    if (mode !== 'reverse' || target <= 0 || stockResults.length === 0) return null
    // Use the best stock's yield to estimate capital needed
    const best = stockResults[0]
    if (!best || best.annualReturn <= 0) return null
    const monthlyReturnPct = best.annualReturn / 12 / 100
    const capitalNeeded = Math.round(target / monthlyReturnPct)
    // Also calc diversified (uses avg return of top 3)
    const avgReturn = topThree.reduce((s, r) => s + r.annualReturn, 0) / topThree.length
    const divCapital = avgReturn > 0 ? Math.round(target / (avgReturn / 12 / 100)) : capitalNeeded
    return { capitalNeeded, bestTicker: best.ticker, bestReturn: best.annualReturn, divCapital, avgReturn }
  })()

  return (
    <>
      <div className="page-header">
        <h2>Income Calculator</h2>
        <div className="controls">
          {/* Mode toggle */}
          <div className="control-group">
            <label>Mode</label>
            <select className="control-select" value={mode} onChange={e => setMode(e.target.value)}>
              <option value="forward">Capital → Income</option>
              <option value="reverse">Income → Capital</option>
            </select>
          </div>
          {mode === 'reverse' ? (
            <div className="control-group">
              <label htmlFor="ic-target">Target Income/mo ({currencySymbol})</label>
              <input
                id="ic-target"
                className="control-input"
                type="number"
                min="100"
                step="500"
                value={targetIncome}
                onChange={e => setTargetIncome(e.target.value)}
                style={{ width: '130px' }}
              />
            </div>
          ) : (
            <div className="control-group">
              <label htmlFor="ic-capital">My Capital ({currencySymbol})</label>
            <input
              id="ic-capital"
              className="control-input"
              type="number"
              min="1000"
              step="1000"
              value={capital}
              onChange={e => setCapital(e.target.value)}
              style={{ width: '130px' }}
            />
          </div>
          )}
          <button className="btn btn-primary" onClick={loadOpportunities} disabled={loading}>
            {loading ? <><RefreshCw size={14} className="spinner-inline" /> Loading...</> : <><RefreshCw size={14} /> Calculate</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={loadOpportunities}>Retry</button>
          </div>
        )}

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <div>
              <div>Scanning covered call opportunities to estimate your income...</div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                {isNse ? 'Analyzing NSE F&O stocks' : 'Checking live options prices on US stocks'}
              </div>
            </div>
          </div>
        )}

        {!loading && stockResults.length > 0 && (
          <>
            <div className="ic-explainer">
              <Info size={16} />
              <div>
                <strong>How this works:</strong> You own shares of a stock, then sell someone the right to buy them at a higher price.
                You collect cash (the "premium") upfront. If the stock stays below that price, you keep both the shares and the cash. Repeat monthly for regular income.
              </div>
            </div>

            {isNse && (
              <div className="ic-explainer" style={{ marginTop: 8, borderColor: 'rgba(251, 191, 36, 0.2)', background: 'rgba(251, 191, 36, 0.05)' }}>
                <AlertCircle size={16} style={{ color: '#fbbf24' }} />
                <div>
                  <strong>Estimated returns:</strong> Income projections for NSE stocks are estimates based on historical volatility.
                  Actual premiums depend on live option chain data which requires an Indian broker connection.
                </div>
              </div>
            )}

            {/* Reverse mode result */}
            {mode === 'reverse' && reverseResult && (
              <div className="ic-hero" style={{ borderColor: 'rgba(96, 165, 250, 0.3)', background: 'rgba(96, 165, 250, 0.05)' }}>
                <div className="ic-hero-label">To earn {currencySymbol}{target.toLocaleString()}/month</div>
                <div className="ic-hero-amount" style={{ color: '#60a5fa' }}>
                  {currencySymbol}{reverseResult.capitalNeeded.toLocaleString()} needed
                </div>
                <div className="ic-hero-sub">
                  Based on {reverseResult.bestTicker}'s {reverseResult.bestReturn}% annual return via covered calls
                </div>
              </div>
            )}
            {mode === 'reverse' && reverseResult && topThree.length > 1 && (
              <div className="ic-diversified">
                <div className="ic-diversified-label">Diversified across top {topThree.length} stocks (safer)</div>
                <div className="ic-diversified-amount">{currencySymbol}{reverseResult.divCapital.toLocaleString()} needed</div>
                <div className="ic-diversified-tickers">
                  {topThree.map(s => s.ticker).join(' + ')} · Avg {reverseResult.avgReturn.toFixed(1)}% annual return
                </div>
              </div>
            )}

            {/* Forward mode result */}
            {mode === 'forward' && (
              <div className="ic-hero">
                <div className="ic-hero-label">If you focus on the best opportunity</div>
                <div className="ic-hero-amount">{formatMoney(totalMonthly, currencySymbol)}/mo</div>
                <div className="ic-hero-sub">
                  Selling covered calls on {stockResults[0].ticker} with {currencySymbol}{cap.toLocaleString()} · {bestReturn}% annual return
                </div>
              </div>
            )}

            {mode === 'forward' && topThree.length > 1 && (
              <div className="ic-diversified">
                <div className="ic-diversified-label">Or spread across top {topThree.length} stocks for safety</div>
                <div className="ic-diversified-amount">{formatMoney(diversifiedMonthly, currencySymbol)}/mo</div>
                <div className="ic-diversified-tickers">
                  {topThree.map(s => s.ticker).join(' + ')} · Lower risk by not putting all eggs in one basket
                </div>
              </div>
            )}

            <h3 className="section-title" style={{ marginTop: '24px' }}>Stock-by-stock breakdown</h3>
            <p className="ic-section-desc">
              Click any stock to see exactly how the math works, step by step.
            </p>

            <div className="ic-stock-list">
              {stockResults.map((stock, i) => (
                <StockBreakdown
                  key={`${stock.ticker}-${stock.strike}`}
                  stock={stock}
                  expanded={expandedIdx === i}
                  onToggle={() => setExpandedIdx(expandedIdx === i ? null : i)}
                  sym={currencySymbol}
                />
              ))}
            </div>

            <div className="ic-disclaimer">
              <strong>Important:</strong> These numbers are based on today's live market prices.
              The ~15% loss adjustment accounts for trades where the stock moves against you.
              Start with paper trading to practice before using real money.
              Past performance doesn't guarantee future results.
            </div>
          </>
        )}

        {!loading && stockResults.length === 0 && cap > 0 && opportunities.length > 0 && (
          <div className="empty-state">
            <DollarSign size={40} strokeWidth={1} />
            <p>
              With {currencySymbol}{cap.toLocaleString()}, there aren't enough affordable stocks to sell covered calls on right now.
              You typically need at least {isNse ? '₹3-5 lakh' : '$3,000-$5,000'} per stock. Try increasing your capital.
            </p>
          </div>
        )}

        {!loading && opportunities.length === 0 && !error && (
          <div className="empty-state">
            <DollarSign size={40} strokeWidth={1} />
            <p>Enter your capital and click Calculate to see how much you could earn.</p>
          </div>
        )}
      </div>
    </>
  )
}
