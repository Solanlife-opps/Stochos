import { useState } from 'react'
import { Settings as SettingsIcon, DollarSign, Shield, Globe, Bell, Link2, ExternalLink, AlertCircle } from 'lucide-react'
import { useMarket } from '../MarketContext'
import { useAuth } from '../AuthContext'
import { useTradeSettings } from '../TradeSettingsContext'

function cur(market) { return market === 'nse' ? '₹' : '$' }

function SectionCard({ icon: Icon, title, desc, children }) {
  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <div className="settings-section-icon"><Icon size={16} /></div>
        <div>
          <h3 className="settings-section-title">{title}</h3>
          {desc && <p className="settings-section-desc">{desc}</p>}
        </div>
      </div>
      <div className="settings-section-body">{children}</div>
    </div>
  )
}

export default function Settings() {
  const { user } = useAuth()
  const { market, setMarket, isNse } = useMarket()
  const sym = cur(market)
  const { portfolio, riskPct, update } = useTradeSettings(market)

  const [p, setP] = useState(portfolio)
  const [r, setR] = useState(riskPct)
  const [saved, setSaved] = useState(false)

  function saveTradeSettings() {
    update({ portfolio: Number(p) || portfolio, riskPct: Number(r) || riskPct })
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  return (
    <>
      <div className="page-header">
        <h2><SettingsIcon size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />Settings</h2>
      </div>

      <div className="page-body settings-body">
        {/* Account */}
        <SectionCard icon={Globe} title="Account" desc="Signed in with Google">
          <div className="settings-account">
            {user?.photoURL && <img src={user.photoURL} alt="" className="settings-avatar" referrerPolicy="no-referrer" />}
            <div>
              <div className="settings-account-name">{user?.displayName || 'User'}</div>
              <div className="settings-account-email">{user?.email}</div>
            </div>
          </div>
        </SectionCard>

        {/* Market */}
        <SectionCard icon={Globe} title="Default Market" desc="Which market to show by default when you open the app">
          <div className="settings-market-toggle">
            <button
              className={`btn ${!isNse ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setMarket('us')}
            >
              🇺🇸 US Market
            </button>
            <button
              className={`btn ${isNse ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setMarket('nse')}
            >
              🇮🇳 India (NSE)
            </button>
          </div>
        </SectionCard>

        {/* Trading Capital */}
        <SectionCard icon={DollarSign} title="Trading Capital" desc={`Used to calculate position sizes on every trade idea (${isNse ? 'India' : 'US'})`}>
          <div className="settings-trade-grid">
            <div className="settings-input-row">
              <label>Portfolio size ({sym})</label>
              <input
                type="number"
                className="control-input"
                value={p}
                onChange={e => setP(e.target.value)}
              />
              <span className="settings-hint">Your total trading capital</span>
            </div>
            <div className="settings-input-row">
              <label>Risk per trade (%)</label>
              <input
                type="number"
                step="0.25"
                min="0.25"
                max="5"
                className="control-input"
                value={r}
                onChange={e => setR(e.target.value)}
              />
              <span className="settings-hint">Standard: 0.5–2%</span>
            </div>
            <div className="settings-preview">
              With <strong>{sym}{Number(p).toLocaleString()}</strong> at <strong>{r}%</strong> risk
              = max <strong>{sym}{(Number(p) * Number(r) / 100).toLocaleString()}</strong> per trade
            </div>
            <button className="btn btn-primary" onClick={saveTradeSettings}>
              {saved ? '✓ Saved' : 'Save'}
            </button>
          </div>
        </SectionCard>

        {/* Risk Tolerance */}
        <SectionCard icon={Shield} title="Risk Tolerance" desc="Coming soon — affects which trade ideas you see first">
          <div className="settings-risk-tolerance">
            <button className="btn btn-outline" disabled>Conservative</button>
            <button className="btn btn-primary" disabled>Balanced</button>
            <button className="btn btn-outline" disabled>Aggressive</button>
          </div>
        </SectionCard>

        {/* Notifications */}
        <SectionCard icon={Bell} title="Notifications" desc="Coming soon — get alerts for A+ setups and earnings on positions you hold">
          <div className="settings-coming-soon">
            <AlertCircle size={14} />
            <span>Email and push notifications will be available in the next update.</span>
          </div>
        </SectionCard>

        {/* Broker */}
        <SectionCard icon={Link2} title="Broker Connection" desc="Coming soon — connect IBKR or Zerodha to execute trades with one tap">
          <div className="settings-coming-soon">
            <AlertCircle size={14} />
            <span>For now, take trades manually in your broker. We don't touch your money — we just suggest what to trade.</span>
          </div>
        </SectionCard>

        {/* About */}
        <SectionCard icon={ExternalLink} title="About">
          <div className="settings-about">
            <p><strong>Stochos</strong> · v2.0 — <em>Trade with intent.</em></p>
            <p className="settings-disclaimer">
              <strong>Stochos</strong> (Greek: στόχος — target, aim) is an analysis and education tool, not a broker.
              We don't touch your money. We don't guarantee outcomes. Markets are stochastic — you can lose money.
              Every trade idea is research, not advice. Always verify with your own analysis before risking capital.
            </p>
          </div>
        </SectionCard>

        {/* Data quality + honest disclosures */}
        <SectionCard icon={AlertCircle} title="Data &amp; Methodology">
          <div className="settings-about">
            <p className="settings-disclaimer" style={{ fontStyle: 'normal' }}>
              <strong>Price data is delayed by 15-20 minutes</strong> (sourced from Yahoo Finance).
              Not suitable for active day trading. Use trade plans as research starting points,
              then verify levels against real-time quotes in your broker before executing.
            </p>
            <p className="settings-disclaimer" style={{ fontStyle: 'normal', marginTop: 10 }}>
              <strong>The scanners use standard technical heuristics</strong> (RSI extremes, moving-average crossovers,
              52-week range position, ATR-based volatility, fundamental filters). These are documented techniques,
              not proprietary alpha. The differentiation is the AI layer that contextualizes ideas to your
              account and learning history — not the underlying signals themselves.
            </p>
            <p className="settings-disclaimer" style={{ fontStyle: 'normal', marginTop: 10 }}>
              <strong>We do not claim a specific win rate.</strong> Historical performance does not predict future
              results. Your personal win rate, shown in My Trades, is the only number that matters once you've
              taken enough trades for it to be statistically meaningful (rule of thumb: 30+).
            </p>
          </div>
        </SectionCard>
      </div>
    </>
  )
}
