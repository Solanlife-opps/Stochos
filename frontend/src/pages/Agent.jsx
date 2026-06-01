import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  Send, Bot, User, Loader2, Sparkles, RotateCcw, AlertCircle,
  TrendingUp, Zap, Shield, BookOpen, Target, BarChart3,
  Briefcase, Search, MessageSquarePlus, RefreshCw, ChevronRight,
} from 'lucide-react'
import { API_BASE } from '../config'
import { useMarket } from '../MarketContext'
import { useAuth } from '../AuthContext'
import { useNav } from '../App'
import { listTrades, computeStats } from '../journalStore'

// ─── Markdown renderer (handles bold, headers, bullets, code) ───
function renderMarkdown(text) {
  if (!text) return null
  return text.split('\n').map((line, i) => {
    if (line.match(/^#{1,3}\s/)) {
      const text = line.replace(/^#{1,3}\s+\d*\.?\s*/, '')
      return <h4 key={i} className="agent-msg-heading">{text}</h4>
    }
    if (line.match(/^---+$/)) return <hr key={i} className="agent-msg-hr" />
    if (line.match(/^\s*[-*]\s/)) {
      const content = line.replace(/^\s*[-*]\s/, '')
      return <li key={i} className="agent-msg-bullet">{renderInline(content)}</li>
    }
    if (line.match(/^\s*\d+\.\s/)) {
      const content = line.replace(/^\s*\d+\.\s/, '')
      return <li key={i} className="agent-msg-numbered">{renderInline(content)}</li>
    }
    if (!line.trim()) return <br key={i} />
    return <p key={i}>{renderInline(line)}</p>
  })
}

function renderInline(text) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, j) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={j}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={j} className="agent-inline-code">{part.slice(1, -1)}</code>
    }
    return part
  })
}

function MessageBubble({ message }) {
  const isUser = message.role === 'user'
  return (
    <div className={`agent-msg ${isUser ? 'agent-msg-user' : 'agent-msg-assistant'}`}>
      <div className="agent-msg-avatar">
        {isUser ? <User size={16} /> : <Bot size={16} />}
      </div>
      <div className="agent-msg-content">
        {renderMarkdown(message.content)}
        {message.isStreaming && <span className="agent-cursor" />}
      </div>
    </div>
  )
}

// ─── Compact context bar: shows what AI has access to ───
function AIContextBar({ signals, journalStats, regime, onRefresh, refreshing }) {
  const bits = []
  if (signals?.length > 0) bits.push(`${signals.length} scanner signal${signals.length === 1 ? '' : 's'}`)
  if (journalStats?.open_trades > 0) bits.push(`${journalStats.open_trades} open trade${journalStats.open_trades === 1 ? '' : 's'}`)
  if (journalStats?.total_trades > 0) {
    bits.push(`${journalStats.total_trades} closed · ${journalStats.win_rate}% win rate`)
  }
  if (regime?.label) bits.push(`Market: ${regime.label}`)

  if (bits.length === 0) return null
  return (
    <div className="agent-context-bar-v2">
      <Sparkles size={12} />
      <span className="agent-context-label">AI has live context:</span>
      <span className="agent-context-bits">{bits.join(' · ')}</span>
      <button className="agent-context-refresh" onClick={onRefresh} disabled={refreshing} title="Refresh context">
        <RefreshCw size={11} className={refreshing ? 'spinner-inline' : ''} />
      </button>
    </div>
  )
}

// ─── Build personalized quick actions based on user's state ───
function buildQuickActions({ isNse, journalStats, openTrades, market }) {
  const capital = isNse ? '₹5 lakh' : '$10K'
  const marketLabel = isNse ? 'Indian (NSE)' : 'US'
  const sym = isNse ? '₹' : '$'

  const actions = []

  // Always: market context
  actions.push({
    icon: TrendingUp,
    label: "What's the market doing?",
    sub: 'Regime · risk · setups',
    color: '#34d399',
    prompt: `Give me a sharp 4-sentence read on the ${marketLabel} market right now. What's the regime, what should I be doing (aggressive/defensive), and what kind of setups should I focus on today? Be opinionated, not balanced — tell me what YOU would do.`,
  })

  // Always: today's best
  actions.push({
    icon: Target,
    label: "Today's best trade",
    sub: 'One A+ setup with thesis',
    color: '#fbbf24',
    prompt: `From the live ${marketLabel} screener signals, pick the SINGLE highest-conviction A+ setup right now. Give me: ticker, the thesis in one sentence, key levels (entry/stop/target), what would make you wrong, and the pre-mortem. Be ruthless — if nothing is A+, say so and recommend cash.`,
  })

  // If has open trades: review them
  if (openTrades && openTrades.length > 0) {
    actions.push({
      icon: Briefcase,
      label: 'Review my open positions',
      sub: `${openTrades.length} active trade${openTrades.length === 1 ? '' : 's'} to check`,
      color: '#60a5fa',
      prompt: `I have ${openTrades.length} open position${openTrades.length === 1 ? '' : 's'}: ${openTrades.map(t => `${t.ticker} (entry ${sym}${t.entry_price}, stop ${sym}${t.stop_loss}, target ${sym}${t.target_2 || t.target_1})`).join('; ')}. Review each — is the original thesis still intact? Should I trim, hold, or exit? Be specific.`,
    })
  }

  // If has closed trades: lessons
  if (journalStats?.total_trades >= 2) {
    actions.push({
      icon: BookOpen,
      label: 'What did I learn?',
      sub: `From my last ${Math.min(journalStats.total_trades, 5)} closed trades`,
      color: '#f472b6',
      prompt: `Look at my journal: ${journalStats.total_trades} closed trades, ${journalStats.win_rate}% win rate, total P&L ${sym}${journalStats.total_pnl}. What pattern do you see in what's working vs not? Be specific — what should I do MORE of and LESS of? Process-focused feedback, not outcome-focused.`,
    })
  } else {
    actions.push({
      icon: BarChart3,
      label: 'Build me an income plan',
      sub: `${capital} for monthly premium`,
      color: '#60a5fa',
      prompt: `Build me a covered-call income plan for ${capital} of ${marketLabel} stock. Pick 3-5 stocks I should own, the strike I should sell against each (target 30-day OTM), expected monthly premium, and total projected annual income. Honest about risks — what could go wrong?`,
    })
  }

  // Always: risk check
  actions.push({
    icon: Shield,
    label: 'Risk check my setups',
    sub: 'Pre-mortem on top signals',
    color: '#4ade80',
    prompt: `Run a risk-focused pre-mortem on the top ${marketLabel} screener signals. For each: (1) what's the failure scenario, (2) what would invalidate the setup, (3) is the reward-to-risk REALLY 2:1+ or am I fooling myself? Flag the ones that look pretty but aren't worth taking.`,
  })

  // Always: learn
  actions.push({
    icon: Sparkles,
    label: 'Teach me something',
    sub: 'One advanced concept using my data',
    color: '#a78bfa',
    prompt: `Pick ONE advanced trading concept that's relevant to my current setup or journal, and teach it to me using my actual data. Examples: probability of profit, position sizing math, mean reversion vs trend regimes, options Greeks. Make it practical — not academic.`,
  })

  return actions
}

// ─── Follow-up suggestion chips after AI response ───
function FollowupChips({ lastUserMsg, lastAiMsg, onPick }) {
  if (!lastAiMsg || !lastAiMsg.content) return null
  // Build context-aware follow-ups by inspecting the last AI message
  const text = (lastAiMsg.content || '').toLowerCase()

  const suggestions = []

  // If AI mentioned a stop/risk → ask about position sizing
  if (text.match(/stop|risk|invalidat/)) {
    suggestions.push("How would I size this for my portfolio?")
  }
  // If AI mentioned a target → ask about alternatives
  if (text.match(/target|upside|profit/)) {
    suggestions.push("What's the worst-case scenario?")
  }
  // If AI mentioned a setup → ask about alternatives
  if (text.match(/setup|pattern|signal|trade/)) {
    suggestions.push("Compare this to other tickers in the same setup")
  }
  // If AI mentioned market regime → ask about strategy
  if (text.match(/regime|bullish|bearish|volatile|trend/)) {
    suggestions.push("What strategies work best in this regime?")
  }
  // Universal fallbacks
  if (suggestions.length < 3) {
    suggestions.push("Why do you believe that?")
  }
  if (suggestions.length < 3) {
    suggestions.push("Show me the math")
  }

  return (
    <div className="agent-followups">
      <span className="agent-followups-label">Follow up:</span>
      {suggestions.slice(0, 3).map((s, i) => (
        <button key={i} className="agent-followup-chip" onClick={() => onPick(s)}>
          {s} <ChevronRight size={11} />
        </button>
      ))}
    </div>
  )
}

// ─── Main Agent component ───
export default function Agent() {
  const { market, isNse } = useMarket()
  const { user } = useAuth()
  const nav = useNav()
  const userName = user?.displayName?.split(' ')[0] || 'there'
  const sym = isNse ? '₹' : '$'

  const [messages, setMessages] = useState(() => {
    try {
      const saved = localStorage.getItem(`stochos_chat_${market}`)
      return saved ? JSON.parse(saved) : []
    } catch { return [] }
  })
  useEffect(() => {
    if (messages.length > 0 && !messages.some(m => m.isStreaming)) {
      try {
        localStorage.setItem(`stochos_chat_${market}`, JSON.stringify(messages.slice(-50)))
      } catch {}
    }
  }, [messages, market])

  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [configured, setConfigured] = useState(null)
  const [error, setError] = useState(null)
  const [signals, setSignals] = useState([])
  const [journalStats, setJournalStats] = useState(null)
  const [openTrades, setOpenTrades] = useState([])
  const [regime, setRegime] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const scrollRef = useRef(null)
  const inputRef = useRef(null)
  const abortRef = useRef(null)
  const navTickerHandled = useRef(false)

  // Check agent status
  useEffect(() => {
    fetch(`${API_BASE}/agent/status`)
      .then(r => r.json())
      .then(data => setConfigured(data.configured))
      .catch(() => setConfigured(false))
  }, [])

  // Pull context for the AI — signals, journal, regime
  const refreshContext = useCallback(async () => {
    setRefreshing(true)
    try {
      const [topRes, trades, reg] = await Promise.all([
        fetch(`${API_BASE}/scan/top?market=${market}&top=10`).then(r => r.json()).catch(() => []),
        listTrades({ market }).catch(() => []),
        fetch(`${API_BASE}/regime?market=${market}`).then(r => r.json()).catch(() => null),
      ])

      if (Array.isArray(topRes) && topRes.length > 0) {
        setSignals(topRes)
      } else {
        // Fall back to market scanner
        const mkt = await fetch(`${API_BASE}/scan/market?market=${market}&top=10`).then(r => r.json()).catch(() => [])
        if (Array.isArray(mkt)) {
          setSignals(mkt.map(s => ({
            ticker: s.ticker,
            signal_strength: s.scan_score >= 70 ? 'strong' : s.scan_score >= 50 ? 'moderate' : 'weak',
            scan_label: s.scan_label,
            price: s.price,
            rsi: s.rsi,
          })))
        }
      }

      setOpenTrades((trades || []).filter(t => t.status === 'open'))
      setJournalStats(computeStats(trades || []))
      setRegime(reg)
    } catch (e) {
      console.error('Context refresh failed:', e)
    }
    setRefreshing(false)
  }, [market])

  useEffect(() => { refreshContext() }, [refreshContext])

  // Auto-scroll
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages])

  // Focus input
  useEffect(() => {
    if (inputRef.current && configured) inputRef.current.focus()
  }, [configured])

  // Build the personalized quick actions
  const quickActions = useMemo(() => buildQuickActions({
    isNse, journalStats, openTrades, market,
  }), [isNse, journalStats, openTrades, market])

  // Handle cross-page navigation (e.g., "Ask AI about CLOV" from Brief)
  useEffect(() => {
    if (nav?.navTicker && !navTickerHandled.current && configured) {
      navTickerHandled.current = true
      const ticker = nav.navTicker
      nav.clearNavTicker()
      sendMessage(`Deep dive on ${ticker} — current price action, what's driving it, key technical levels, the bull case and bear case, and would YOU buy/sell/avoid it today? Use web search if needed.`)
    }
  }, [nav, configured])

  const sendMessage = useCallback(async (text) => {
    if (!text.trim() || isStreaming) return

    const userMsg = { role: 'user', content: text.trim() }
    const newMessages = [...messages, userMsg]
    setMessages(newMessages)
    setInput('')
    setError(null)
    setIsStreaming(true)

    const assistantMsg = { role: 'assistant', content: '', isStreaming: true }
    setMessages([...newMessages, assistantMsg])

    try {
      const controller = new AbortController()
      abortRef.current = controller

      const res = await fetch(`${API_BASE}/agent/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: newMessages.map(m => ({ role: m.role, content: m.content })),
          include_market_data: true,
          market,
        }),
        signal: controller.signal,
      })

      if (!res.ok) throw new Error(`Agent responded with ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let fullText = ''
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const jsonStr = line.slice(6).trim()
          if (!jsonStr) continue
          try {
            const data = JSON.parse(jsonStr)
            if (data.type === 'content') {
              fullText += data.text
              setMessages(prev => {
                const updated = [...prev]
                updated[updated.length - 1] = {
                  role: 'assistant', content: fullText, isStreaming: true,
                }
                return updated
              })
            } else if (data.type === 'error') {
              setError(data.text)
            }
          } catch {}
        }
      }

      setMessages(prev => {
        const updated = [...prev]
        updated[updated.length - 1] = {
          role: 'assistant', content: fullText, isStreaming: false,
        }
        return updated
      })
    } catch (err) {
      if (err.name === 'AbortError') return
      console.error('Agent stream error:', err)
      setError('Failed to get a response. Check your connection and try again.')
      setMessages(prev => prev.filter(m => m.content))
    } finally {
      setIsStreaming(false)
      abortRef.current = null
    }
  }, [messages, isStreaming, market])

  function handleSubmit(e) { e.preventDefault(); sendMessage(input) }
  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input) }
  }
  function handleStop() { abortRef.current?.abort(); setIsStreaming(false) }
  function handleReset() {
    if (isStreaming) handleStop()
    setMessages([])
    localStorage.removeItem(`stochos_chat_${market}`)
    setError(null)
    inputRef.current?.focus()
  }

  // Not configured
  if (configured === false) {
    return (
      <>
        <div className="page-header"><h2>Ask AI</h2></div>
        <div className="page-body">
          <div className="agent-not-configured">
            <Sparkles size={40} strokeWidth={1.5} />
            <h3>Coming Soon</h3>
            <p>The AI trading analyst is being configured. Once ready, you'll be able to ask anything about stocks, get trade plans, and chat with an analyst that reads your journal and the market in real time.</p>
          </div>
        </div>
      </>
    )
  }

  if (configured === null) {
    return (
      <>
        <div className="page-header"><h2>Ask AI</h2></div>
        <div className="page-body">
          <div className="loading"><div className="spinner" /><span>Connecting...</span></div>
        </div>
      </>
    )
  }

  const lastAi = messages.length > 0 && messages[messages.length - 1].role === 'assistant'
    ? messages[messages.length - 1]
    : null
  const lastUser = messages.length >= 2 && messages[messages.length - 2].role === 'user'
    ? messages[messages.length - 2]
    : null

  return (
    <>
      <div className="page-header">
        <h2>Ask AI</h2>
        <div className="controls">
          {messages.length > 0 && (
            <button className="btn btn-outline" onClick={handleReset}>
              <MessageSquarePlus size={14} /> New Chat
            </button>
          )}
        </div>
      </div>

      <div className="page-body agent-page-body-v2">
        {/* Live context bar — what AI has access to */}
        <AIContextBar
          signals={signals}
          journalStats={journalStats}
          regime={regime}
          onRefresh={refreshContext}
          refreshing={refreshing}
        />

        <div className="agent-chat-v2" ref={scrollRef}>
          {messages.length === 0 ? (
            // ── Welcome state — personalized hero + quick action tiles ──
            <div className="agent-welcome-v2">
              <h2 className="agent-welcome-headline">
                Hey {userName}, what should we look at today?
              </h2>
              <p className="agent-welcome-sub-v2">
                Ask anything — or pick one of these to get started. I read your journal, the live scanner,
                and the market regime before answering.
              </p>

              <div className="agent-actions-grid">
                {quickActions.map((action, i) => (
                  <button
                    key={i}
                    className="agent-action-tile"
                    onClick={() => sendMessage(action.prompt)}
                    style={{ '--accent': action.color }}
                  >
                    <div className="agent-action-tile-icon" style={{ background: action.color + '18', color: action.color }}>
                      <action.icon size={18} />
                    </div>
                    <div className="agent-action-tile-body">
                      <div className="agent-action-tile-label">{action.label}</div>
                      <div className="agent-action-tile-sub">{action.sub}</div>
                    </div>
                  </button>
                ))}
              </div>

              <div className="agent-welcome-tip">
                <Sparkles size={12} /> Pro tip: ask follow-up questions to dig deeper. The AI remembers the whole conversation.
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg, i) => (
                <MessageBubble key={i} message={msg} />
              ))}
              {/* Follow-up suggestions after AI finishes */}
              {lastAi && !lastAi.isStreaming && (
                <FollowupChips
                  lastUserMsg={lastUser}
                  lastAiMsg={lastAi}
                  onPick={(text) => sendMessage(text)}
                />
              )}
            </>
          )}

          {error && (
            <div className="agent-error">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Persistent quick action pill bar — always accessible above input */}
        {messages.length > 0 && !isStreaming && (
          <div className="agent-quick-pills">
            {quickActions.slice(0, 4).map((a, i) => (
              <button key={i} className="agent-quick-pill" onClick={() => sendMessage(a.prompt)} title={a.sub}>
                <a.icon size={12} style={{ color: a.color }} />
                <span>{a.label}</span>
              </button>
            ))}
          </div>
        )}

        <form className="agent-input-bar-v2" onSubmit={handleSubmit}>
          <div className="agent-input-wrap-v2">
            <textarea
              ref={inputRef}
              className="agent-input"
              placeholder={`Ask anything about ${isNse ? 'Indian' : 'US'} stocks, your portfolio, or a strategy...`}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={isStreaming}
            />
            {isStreaming ? (
              <button type="button" className="agent-send-btn agent-stop-btn" onClick={handleStop} title="Stop generating">
                <Loader2 size={18} className="spinner-inline" />
              </button>
            ) : (
              <button type="submit" className="agent-send-btn" disabled={!input.trim()} title="Send (Enter)">
                <Send size={18} />
              </button>
            )}
          </div>
          <div className="agent-input-hint">
            Press <kbd>Enter</kbd> to send · <kbd>Shift+Enter</kbd> for new line · <strong>Analysis only, not financial advice.</strong>
          </div>
        </form>
      </div>
    </>
  )
}
