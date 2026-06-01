/**
 * Persistent AI chat pane — sticky right rail on every page.
 *
 * Mini chat that shares state with the full Ask AI page. Collapsible.
 * Hidden by default on mobile (open via floating button or menu).
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Sparkles, Send, Loader2, X, ChevronRight, ChevronLeft,
  MessageSquare, RefreshCw, ExternalLink,
} from 'lucide-react'
import { API_BASE } from '../config'
import { useMarket } from '../MarketContext'
import { useAuth } from '../AuthContext'
import { useNav } from '../App'

function renderInline(text) {
  const parts = (text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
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

function renderMessage(text) {
  if (!text) return null
  return (text || '').split('\n').map((line, i) => {
    if (!line.trim()) return <br key={i} />
    if (line.match(/^\s*[-*]\s/)) {
      return <li key={i} className="aip-msg-bullet">{renderInline(line.replace(/^\s*[-*]\s/, ''))}</li>
    }
    return <p key={i}>{renderInline(line)}</p>
  })
}

const QUICK_PROMPTS = [
  { label: "What's hot?",   text: "What's the most interesting setup on the screener right now? One sentence." },
  { label: 'Risk check',     text: "Quick risk read on today's top scanner signals. Any red flags I should know about?" },
  { label: 'Market regime',  text: "What's the current market regime and what setups work in it? 2-3 sentences." },
  { label: 'My positions',   text: "Look at my open positions in the journal. Anything I should be doing today?" },
]

export default function AIPane() {
  const { market, isNse } = useMarket()
  const { user } = useAuth()
  const nav = useNav()

  // Persisted state
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('stochos_aipane_collapsed') === '1' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('stochos_aipane_collapsed', collapsed ? '1' : '0') } catch {}
  }, [collapsed])

  const [messages, setMessages] = useState(() => {
    try {
      const saved = localStorage.getItem(`stochos_aipane_chat_${market}`)
      return saved ? JSON.parse(saved) : []
    } catch { return [] }
  })
  useEffect(() => {
    if (messages.length > 0 && !messages.some(m => m.isStreaming)) {
      try {
        localStorage.setItem(`stochos_aipane_chat_${market}`, JSON.stringify(messages.slice(-30)))
      } catch {}
    }
  }, [messages, market])

  // Reload chat when market changes
  const prevMarketRef = useRef(market)
  useEffect(() => {
    if (prevMarketRef.current !== market) {
      prevMarketRef.current = market
      try {
        const saved = localStorage.getItem(`stochos_aipane_chat_${market}`)
        setMessages(saved ? JSON.parse(saved) : [])
      } catch { setMessages([]) }
    }
  }, [market])

  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const scrollRef = useRef(null)
  const abortRef = useRef(null)

  // Auto-scroll
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages])

  const sendMessage = useCallback(async (text) => {
    if (!text.trim() || isStreaming) return
    const userMsg = { role: 'user', content: text.trim() }
    const newMessages = [...messages, userMsg]
    setMessages(newMessages)
    setInput('')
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
      if (!res.ok) throw new Error(`AI error ${res.status}`)
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let full = ''
      let buffer = ''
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
            const d = JSON.parse(json)
            if (d.type === 'content') {
              full += d.text
              setMessages(prev => {
                const updated = [...prev]
                updated[updated.length - 1] = { role: 'assistant', content: full, isStreaming: true }
                return updated
              })
            }
          } catch {}
        }
      }
      setMessages(prev => {
        const updated = [...prev]
        updated[updated.length - 1] = { role: 'assistant', content: full, isStreaming: false }
        return updated
      })
    } catch (err) {
      if (err.name === 'AbortError') return
      console.error(err)
    } finally {
      setIsStreaming(false)
      abortRef.current = null
    }
  }, [messages, isStreaming, market])

  function handleSubmit(e) { e.preventDefault(); sendMessage(input) }
  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input) }
  }
  function handleReset() {
    setMessages([])
    try { localStorage.removeItem(`stochos_aipane_chat_${market}`) } catch {}
  }

  if (!user) return null

  if (collapsed) {
    return (
      <aside className="aip-pane aip-collapsed" onClick={() => setCollapsed(false)} title="Open AI assistant">
        <button className="aip-collapsed-btn">
          <Sparkles size={18} />
        </button>
      </aside>
    )
  }

  return (
    <aside className="aip-pane">
      <div className="aip-header">
        <div className="aip-header-left">
          <Sparkles size={14} />
          <span className="aip-header-title">AI Assistant</span>
          <span className="aip-header-market">{isNse ? 'NSE' : 'US'}</span>
        </div>
        <div className="aip-header-actions">
          {messages.length > 0 && (
            <button className="aip-icon-btn" onClick={handleReset} title="New chat">
              <RefreshCw size={12} />
            </button>
          )}
          <button className="aip-icon-btn" onClick={() => nav?.navigateTo('agent')} title="Open full chat">
            <ExternalLink size={12} />
          </button>
          <button className="aip-icon-btn" onClick={() => setCollapsed(true)} title="Collapse">
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      <div className="aip-body" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="aip-empty">
            <div className="aip-empty-headline">Ask me anything</div>
            <div className="aip-empty-sub">
              I read your journal + live scanner + market regime before answering.
            </div>
            <div className="aip-quick-grid">
              {QUICK_PROMPTS.map((q, i) => (
                <button key={i} className="aip-quick" onClick={() => sendMessage(q.text)}>
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) => (
            <div key={i} className={`aip-msg ${m.role}`}>
              {m.role === 'assistant' && (
                <div className="aip-msg-avatar"><Sparkles size={11} /></div>
              )}
              <div className="aip-msg-bubble">
                {renderMessage(m.content)}
                {m.isStreaming && <span className="agent-cursor" />}
              </div>
            </div>
          ))
        )}
      </div>

      <form className="aip-input-bar" onSubmit={handleSubmit}>
        <textarea
          className="aip-input"
          placeholder="Ask anything..."
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          disabled={isStreaming}
        />
        <button
          type={isStreaming ? 'button' : 'submit'}
          className={`aip-send ${isStreaming ? 'streaming' : ''}`}
          onClick={isStreaming ? () => abortRef.current?.abort() : undefined}
          disabled={!isStreaming && !input.trim()}
        >
          {isStreaming ? <Loader2 size={13} className="spinner-inline" /> : <Send size={13} />}
        </button>
      </form>
    </aside>
  )
}
