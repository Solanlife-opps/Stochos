import { useEffect, useRef, memo } from 'react'

function TradingViewAnalysis({ symbol = 'AAPL', height = 425 }) {
  const containerRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    container.innerHTML = ''

    const widgetDiv = document.createElement('div')
    widgetDiv.className = 'tradingview-widget-container__widget'
    container.appendChild(widgetDiv)

    const script = document.createElement('script')
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js'
    script.type = 'text/javascript'
    script.async = true
    script.innerHTML = JSON.stringify({
      interval: '1M',
      width: '100%',
      isTransparent: true,
      height,
      symbol,
      showIntervalTabs: true,
      displayMode: 'single',
      locale: 'en',
      colorTheme: 'dark',
    })
    container.appendChild(script)

    return () => { container.innerHTML = '' }
  }, [symbol])

  return (
    <div className="tradingview-widget-container" ref={containerRef} />
  )
}

export default memo(TradingViewAnalysis)
