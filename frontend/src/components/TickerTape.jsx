import { useEffect, useRef } from 'react'
import { useMarket } from '../MarketContext'

const US_SYMBOLS = [
  { proName: 'FOREXCOM:SPXUSD', title: 'S&P 500' },
  { proName: 'FOREXCOM:NSXUSD', title: 'US 100' },
  { proName: 'NASDAQ:AAPL', title: 'Apple' },
  { proName: 'NASDAQ:GOOGL', title: 'Google' },
  { proName: 'NASDAQ:MSFT', title: 'Microsoft' },
  { proName: 'NASDAQ:NVDA', title: 'NVIDIA' },
  { proName: 'NASDAQ:AMZN', title: 'Amazon' },
  { proName: 'NASDAQ:META', title: 'Meta' },
  { proName: 'BITSTAMP:BTCUSD', title: 'Bitcoin' },
  { proName: 'BITSTAMP:ETHUSD', title: 'Ethereum' },
]

const NSE_SYMBOLS = [
  { proName: 'NSE:NIFTY', title: 'NIFTY 50' },
  { proName: 'NSE:BANKNIFTY', title: 'Bank Nifty' },
  { proName: 'NSE:RELIANCE', title: 'Reliance' },
  { proName: 'NSE:TCS', title: 'TCS' },
  { proName: 'NSE:HDFCBANK', title: 'HDFC Bank' },
  { proName: 'NSE:INFY', title: 'Infosys' },
  { proName: 'NSE:ITC', title: 'ITC' },
  { proName: 'NSE:ICICIBANK', title: 'ICICI Bank' },
  { proName: 'NSE:SBIN', title: 'SBI' },
  { proName: 'NSE:BHARTIARTL', title: 'Airtel' },
]

export default function TickerTape() {
  const containerRef = useRef(null)
  const { market } = useMarket()

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    container.innerHTML = ''

    const widgetDiv = document.createElement('div')
    widgetDiv.className = 'tradingview-widget-container__widget'
    container.appendChild(widgetDiv)

    const script = document.createElement('script')
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js'
    script.type = 'text/javascript'
    script.async = true
    script.innerHTML = JSON.stringify({
      symbols: market === 'nse' ? NSE_SYMBOLS : US_SYMBOLS,
      showSymbolLogo: true,
      colorTheme: 'dark',
      isTransparent: true,
      displayMode: 'adaptive',
      locale: 'en',
    })
    container.appendChild(script)

    return () => { container.innerHTML = '' }
  }, [market])

  return (
    <div className="ticker-tape-wrap" ref={containerRef} />
  )
}
