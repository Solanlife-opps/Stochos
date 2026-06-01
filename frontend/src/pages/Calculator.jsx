import { useState, useEffect, useRef } from 'react'
import {
  Calculator as CalcIcon, Search, Sparkles, Loader2, TrendingUp,
  Shield, Zap, Target, AlertCircle, Trophy, Award,
} from 'lucide-react'
import { useMarket } from '../MarketContext'
import { API_BASE } from '../config'

function cur(market) { return market === 'nse' ? '₹' : '$' }
function fmt(n, sym, decimals = 2) {
  if (n == null) return '—'
  return `${sym}${Number(n).toLocaleString(undefined, { maximumFractionDigits: decimals })}`
}

const RISK_PROFILES = [
  {
    id: 'conservative',
    label: 'Conservative',
    icon: Shield,
    color: '#4ade80',
    desc: 'Far OTM (5-15%) · High probability · Smaller premium',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    icon: Target,
    color: '#60a5fa',
    desc: 'Moderate OTM (2-6%) · ~70% probability · Steady premium',
  },
  {
    id: 'aggressive',
    label: 'Aggressive',
    icon: Zap,
    color: '#f97316',
    desc: 'Near ATM (0-2%) · Lower probability · Fat premium',
  },
]

const TIMEFRAMES = [
  { id: 'weekly', label: 'Weekly', desc: '3-10 days' },
  { id: 'monthly', label: 'Monthly', desc: '20-45 days' },
  { id: 'any', label: 'Any', desc: '3-60 days' },
]

function ScoreBadge({ score }) {
  const color = score >= 80 ? '#4ade80' : score >= 60 ? '#fbbf24' : '#f87171'
  return (
    <span className="calc-score" style={{ color, borderColor: color + '50', background: color + '15' }}>
      {score.toFixed(0)}
    </span>
  )
}

function BestPickCard({ option, sym, ticker, currentPrice, aiReasoning, aiLoading }) {
  if (!option) return null
  return (
    <div className="calc-best-pick">
      <div className="calc-best-pick-header">
        <div className="calc-best-pick-trophy">
          <Trophy size={18} />
          <span>AI's Top Pick</span>
        </div>
        <ScoreBadge score={option.ai_score} />
      </div>

      <div className="calc-best-pick-trade">
        <div className="calc-best-pick-line1">
          Sell <strong>{ticker}</strong> {fmt(option.strike, sym)} call · <strong>{option.dte} DTE</strong>
        </div>
        <div className="calc-best-pick-line2">
          Collect <strong>{fmt(option.premium, sym)}/share</strong> ({fmt(option.premium_total, sym)} per contract)
        </div>
      </div>

      <div className="calc-best-pick-stats">
        <div className="calc-stat">
          <span className="calc-stat-label">Static Return</span>
          <span className="calc-stat-val pos">+{option.static_return_pct}%</span>
        </div>
        <div className="calc-stat">
          <span className="calc-stat-label">Annualized</span>
          <span className="calc-stat-val pos">+{option.annualized_return_pct}%</span>
        </div>
        <div className="calc-stat">
          <span className="calc-stat-label">Probability</span>
          <span className="calc-stat-val pos">{option.probability_of_profit}%</span>
        </div>
        <div className="calc-stat">
          <span className="calc-stat-label">If Called</span>
          <span className="calc-stat-val pos">+{option.if_called_return_pct}%</span>
        </div>
        <div className="calc-stat">
          <span className="calc-stat-label">Breakeven</span>
          <span className="calc-stat-val">{fmt(option.breakeven, sym)}</span>
        </div>
        <div className="calc-stat">
          <span className="calc-stat-label">Protection</span>
          <span className="calc-stat-val">{option.downside_protection_pct}%</span>
        </div>
      </div>

      <div className="calc-ai-reasoning">
        <div className="calc-ai-reasoning-header">
          <Sparkles size={14} />
          <span>Why this is the best pick</span>
        </div>
        <div className="calc-ai-reasoning-body">
          {aiLoading && !aiReasoning ? (
            <span className="calc-ai-loading">
              <Loader2 size={12} className="spinner-inline" /> Grok is analyzing the candidates...
            </span>
          ) : aiReasoning ? (
            <p>{aiReasoning}<span className={aiLoading ? 'calc-cursor' : ''} /></p>
          ) : (
            <span className="calc-ai-loading">Click "Calculate" to get an AI explanation.</span>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Calculator() {
  const { market } = useMarket()
  const sym = cur(market)

  const [ticker, setTicker] = useState(market === 'nse' ? 'RELIANCE' : 'AAPL')
  const [riskProfile, setRiskProfile] = useState('balanced')
  const [timeframe, setTimeframe] = useState('monthly')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [aiReasoning, setAiReasoning] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const abortRef = useRef(null)

  // Reset default ticker when market changes
  useEffect(() => {
    setTicker(market === 'nse' ? 'RELIANCE' : 'AAPL')
    setResult(null)
    setAiReasoning('')
    setError(null)
  }, [market])

  async function streamAiReasoning(payload) {
    setAiReasoning('')
    setAiLoading(true)

    try {
      const controller = new AbortController()
      abortRef.current = controller

      const res = await fetch(`${API_BASE}/calculator/covered-call/ai-reasoning`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })

      if (!res.ok) throw new Error(`AI error ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let fullText = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const json = line.slice(6).trim()
          if (!json) continue
          try {
            const data = JSON.parse(json)
            if (data.type === 'content') {
              fullText += data.text
              setAiReasoning(fullText)
            }
          } catch {}
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('AI streaming error:', err)
      }
    } finally {
      setAiLoading(false)
      abortRef.current = null
    }
  }

  async function handleCalculate() {
    if (!ticker.trim()) return
    setLoading(true)
    setError(null)
    setResult(null)
    setAiReasoning('')

    const payload = {
      ticker: ticker.trim().toUpperCase(),
      market,
      risk_profile: riskProfile,
      timeframe,
    }

    try {
      const res = await fetch(`${API_BASE}/calculator/covered-call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.detail || `Calculator error: ${res.status}`)
      }
      const data = await res.json()
      setResult(data)
      // Kick off AI reasoning streaming
      streamAiReasoning(payload)
    } catch (err) {
      setError(err.message || 'Could not run calculator')
    } finally {
      setLoading(false)
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter') handleCalculate()
  }

  return (
    <>
      <div className="page-header">
        <h2><CalcIcon size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />Covered Call Calculator</h2>
      </div>

      <div className="page-body">
        {/* Input panel */}
        <div className="calc-input-card">
          <div className="calc-input-row">
            <div className="calc-field">
              <label>Stock Symbol</label>
              <div className="calc-ticker-wrap">
                <input
                  type="text"
                  className="control-input"
                  value={ticker}
                  onChange={e => setTicker(e.target.value.toUpperCase())}
                  onKeyDown={handleKeyDown}
                  placeholder={market === 'nse' ? 'RELIANCE' : 'AAPL'}
                />
              </div>
              <span className="calc-field-hint">Stock you own or want to own</span>
            </div>

            <div className="calc-field">
              <label>Risk Profile</label>
              <div className="calc-radio-group">
                {RISK_PROFILES.map(rp => {
                  const Icon = rp.icon
                  const active = riskProfile === rp.id
                  return (
                    <button
                      key={rp.id}
                      className={`calc-radio-btn ${active ? 'active' : ''}`}
                      onClick={() => setRiskProfile(rp.id)}
                      style={active ? { borderColor: rp.color, background: rp.color + '15' } : {}}
                    >
                      <Icon size={14} color={active ? rp.color : undefined} />
                      <span style={{ color: active ? rp.color : undefined }}>{rp.label}</span>
                    </button>
                  )
                })}
              </div>
              <span className="calc-field-hint">
                {RISK_PROFILES.find(rp => rp.id === riskProfile)?.desc}
              </span>
            </div>

            <div className="calc-field">
              <label>Timeframe</label>
              <div className="calc-radio-group">
                {TIMEFRAMES.map(tf => (
                  <button
                    key={tf.id}
                    className={`calc-radio-btn ${timeframe === tf.id ? 'active' : ''}`}
                    onClick={() => setTimeframe(tf.id)}
                  >
                    <span>{tf.label}</span>
                  </button>
                ))}
              </div>
              <span className="calc-field-hint">
                {TIMEFRAMES.find(t => t.id === timeframe)?.desc}
              </span>
            </div>
          </div>

          <button className="btn btn-primary calc-calculate-btn" onClick={handleCalculate} disabled={loading}>
            {loading ? <><Loader2 size={14} className="spinner-inline" /> Calculating...</> : <><Sparkles size={14} /> Calculate Income</>}
          </button>
        </div>

        {error && (
          <div className="agent-error" style={{ marginTop: 16 }}>
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        {/* Results */}
        {result && result.options.length > 0 && (
          <>
            {/* Current price banner */}
            <div className="calc-price-banner">
              <strong>{result.ticker}</strong> trading at <strong>{fmt(result.current_price, sym)}</strong>
              <span style={{ color: 'var(--text-secondary)' }}>
                · Showing top {result.options.length} {result.risk_profile} {result.timeframe} covered calls
              </span>
            </div>

            {/* Warnings (earnings, trend, dividend) */}
            {result.warnings && result.warnings.length > 0 && (
              <div className="calc-warnings">
                {result.warnings.map((w, i) => (
                  <div key={i} className="calc-warning">{w}</div>
                ))}
              </div>
            )}

            {/* Best Pick */}
            <BestPickCard
              option={result.options[result.best_pick_index]}
              sym={sym}
              ticker={result.ticker}
              currentPrice={result.current_price}
              aiReasoning={aiReasoning}
              aiLoading={aiLoading}
            />

            {/* Comparison table */}
            <div className="calc-comparison">
              <h3 className="calc-section-title">All Options Compared</h3>
              <div className="calc-table-wrap">
                <table className="calc-table">
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Strike</th>
                      <th>DTE</th>
                      <th>Premium</th>
                      <th title="If stock unchanged: just keep premium">Static Return</th>
                      <th title="If stock gets called away at strike">If Called</th>
                      <th>Annualized</th>
                      <th title="% chance you keep full premium">P(Profit)</th>
                      <th title="% stock can fall before you lose money">Protection</th>
                      <th>Breakeven</th>
                      <th>OTM</th>
                      <th>AI Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.options.map((o, i) => (
                      <tr key={i} className={o.recommendation === 'best_pick' ? 'calc-row-best' : ''}>
                        <td className="calc-rank">
                          {o.recommendation === 'best_pick' && <Award size={14} color="#fbbf24" />}
                          {i + 1}
                        </td>
                        <td className="mono"><strong>{fmt(o.strike, sym)}</strong></td>
                        <td className="mono">{o.dte}d</td>
                        <td className="mono">{fmt(o.premium, sym)}</td>
                        <td className="mono pos">+{o.static_return_pct}%</td>
                        <td className="mono pos">+{o.if_called_return_pct}%</td>
                        <td className="mono pos">+{o.annualized_return_pct}%</td>
                        <td className="mono">{o.probability_of_profit}%</td>
                        <td className="mono">{o.downside_protection_pct}%</td>
                        <td className="mono">{fmt(o.breakeven, sym)}</td>
                        <td className="mono">{o.otm_pct}%</td>
                        <td className="mono"><ScoreBadge score={o.ai_score} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {!result && !loading && !error && (
          <div className="calc-welcome">
            <CalcIcon size={42} strokeWidth={1.5} />
            <h3>What's the best covered call for your stock?</h3>
            <p>
              Enter a ticker, pick your risk profile, and we'll show you the top covered call
              opportunities — ranked by an AI that compares probability, yield, and downside protection
              for your specific goal.
            </p>
            <p className="calc-welcome-disclaimer">
              Analysis and education only. Not financial advice.
            </p>
          </div>
        )}
      </div>
    </>
  )
}
