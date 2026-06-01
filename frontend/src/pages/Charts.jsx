import { useState, useEffect } from 'react'
import { Search, ArrowUp, ArrowDown, Loader2, RefreshCw, Info } from 'lucide-react'
import { useMarket } from '../MarketContext'
import { useNav } from '../App'
import { API_BASE } from '../config'
import TradingViewChart from '../components/TradingViewChart'
import TradingViewAnalysis from '../components/TradingViewAnalysis'

function SignalPanel({ signals, levels, loading, currencySymbol: sym }) {
  if (loading) {
    return (
      <div className="chart-signals-panel">
        <Loader2 size={14} className="spinner-inline" />
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Loading signals...</span>
      </div>
    )
  }
  if (!signals?.length && !levels) return null

  return (
    <div className="chart-signals-panel">
      {/* Support / Resistance levels */}
      {levels && (levels.support?.length > 0 || levels.resistance?.length > 0) && (
        <div className="chart-levels-section">
          <div className="chart-panel-title">Key Levels</div>
          <div className="chart-levels-row">
            {levels.resistance?.slice(0, 3).map((r, i) => {
              const price = typeof r === 'object' ? r.price : r
              return (
                <div key={`r-${i}`} className="chart-level resistance">
                  <ArrowUp size={11} />
                  <span>R{i + 1}: {sym}{Number(price).toFixed(2)}</span>
                </div>
              )
            })}
            {levels.current_price > 0 && (
              <div className="chart-level current">
                <span>Now: {sym}{Number(levels.current_price).toFixed(2)}</span>
              </div>
            )}
            {levels.support?.slice(0, 3).map((s, i) => {
              const price = typeof s === 'object' ? s.price : s
              return (
                <div key={`s-${i}`} className="chart-level support">
                  <ArrowDown size={11} />
                  <span>S{i + 1}: {sym}{Number(price).toFixed(2)}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Trading signals */}
      {signals?.length > 0 && (
        <div className="chart-signals-section">
          <div className="chart-panel-title">Signals</div>
          <div className="chart-signals-list">
            {signals.slice(0, 5).map((sig, i) => (
              <div key={i} className={`chart-signal-item ${sig.type || 'neutral'}`}>
                <span className="chart-signal-date">{sig.date}</span>
                <span className="chart-signal-type">{sig.type?.toUpperCase() || 'SIGNAL'}</span>
                <span className="chart-signal-reason">{sig.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function Charts() {
  const { market, isNse, currencySymbol } = useMarket()
  const nav = useNav()
  const defaultTicker = isNse ? 'RELIANCE' : 'AAPL'
  const [ticker, setTicker] = useState(defaultTicker)
  const [activeTicker, setActiveTicker] = useState(defaultTicker)
  const [signals, setSignals] = useState([])
  const [levels, setLevels] = useState(null)
  const [signalsLoading, setSignalsLoading] = useState(false)

  // Accept ticker from cross-page navigation
  useEffect(() => {
    if (nav?.navTicker) {
      setTicker(nav.navTicker)
      setActiveTicker(nav.navTicker)
      nav.clearNavTicker()
    }
  }, [nav?.navTicker])

  // Update default ticker when market changes
  useEffect(() => {
    const def = isNse ? 'RELIANCE' : 'AAPL'
    setTicker(def)
    setActiveTicker(def)
  }, [market])

  // Fetch signals & levels when active ticker changes
  useEffect(() => {
    async function fetchChartData() {
      setSignalsLoading(true)
      try {
        const yf_ticker = isNse ? `${activeTicker}.NS` : activeTicker
        const res = await fetch(`${API_BASE}/chart/full?ticker=${yf_ticker}&market=${market}&days=365`)
        if (res.ok) {
          const data = await res.json()
          setLevels(data.levels || null)
          setSignals(data.signals || [])
        } else {
          setLevels(null)
          setSignals([])
        }
      } catch {
        setLevels(null)
        setSignals([])
      }
      setSignalsLoading(false)
    }
    fetchChartData()
  }, [activeTicker, market])

  // Some NSE symbols are TradingView-paywalled but the BSE listing is free.
  // Let users toggle between NSE: and BSE: when one doesn't load.
  const [nseExchange, setNseExchange] = useState('NSE')
  useEffect(() => { setNseExchange('NSE') }, [activeTicker, market])

  function handleSearch() {
    const raw = ticker.trim().toUpperCase()
    // Strip .NS / .BO suffix if user pasted Yahoo Finance format
    const t = raw.replace(/\.(NS|BO)$/i, '')
    if (t) setActiveTicker(t)
  }

  // TradingView symbol format. NSE first, BSE as fallback for paywalled NSE listings.
  const tvSymbol = isNse ? `${nseExchange}:${activeTicker}` : activeTicker

  return (
    <>
      <div className="page-header">
        <h2>Charts</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="chart-ticker">Ticker</label>
            <input
              id="chart-ticker"
              className="control-input"
              placeholder={isNse ? 'RELIANCE' : 'AAPL'}
              value={ticker}
              onChange={e => setTicker(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
            />
          </div>
          <button className="btn btn-primary" onClick={handleSearch}>
            <Search size={14} /> View
          </button>
        </div>
      </div>

      <div className="page-body">
        {/* Signal panel with support/resistance and trading signals */}
        <SignalPanel
          signals={signals}
          levels={levels}
          loading={signalsLoading}
          currencySymbol={currencySymbol}
        />

        {isNse && (
          <div className="chart-exchange-bar">
            <Info size={12} />
            <span>If chart shows "Symbol not available", try the BSE listing — most NSE stocks are dual-listed and BSE is free.</span>
            <button
              className="btn btn-outline btn-sm chart-exchange-btn"
              onClick={() => setNseExchange(prev => prev === 'NSE' ? 'BSE' : 'NSE')}
              title="Switch between NSE and BSE listing"
            >
              <RefreshCw size={11} /> Try {nseExchange === 'NSE' ? 'BSE' : 'NSE'}
            </button>
          </div>
        )}

        <div className="tv-chart-section">
          <TradingViewChart symbol={tvSymbol} height={520} />
        </div>

        <div className="tv-analysis-section">
          <h3 className="section-title">Technical Analysis — {activeTicker}</h3>
          <div className="tv-analysis-wrap">
            <TradingViewAnalysis symbol={tvSymbol} height={425} />
          </div>
        </div>
      </div>
    </>
  )
}
