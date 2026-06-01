import { useEffect, useRef, memo } from 'react'

function TradingViewChart({ symbol = 'AAPL', height = 500 }) {
  const containerRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    container.innerHTML = ''

    const widgetDiv = document.createElement('div')
    widgetDiv.className = 'tradingview-widget-container__widget'
    widgetDiv.style.height = '100%'
    widgetDiv.style.width = '100%'
    container.appendChild(widgetDiv)

    const script = document.createElement('script')
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js'
    script.type = 'text/javascript'
    script.async = true
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol,
      interval: 'D',
      timezone: 'America/New_York',
      theme: 'dark',
      style: '1',
      locale: 'en',
      backgroundColor: 'rgba(10, 11, 16, 1)',
      gridColor: 'rgba(31, 34, 55, 0.5)',
      allow_symbol_change: true,
      hide_side_toolbar: false,
      details: true,
      hotlist: true,
      calendar: false,
      studies: ['STD;Bollinger_Bands', 'STD;RSI'],
      support_host: 'https://www.tradingview.com',
    })
    container.appendChild(script)

    return () => { container.innerHTML = '' }
  }, [symbol])

  return (
    <div
      className="tradingview-widget-container"
      ref={containerRef}
      style={{ height }}
    />
  )
}

export default memo(TradingViewChart)
