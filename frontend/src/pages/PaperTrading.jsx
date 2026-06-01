import { useState, useEffect } from 'react'
import { ExternalLink, Search, TrendingUp } from 'lucide-react'
import { API_BASE } from '../config'
import { useMarket } from '../MarketContext'
import TradingViewChart from '../components/TradingViewChart'

export default function PaperTrading() {
  const { market, isNse, currencySymbol } = useMarket()
  const defaultTicker = isNse ? 'RELIANCE' : 'AAPL'
  const [ticker, setTicker] = useState(defaultTicker)
  const [activeTicker, setActiveTicker] = useState(defaultTicker)
  const [signals, setSignals] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    fetchSignals()
  }, [])

  useEffect(() => {
    const def = isNse ? 'RELIANCE' : 'AAPL'
    setTicker(def)
    setActiveTicker(def)
    fetchSignals()
  }, [market])

  async function fetchSignals() {
    setLoading(true)
    try {
      if (isNse) {
        const res = await fetch(`${API_BASE}/scan/fno-stocks?top=10`)
        if (res.ok) {
          const data = await res.json()
          setSignals(data)
        }
      } else {
        const res = await fetch(`${API_BASE}/scan/top?market=us&top=10`)
        if (res.ok) {
          const data = await res.json()
          setSignals(data)
        }
      }
    } catch (err) {
      console.error('Failed to fetch signals:', err)
    }
    setLoading(false)
  }

  function handleSearch() {
    const t = ticker.trim().toUpperCase()
    if (t) setActiveTicker(t)
  }

  function selectSignal(s) {
    const t = s.ticker || s.name
    setTicker(t)
    setActiveTicker(t)
  }

  const tvSymbol = isNse ? `NSE:${activeTicker}` : activeTicker

  return (
    <>
      <div className="page-header">
        <h2>Paper Trading</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="pt-ticker">Ticker</label>
            <input
              id="pt-ticker"
              className="control-input"
              placeholder={isNse ? 'RELIANCE' : 'AAPL'}
              value={ticker}
              onChange={e => setTicker(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
            />
          </div>
          <button className="btn btn-primary" onClick={handleSearch}>
            <Search size={14} /> Chart
          </button>
        </div>
      </div>

      <div className="page-body">
        <div className="tv-cta-banner">
          <div className="tv-cta-left">
            <TrendingUp size={20} />
            <div>
              <strong>Practice with TradingView Paper Trading</strong>
              <p>Use our signals below as trade ideas. Execute paper trades on TradingView's professional platform — free to sign up.</p>
            </div>
          </div>
          <a
            href="https://www.tradingview.com/chart/"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary tv-cta-btn"
          >
            Open TradingView <ExternalLink size={14} />
          </a>
        </div>

        <div className="tv-chart-section">
          <TradingViewChart symbol={tvSymbol} height={420} />
        </div>

        <h3 className="section-title" style={{ marginTop: '24px' }}>
          Top Signals — Trade Ideas
        </h3>
        <p className="tv-signals-hint">Click a signal to load its chart above</p>

        {loading ? (
          <div className="loading">
            <div className="spinner" />
            <span>Loading signals...</span>
          </div>
        ) : signals.length > 0 ? (
          <div className="tv-signals-grid">
            {signals.map((s) => {
              const isOptions = !!s.strike  // US options have strike, NSE F&O don't
              const tickerLabel = s.ticker
              const isActive = activeTicker === tickerLabel
              const sym = currencySymbol

              if (isOptions) {
                // US options signal card
                const currentPrice = s.strike / (1 + s.otm_pct / 100)
                const profit = (s.mid_price * 100).toFixed(0)
                return (
                  <div
                    key={`${s.ticker}-${s.strike}-${s.expiry}`}
                    className={`tv-signal-card ${isActive ? 'active' : ''}`}
                    onClick={() => selectSignal(s)}
                  >
                    <div className="tv-signal-header">
                      <span className="scr-ticker">{s.ticker}</span>
                      <span className={`scr-signal scr-signal-${s.signal_strength}`}>
                        {s.signal_strength === 'strong' ? 'Strong' : s.signal_strength === 'moderate' ? 'Good' : 'Weak'}
                      </span>
                    </div>
                    <div className="tv-signal-body">
                      <div className="tv-signal-strike">
                        {sym}{currentPrice.toFixed(0)} → {sym}{s.strike.toFixed(0)} strike
                      </div>
                      <div className="tv-signal-meta">
                        {s.strategy || 'Covered Call'} · {s.dte}d · {s.otm_pct}% OTM
                      </div>
                    </div>
                    <div className="tv-signal-footer">
                      <span className="positive mono">{sym}{profit} profit</span>
                      <span className="positive mono">{s.annualized_yield_pct}% yield</span>
                    </div>
                  </div>
                )
              } else {
                // NSE F&O stock card
                return (
                  <div
                    key={s.ticker}
                    className={`tv-signal-card ${isActive ? 'active' : ''}`}
                    onClick={() => selectSignal(s)}
                  >
                    <div className="tv-signal-header">
                      <span className="scr-ticker">{s.ticker}</span>
                      <span className={`scr-signal scr-signal-${s.signal}`}>
                        {s.signal === 'strong' ? 'Strong' : s.signal === 'moderate' ? 'Good' : 'Weak'}
                      </span>
                    </div>
                    <div className="tv-signal-body">
                      <div className="tv-signal-strike">
                        {sym}{s.price.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                      </div>
                      <div className="tv-signal-meta">
                        Score: {s.score.toFixed(0)} · HV Rank: {s.hv_rank.toFixed(0)}% · Beta: {s.beta.toFixed(1)}
                      </div>
                    </div>
                    <div className="tv-signal-footer">
                      <span className="mono">ATR {s.atr_pct.toFixed(1)}%</span>
                      <span className="mono">Trend {s.trend_score}/4</span>
                    </div>
                  </div>
                )
              }
            })}
          </div>
        ) : null}
      </div>
    </>
  )
}
