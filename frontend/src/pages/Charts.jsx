import { useState, useEffect, useRef, useCallback } from 'react'
import { createChart, ColorType, LineStyle, CandlestickSeries, LineSeries, createSeriesMarkers } from 'lightweight-charts'
import { Search, BarChart3, AlertCircle } from 'lucide-react'
import { API_BASE } from '../config'

export default function Charts() {
  const [ticker, setTicker] = useState('AAPL')
  const [market, setMarket] = useState('us')
  const [days, setDays] = useState(365)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [showBB, setShowBB] = useState(true)
  const [showSR, setShowSR] = useState(true)
  const [showSignals, setShowSignals] = useState(true)
  const [currentPrice, setCurrentPrice] = useState(null)
  const [priceChange, setPriceChange] = useState(null)
  const [hasChart, setHasChart] = useState(false)

  const chartContainerRef = useRef(null)
  const chartRef = useRef(null)
  const resizeHandlerRef = useRef(null)
  const chartDataRef = useRef(null)

  const destroyChart = useCallback(() => {
    if (resizeHandlerRef.current) {
      window.removeEventListener('resize', resizeHandlerRef.current)
      resizeHandlerRef.current = null
    }
    if (chartRef.current) {
      chartRef.current.remove()
      chartRef.current = null
    }
  }, [])

  const buildChart = useCallback((ohlc, bollinger, levels, signals) => {
    destroyChart()
    if (!chartContainerRef.current || ohlc.length === 0) return

    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0b10' },
        textColor: '#8991a8',
        fontFamily: 'Inter, sans-serif',
      },
      grid: {
        vertLines: { color: '#1f2237' },
        horzLines: { color: '#1f2237' },
      },
      width: chartContainerRef.current.clientWidth,
      height: 500,
      crosshair: {
        mode: 0,
        vertLine: { color: '#5a5a8a', width: 1, style: LineStyle.Dashed },
        horzLine: { color: '#5a5a8a', width: 1, style: LineStyle.Dashed },
      },
      timeScale: { borderColor: '#1f2237', timeVisible: false },
      rightPriceScale: { borderColor: '#1f2237' },
    })
    chartRef.current = chart

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderUpColor: '#10b981',
      borderDownColor: '#f43f5e',
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    })
    candleSeries.setData(ohlc)

    if (ohlc.length > 0) {
      const last = ohlc[ohlc.length - 1]
      const first = ohlc[0]
      setCurrentPrice(last.close)
      setPriceChange(((last.close - first.open) / first.open * 100).toFixed(2))
    }

    if (showBB && bollinger.length > 0) {
      const smaSeries = chart.addSeries(LineSeries, { color: '#f59e0b', lineWidth: 1, title: 'SMA 20' })
      smaSeries.setData(bollinger.map(b => ({ time: b.date, value: b.sma })))

      const upperSeries = chart.addSeries(LineSeries, { color: 'rgba(99, 102, 241, 0.6)', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'Upper BB' })
      upperSeries.setData(bollinger.map(b => ({ time: b.date, value: b.upper })))

      const lowerSeries = chart.addSeries(LineSeries, { color: 'rgba(99, 102, 241, 0.6)', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'Lower BB' })
      lowerSeries.setData(bollinger.map(b => ({ time: b.date, value: b.lower })))
    }

    if (showSR && levels) {
      if (levels.support) {
        levels.support.forEach(level => {
          candleSeries.createPriceLine({
            price: level.price, color: '#10b981', lineWidth: 1,
            lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: `S ${level.price}`,
          })
        })
      }
      if (levels.resistance) {
        levels.resistance.forEach(level => {
          candleSeries.createPriceLine({
            price: level.price, color: '#f43f5e', lineWidth: 1,
            lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: `R ${level.price}`,
          })
        })
      }
    }

    if (showSignals && signals.length > 0) {
      const markers = signals.map(s => ({
        time: s.date,
        position: s.type === 'buy' ? 'belowBar' : 'aboveBar',
        color: s.type === 'buy' ? '#10b981' : '#f43f5e',
        shape: s.type === 'buy' ? 'arrowUp' : 'arrowDown',
        text: s.type === 'buy' ? 'B' : 'S',
      }))
      createSeriesMarkers(candleSeries, markers)
    }

    chart.timeScale().fitContent()
    setHasChart(true)

    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: chartContainerRef.current.clientWidth })
      }
    }
    window.addEventListener('resize', handleResize)
    resizeHandlerRef.current = handleResize
  }, [destroyChart, showBB, showSR, showSignals])

  useEffect(() => {
    if (chartDataRef.current) {
      const { ohlc, bollinger, levels, signals } = chartDataRef.current
      buildChart(ohlc, bollinger, levels, signals)
    }
  }, [showBB, showSR, showSignals, buildChart])

  async function loadChart() {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        ticker: ticker.trim().toUpperCase(),
        market,
        days: String(days),
      })

      const [dataRes, levelsRes, signalsRes] = await Promise.all([
        fetch(`${API_BASE}/chart/data?${params}`),
        fetch(`${API_BASE}/chart/levels?${params}`),
        fetch(`${API_BASE}/chart/signals?${params}`),
      ])

      if (!dataRes.ok) throw new Error('Failed to load chart data')

      const data = await dataRes.json()
      const levels = levelsRes.ok ? await levelsRes.json() : { support: [], resistance: [] }
      const signals = signalsRes.ok ? await signalsRes.json() : []

      chartDataRef.current = {
        ohlc: data.ohlc || [],
        bollinger: data.bollinger || [],
        levels,
        signals,
      }

      buildChart(chartDataRef.current.ohlc, chartDataRef.current.bollinger, levels, signals)
    } catch (err) {
      console.error('Chart load failed:', err)
      setError('Could not load chart data. Check the ticker and try again.')
      setHasChart(false)
    }
    setLoading(false)
  }

  useEffect(() => {
    loadChart()
    return () => destroyChart()
  }, [])

  return (
    <>
      <div className="page-header">
        <h2>Charts</h2>
        <div className="controls">
          <div className="control-group">
            <label htmlFor="chart-market">Market</label>
            <select id="chart-market" className="control-select" value={market} onChange={e => setMarket(e.target.value)}>
              <option value="us">US</option>
              <option value="nse">NSE</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="chart-ticker">Ticker</label>
            <input
              id="chart-ticker"
              className="control-input"
              placeholder="e.g. AAPL"
              value={ticker}
              onChange={e => setTicker(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && loadChart()}
            />
          </div>
          <div className="control-group">
            <label htmlFor="chart-period">Period</label>
            <select id="chart-period" className="control-select" value={days} onChange={e => setDays(Number(e.target.value))}>
              <option value={30}>1M</option>
              <option value={90}>3M</option>
              <option value={180}>6M</option>
              <option value={365}>1Y</option>
              <option value={730}>2Y</option>
            </select>
          </div>
          <button className="btn btn-primary" onClick={loadChart} disabled={loading}>
            {loading ? 'Loading...' : <><Search size={14} /> Load Chart</>}
          </button>
        </div>
      </div>

      <div className="page-body">
        {error && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={loadChart}>Retry</button>
          </div>
        )}

        <div className="chart-toggles">
          <label className="toggle-label">
            <input type="checkbox" checked={showBB} onChange={e => setShowBB(e.target.checked)} />
            <span>Bollinger Bands</span>
          </label>
          <label className="toggle-label">
            <input type="checkbox" checked={showSR} onChange={e => setShowSR(e.target.checked)} />
            <span>Support / Resistance</span>
          </label>
          <label className="toggle-label">
            <input type="checkbox" checked={showSignals} onChange={e => setShowSignals(e.target.checked)} />
            <span>Buy / Sell Signals</span>
          </label>
        </div>

        {currentPrice && (
          <div className="chart-price-bar">
            <span className="chart-ticker">{ticker.toUpperCase()}</span>
            <span className="chart-current-price">${currentPrice.toFixed(2)}</span>
            <span className={`chart-change ${parseFloat(priceChange) >= 0 ? 'positive' : 'negative'}`}>
              {parseFloat(priceChange) >= 0 ? '+' : ''}{priceChange}%
            </span>
          </div>
        )}

        {loading && (
          <div className="loading">
            <div className="spinner" />
            <span>Loading chart data...</span>
          </div>
        )}

        <div className="chart-wrapper" ref={chartContainerRef} />

        {!loading && !hasChart && !error && (
          <div className="empty-state">
            <BarChart3 size={40} strokeWidth={1} />
            <p>Enter a ticker and click "Load Chart" to view candlestick charts with indicators.</p>
          </div>
        )}
      </div>
    </>
  )
}
