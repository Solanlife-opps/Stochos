import { createContext, useContext, useState } from 'react'

const MarketContext = createContext(null)

export function useMarket() {
  return useContext(MarketContext)
}

export function MarketProvider({ children }) {
  const [market, setMarket] = useState(() => {
    try { return localStorage.getItem('tradebot_market') || 'us' }
    catch { return 'us' }
  })

  function switchMarket(m) {
    setMarket(m)
    try { localStorage.setItem('tradebot_market', m) } catch {}
  }

  const isNse = market === 'nse'
  const currency = isNse ? 'INR' : 'USD'
  const currencySymbol = isNse ? '₹' : '$'

  return (
    <MarketContext.Provider value={{ market, setMarket: switchMarket, isNse, currency, currencySymbol }}>
      {children}
    </MarketContext.Provider>
  )
}
