import { useState, useEffect } from 'react'
import {
  Sparkles, Target, Shield, Zap, DollarSign, Globe, ArrowRight, ArrowLeft,
  CheckCircle2, TrendingUp, BookOpen,
} from 'lucide-react'
import { useAuth } from '../AuthContext'
import { useMarket } from '../MarketContext'
import { useTradeSettings } from '../TradeSettingsContext'
import StochosLogo from '../components/StochosLogo'
import { doc, setDoc, getDoc } from 'firebase/firestore'
import { db } from '../firebase'

const GOALS = [
  {
    id: 'income',
    label: 'Income',
    icon: DollarSign,
    color: '#fbbf24',
    desc: 'Sell premium on stocks I own (covered calls)',
    primary: 'You\'ll see covered call ideas + AI-ranked picker first.',
  },
  {
    id: 'growth',
    label: 'Growth',
    icon: TrendingUp,
    color: '#4ade80',
    desc: 'Swing and position trades that compound',
    primary: 'You\'ll see swing trade setups + trend pullbacks first.',
  },
  {
    id: 'both',
    label: 'Both',
    icon: Sparkles,
    color: '#a78bfa',
    desc: 'Mix income and growth strategies',
    primary: 'You\'ll see the highest-conviction setup from any strategy.',
  },
  {
    id: 'exploring',
    label: 'Just exploring',
    icon: BookOpen,
    color: '#60a5fa',
    desc: 'Learning before I commit real capital',
    primary: 'Start with paper-trading mode. We\'ll teach you the system.',
  },
]

const RISK_PROFILES = [
  {
    id: 'conservative',
    label: 'Conservative',
    icon: Shield,
    color: '#4ade80',
    desc: '0.5% risk per trade · ~80%+ win rate setups',
    detail: 'Smaller wins, fewer losses. Steady compounding.',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    icon: Target,
    color: '#60a5fa',
    desc: '1% risk per trade · ~65-75% win rate',
    detail: 'Industry standard. Good balance of frequency and quality.',
  },
  {
    id: 'aggressive',
    label: 'Aggressive',
    icon: Zap,
    color: '#f97316',
    desc: '2% risk per trade · ~50-60% win rate, bigger upside',
    detail: 'Fewer but larger wins. Requires emotional discipline.',
  },
]

function ProgressDots({ step, total }) {
  return (
    <div className="onb-progress">
      {Array.from({ length: total }, (_, i) => (
        <div key={i} className={`onb-progress-dot ${i + 1 <= step ? 'active' : ''}`} />
      ))}
    </div>
  )
}

function StepShell({ step, total, eyebrow, title, sub, children, primary, secondary }) {
  return (
    <div className="onb-step">
      <ProgressDots step={step} total={total} />
      {eyebrow && <div className="onb-eyebrow">{eyebrow}</div>}
      <h2 className="onb-title">{title}</h2>
      {sub && <p className="onb-sub">{sub}</p>}
      <div className="onb-body">{children}</div>
      <div className="onb-actions">
        {secondary}
        {primary}
      </div>
    </div>
  )
}

export default function Onboarding({ onComplete }) {
  const { user } = useAuth()
  const { market, setMarket } = useMarket()
  const { update: updateTradeSettings } = useTradeSettings(market)

  const [step, setStep] = useState(1)
  const [goal, setGoal] = useState(null)
  const [risk, setRisk] = useState(null)
  const [capital, setCapital] = useState(market === 'nse' ? 500000 : 100000)
  const [pickedMarket, setPickedMarket] = useState(market)
  const [saving, setSaving] = useState(false)

  // Sync capital default when market picker changes
  useEffect(() => {
    setCapital(pickedMarket === 'nse' ? 500000 : 100000)
  }, [pickedMarket])

  const total = 5

  function next() { setStep(s => Math.min(total, s + 1)) }
  function back() { setStep(s => Math.max(1, s - 1)) }

  async function finish() {
    if (!user) return
    setSaving(true)
    try {
      // Apply settings
      setMarket(pickedMarket)
      const riskPct = risk === 'conservative' ? 0.5 : risk === 'aggressive' ? 2 : 1
      updateTradeSettings({ portfolio: Number(capital), riskPct })

      // Save profile + onboarded flag to Firestore
      await setDoc(doc(db, 'users', user.uid), {
        profile: {
          goal,
          risk,
          capital: Number(capital),
          market: pickedMarket,
          risk_pct: riskPct,
        },
        onboarded_at: new Date().toISOString(),
      }, { merge: true })

      onComplete?.()
    } catch (e) {
      console.error('Onboarding save failed:', e)
      onComplete?.()  // still proceed — don't trap the user
    } finally {
      setSaving(false)
    }
  }

  const sym = pickedMarket === 'nse' ? '₹' : '$'
  const userName = user?.displayName?.split(' ')[0] || 'there'

  return (
    <div className="onb-page">
      <div className="onb-card">
        <div className="onb-brand">
          <StochosLogo size={28} color="white" accentColor="#fbbf24" />
          <span className="brand-wordmark">Stochos</span>
        </div>

        {/* ── Step 1: Welcome ── */}
        {step === 1 && (
          <StepShell
            step={1} total={total}
            eyebrow="WELCOME"
            title={`Hi ${userName} — let's set you up in 60 seconds`}
            sub="Four quick questions so every brief, every trade idea, and every coach lesson is tailored to you. We won't pretend to predict the future — Stochos is a research and education tool, not a fortune teller."
            primary={
              <button className="btn btn-primary onb-primary-btn" onClick={next}>
                Get started <ArrowRight size={14} />
              </button>
            }
          >
            <div className="onb-welcome-grid">
              <div className="onb-feature">
                <Sparkles size={20} />
                <div><strong>AI Morning Brief</strong><span>Personalized to your goal + portfolio</span></div>
              </div>
              <div className="onb-feature">
                <Target size={20} />
                <div><strong>Structured Trade Plans</strong><span>Entry · stop · targets · share count</span></div>
              </div>
              <div className="onb-feature">
                <BookOpen size={20} />
                <div><strong>Smart Journal</strong><span>Live P&L · equity curve · win rate by strategy</span></div>
              </div>
              <div className="onb-feature">
                <CheckCircle2 size={20} />
                <div><strong>A Coach That Learns</strong><span>Every closed trade improves the next one</span></div>
              </div>
            </div>
          </StepShell>
        )}

        {/* ── Step 2: Goal ── */}
        {step === 2 && (
          <StepShell
            step={2} total={total}
            eyebrow="YOUR GOAL"
            title="What are you trading for?"
            sub="This determines which strategies you see first."
            primary={
              <button className="btn btn-primary onb-primary-btn" onClick={next} disabled={!goal}>
                Continue <ArrowRight size={14} />
              </button>
            }
            secondary={
              <button className="btn btn-outline onb-secondary-btn" onClick={back}>
                <ArrowLeft size={14} /> Back
              </button>
            }
          >
            <div className="onb-options">
              {GOALS.map(g => {
                const Icon = g.icon
                const active = goal === g.id
                return (
                  <button
                    key={g.id}
                    className={`onb-option ${active ? 'active' : ''}`}
                    onClick={() => setGoal(g.id)}
                    style={active ? { borderColor: g.color, background: g.color + '10' } : {}}
                  >
                    <div className="onb-option-icon" style={{ background: g.color + '18', color: g.color }}>
                      <Icon size={18} />
                    </div>
                    <div className="onb-option-body">
                      <div className="onb-option-label">{g.label}</div>
                      <div className="onb-option-desc">{g.desc}</div>
                      {active && <div className="onb-option-primary">{g.primary}</div>}
                    </div>
                  </button>
                )
              })}
            </div>
          </StepShell>
        )}

        {/* ── Step 3: Risk profile ── */}
        {step === 3 && (
          <StepShell
            step={3} total={total}
            eyebrow="RISK PROFILE"
            title="How aggressive do you want to be?"
            sub="This sets your default risk-per-trade. You can change it later in Settings."
            primary={
              <button className="btn btn-primary onb-primary-btn" onClick={next} disabled={!risk}>
                Continue <ArrowRight size={14} />
              </button>
            }
            secondary={
              <button className="btn btn-outline onb-secondary-btn" onClick={back}>
                <ArrowLeft size={14} /> Back
              </button>
            }
          >
            <div className="onb-options">
              {RISK_PROFILES.map(r => {
                const Icon = r.icon
                const active = risk === r.id
                return (
                  <button
                    key={r.id}
                    className={`onb-option ${active ? 'active' : ''}`}
                    onClick={() => setRisk(r.id)}
                    style={active ? { borderColor: r.color, background: r.color + '10' } : {}}
                  >
                    <div className="onb-option-icon" style={{ background: r.color + '18', color: r.color }}>
                      <Icon size={18} />
                    </div>
                    <div className="onb-option-body">
                      <div className="onb-option-label">{r.label}</div>
                      <div className="onb-option-desc">{r.desc}</div>
                      {active && <div className="onb-option-primary">{r.detail}</div>}
                    </div>
                  </button>
                )
              })}
            </div>
          </StepShell>
        )}

        {/* ── Step 4: Capital + Market ── */}
        {step === 4 && (
          <StepShell
            step={4} total={total}
            eyebrow="YOUR CAPITAL"
            title="How much are you trading with?"
            sub="We'll use this to calculate exact share counts on every trade idea — nothing is shared or stored beyond your account."
            primary={
              <button className="btn btn-primary onb-primary-btn" onClick={next} disabled={!capital || capital < 1000}>
                Continue <ArrowRight size={14} />
              </button>
            }
            secondary={
              <button className="btn btn-outline onb-secondary-btn" onClick={back}>
                <ArrowLeft size={14} /> Back
              </button>
            }
          >
            <div className="onb-market-toggle">
              <button
                className={`onb-market-btn ${pickedMarket === 'us' ? 'active' : ''}`}
                onClick={() => setPickedMarket('us')}
              >
                <Globe size={14} /> US Market
              </button>
              <button
                className={`onb-market-btn ${pickedMarket === 'nse' ? 'active' : ''}`}
                onClick={() => setPickedMarket('nse')}
              >
                <Globe size={14} /> India (NSE)
              </button>
            </div>

            <div className="onb-capital-input">
              <span className="onb-capital-sym">{sym}</span>
              <input
                type="number"
                value={capital}
                onChange={e => setCapital(Number(e.target.value) || 0)}
                placeholder={pickedMarket === 'nse' ? '500000' : '100000'}
                autoFocus
              />
            </div>

            <div className="onb-capital-hint">
              {risk && (
                <>
                  At <strong>{risk === 'conservative' ? '0.5' : risk === 'aggressive' ? '2' : '1'}%</strong> risk
                  per trade, you'll risk max{' '}
                  <strong>
                    {sym}{(capital * (risk === 'conservative' ? 0.5 : risk === 'aggressive' ? 2 : 1) / 100).toLocaleString()}
                  </strong>{' '}
                  on any single trade.
                </>
              )}
            </div>
          </StepShell>
        )}

        {/* ── Step 5: Confirm + first trade ── */}
        {step === 5 && (
          <StepShell
            step={5} total={total}
            eyebrow="YOU'RE READY"
            title="Here's how Stochos is configured for you"
            sub="Hit 'Open my brief' to see today's market and your first trade idea — tailored to these answers."
            primary={
              <button className="btn btn-primary onb-primary-btn" onClick={finish} disabled={saving}>
                {saving ? 'Setting up...' : 'Open my brief'} <ArrowRight size={14} />
              </button>
            }
            secondary={
              <button className="btn btn-outline onb-secondary-btn" onClick={back}>
                <ArrowLeft size={14} /> Back
              </button>
            }
          >
            <div className="onb-summary">
              <div className="onb-summary-row">
                <span className="onb-summary-label">Goal</span>
                <span className="onb-summary-value">{GOALS.find(g => g.id === goal)?.label || 'Not set'}</span>
              </div>
              <div className="onb-summary-row">
                <span className="onb-summary-label">Risk profile</span>
                <span className="onb-summary-value">{RISK_PROFILES.find(r => r.id === risk)?.label || 'Not set'}</span>
              </div>
              <div className="onb-summary-row">
                <span className="onb-summary-label">Market</span>
                <span className="onb-summary-value">{pickedMarket === 'nse' ? 'India (NSE)' : 'US Market'}</span>
              </div>
              <div className="onb-summary-row">
                <span className="onb-summary-label">Trading capital</span>
                <span className="onb-summary-value">{sym}{Number(capital).toLocaleString()}</span>
              </div>
              <div className="onb-summary-row">
                <span className="onb-summary-label">Risk per trade</span>
                <span className="onb-summary-value">
                  {risk === 'conservative' ? '0.5%' : risk === 'aggressive' ? '2%' : '1%'}
                  ({sym}{(capital * (risk === 'conservative' ? 0.5 : risk === 'aggressive' ? 2 : 1) / 100).toLocaleString()} max per trade)
                </span>
              </div>
            </div>

            <div className="onb-finish-note">
              <Sparkles size={14} />
              <span>
                Your first morning brief is already loaded with this profile. Take or skip the idea —
                everything you do from here teaches the AI coach about your style.
              </span>
            </div>
          </StepShell>
        )}
      </div>
    </div>
  )
}

/**
 * Hook to detect if the current user has completed onboarding.
 * Returns { loading, onboarded } so the app can show Onboarding for new users.
 */
export function useOnboardingStatus() {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [onboarded, setOnboarded] = useState(true)

  useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const snap = await getDoc(doc(db, 'users', user.uid))
        if (cancelled) return
        const data = snap.data()
        setOnboarded(!!data?.onboarded_at)
      } catch (e) {
        // If we can't read, assume onboarded (fail open) to avoid trapping
        setOnboarded(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [user])

  return { loading, onboarded, setOnboarded }
}
