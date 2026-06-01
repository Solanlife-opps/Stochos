import { useState, createContext, useContext, useCallback } from 'react'
import {
  Search, DollarSign, Briefcase, ChartCandlestick, Bitcoin,
  Menu, X, LogOut, Sparkles, Radar, Globe, History, BookOpen,
  Calculator as CalcIcon, Sunrise, Settings as SettingsIcon, ChevronDown, ChevronRight,
  FlaskConical,
} from 'lucide-react'
import StochosLogo from './components/StochosLogo'
import './App.css'
import { useAuth } from './AuthContext'
import { useMarket } from './MarketContext'
import Login from './pages/Login'
import Brief from './pages/Brief'
import Screener from './pages/Screener'
import Opportunities from './pages/Opportunities'
import IncomeCalculator from './pages/IncomeCalculator'
import PaperTrading from './pages/PaperTrading'
import Charts from './pages/Charts'
import Crypto from './pages/Crypto'
import Agent from './pages/Agent'
import Backtest from './pages/Backtest'
import Journal from './pages/Journal'
import Calculator from './pages/Calculator'
import Settings from './pages/Settings'
import EdgeLab from './pages/EdgeLab'
import Onboarding, { useOnboardingStatus } from './pages/Onboarding'
import TickerTape from './components/TickerTape'
import AIPane from './components/AIPane'

// ── Cross-page navigation context ──
const NavContext = createContext(null)
export function useNav() { return useContext(NavContext) }

// Five primary screens — the focused product surface
const PRIMARY_PAGES = [
  { id: 'brief',    label: 'Today',     icon: Sunrise,       desc: 'Your morning brief' },
  { id: 'agent',    label: 'Ask AI',    icon: Sparkles,      desc: 'Get a trade plan' },
  { id: 'journal',  label: 'My Trades', icon: BookOpen,      desc: 'Journal + learning' },
  { id: 'edgelab',  label: 'Edge Lab',  icon: FlaskConical,  desc: '5-year proof' },
  { id: 'settings', label: 'Settings',  icon: SettingsIcon,  desc: 'Portfolio & risk' },
]

// Secondary tools — still available, but tucked under "More"
// Hidden from primary nav (still routable for backwards compat):
//   - 'paper' (Paper Trading): not yet integrated with the journal
//   - 'crypto' (Crypto): off-brand for v1 (different mental model)
const TOOLS_PAGES = [
  { id: 'opportunities', label: 'Opportunities',    icon: Radar },
  { id: 'calculator',    label: 'CC Calculator',    icon: CalcIcon },
  { id: 'screener',      label: 'Options Screener', icon: Search },
  { id: 'income',        label: 'Income Calculator', icon: DollarSign },
  { id: 'charts',        label: 'Charts',           icon: ChartCandlestick },
  { id: 'backtest',      label: 'Backtest',         icon: History },
]

function App() {
  const { user, loading, logout } = useAuth()
  const { market, setMarket, isNse } = useMarket()
  const { loading: onbLoading, onboarded, setOnboarded } = useOnboardingStatus()
  const [page, setPage] = useState('brief')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [navTicker, setNavTicker] = useState(null)

  const navigateTo = useCallback((pageId, ticker) => {
    setPage(pageId)
    if (ticker) setNavTicker(ticker)
    setSidebarOpen(false)
    // Expand Tools section if navigating into one
    if (TOOLS_PAGES.find(t => t.id === pageId)) setToolsOpen(true)
  }, [])

  if (loading || onbLoading) {
    return (
      <div className="app-loading">
        <div className="spinner" />
        <span>Loading...</span>
      </div>
    )
  }

  if (!user) {
    return <Login />
  }

  // Show onboarding for new users (no onboarded_at field in their Firestore doc)
  if (!onboarded) {
    return <Onboarding onComplete={() => setOnboarded(true)} />
  }

  function navigate(id) {
    setPage(id)
    setNavTicker(null)
    setSidebarOpen(false)
    if (TOOLS_PAGES.find(t => t.id === id)) setToolsOpen(true)
  }

  return (
    <NavContext.Provider value={{ navigateTo, navTicker, clearNavTicker: () => setNavTicker(null) }}>
      <div className="app">
        <button className="mobile-menu-btn" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Toggle menu">
          {sidebarOpen ? <X size={22} /> : <Menu size={22} />}
        </button>

        {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}

        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="sidebar-logo">
            <div className="logo-icon"><StochosLogo size={20} color="white" accentColor="#fbbf24" /></div>
            <h1 className="brand-wordmark">Stochos</h1>
          </div>

          <nav className="sidebar-nav">
            {/* Primary surfaces */}
            <div className="sidebar-section">
              {PRIMARY_PAGES.map(p => (
                <button
                  key={p.id}
                  className={`nav-item nav-item-primary ${page === p.id ? 'active' : ''}`}
                  onClick={() => navigate(p.id)}
                >
                  <p.icon size={18} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>

            {/* Collapsible Tools section */}
            <div className="sidebar-section">
              <button
                className="nav-section-header"
                onClick={() => setToolsOpen(o => !o)}
              >
                {toolsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span>Tools</span>
              </button>
              {toolsOpen && (
                <div className="nav-section-body">
                  {TOOLS_PAGES.map(p => (
                    <button
                      key={p.id}
                      className={`nav-item nav-item-secondary ${page === p.id ? 'active' : ''}`}
                      onClick={() => navigate(p.id)}
                    >
                      <p.icon size={14} />
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </nav>

          <div className="sidebar-market-toggle">
            <Globe size={14} />
            <button
              className={`market-btn ${!isNse ? 'active' : ''}`}
              onClick={() => setMarket('us')}
            >
              US
            </button>
            <button
              className={`market-btn ${isNse ? 'active' : ''}`}
              onClick={() => setMarket('nse')}
            >
              India
            </button>
          </div>
          {user && (
            <div className="sidebar-footer">
              <div className="user-profile">
                {user.photoURL ? (
                  <img src={user.photoURL} alt="" className="user-avatar" referrerPolicy="no-referrer" />
                ) : (
                  <div className="user-avatar-placeholder">
                    {(user.displayName || user.email || '?')[0].toUpperCase()}
                  </div>
                )}
                <div className="user-info">
                  <span className="user-name">{user.displayName || 'User'}</span>
                  <span className="user-email">{user.email}</span>
                </div>
              </div>
              <button className="logout-btn" onClick={logout} aria-label="Sign out">
                <LogOut size={16} />
              </button>
            </div>
          )}
        </aside>

        <main className="main-content">
          <TickerTape />
          <div className="page-panel active">
            {page === 'brief' && <Brief />}
            {page === 'agent' && <Agent />}
            {page === 'journal' && <Journal />}
            {page === 'edgelab' && <EdgeLab />}
            {page === 'settings' && <Settings />}
            {page === 'opportunities' && <Opportunities />}
            {page === 'screener' && <Screener />}
            {page === 'crypto' && <Crypto />}
            {page === 'income' && <IncomeCalculator />}
            {page === 'paper' && <PaperTrading />}
            {page === 'backtest' && <Backtest />}
            {page === 'calculator' && <Calculator />}
            {page === 'charts' && <Charts />}
          </div>
        </main>

        {/* Persistent right-rail AI assistant on every page (hidden on full Ask AI) */}
        {page !== 'agent' && <AIPane />}
      </div>
    </NavContext.Provider>
  )
}

export default App
