import { createContext, useContext, useState, useEffect } from 'react'

const TradeSettingsContext = createContext(null)

const DEFAULTS = {
  us: { portfolio: 100000, riskPct: 1.0 },     // $100K, 1% risk per trade
  nse: { portfolio: 500000, riskPct: 1.0 },    // ₹5L, 1% risk per trade
}

export function TradeSettingsProvider({ children }) {
  const [settings, setSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('trade_settings_v1')
      if (saved) return JSON.parse(saved)
    } catch {}
    return DEFAULTS
  })

  useEffect(() => {
    try {
      localStorage.setItem('trade_settings_v1', JSON.stringify(settings))
    } catch {}
  }, [settings])

  function update(market, patch) {
    setSettings(prev => ({
      ...prev,
      [market]: { ...prev[market], ...patch },
    }))
  }

  return (
    <TradeSettingsContext.Provider value={{ settings, update }}>
      {children}
    </TradeSettingsContext.Provider>
  )
}

export function useTradeSettings(market) {
  const ctx = useContext(TradeSettingsContext)
  if (!ctx) return { portfolio: 100000, riskPct: 1.0, update: () => {} }
  const cur = ctx.settings[market] || DEFAULTS[market] || DEFAULTS.us
  return {
    portfolio: cur.portfolio,
    riskPct: cur.riskPct,
    update: (patch) => ctx.update(market, patch),
  }
}

/**
 * Compute concrete position size from a trade plan.
 * Returns { shares, capitalUsed, totalRisk, totalReward1, totalReward2, riskOfPortfolio }
 */
export function computePositionSize(plan, portfolioSize, riskPct) {
  if (!plan || plan.action !== 'buy') return null
  if (!plan.risk_per_share || plan.risk_per_share <= 0) return null

  const maxRiskDollars = portfolioSize * (riskPct / 100)
  const shares = Math.floor(maxRiskDollars / plan.risk_per_share)
  if (shares <= 0) return null

  const entryPrice = (plan.entry_low + plan.entry_high) / 2
  const capitalUsed = shares * entryPrice
  const totalRisk = shares * plan.risk_per_share
  const totalReward1 = shares * plan.reward_1_per_share
  const totalReward2 = shares * plan.reward_2_per_share

  return {
    shares,
    capitalUsed: Math.round(capitalUsed),
    totalRisk: Math.round(totalRisk),
    totalReward1: Math.round(totalReward1),
    totalReward2: Math.round(totalReward2),
    riskOfPortfolio: ((totalRisk / portfolioSize) * 100).toFixed(2),
    capitalOfPortfolio: ((capitalUsed / portfolioSize) * 100).toFixed(1),
  }
}
