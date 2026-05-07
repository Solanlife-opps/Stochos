import { useState } from 'react'
import { Search, BarChart3, Briefcase, TrendingUp, ChartCandlestick, Bitcoin, Menu, X, LogOut } from 'lucide-react'
import './App.css'
import { useAuth } from './AuthContext'
import Login from './pages/Login'
import Screener from './pages/Screener'
import Backtest from './pages/Backtest'
import PaperTrading from './pages/PaperTrading'
import Charts from './pages/Charts'
import Crypto from './pages/Crypto'

const PAGES = [
  { id: 'screener', label: 'Screener', icon: Search },
  { id: 'crypto', label: 'Crypto', icon: Bitcoin },
  { id: 'backtest', label: 'Backtest', icon: BarChart3 },
  { id: 'paper', label: 'Paper Trading', icon: Briefcase },
  { id: 'charts', label: 'Charts', icon: ChartCandlestick },
]

function App() {
  const { user, loading, logout } = useAuth()
  const [page, setPage] = useState('screener')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  if (loading) {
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

  function navigate(id) {
    setPage(id)
    setSidebarOpen(false)
  }

  return (
    <div className="app">
      <button className="mobile-menu-btn" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Toggle menu">
        {sidebarOpen ? <X size={22} /> : <Menu size={22} />}
      </button>

      {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-logo">
          <div className="logo-icon"><TrendingUp size={18} /></div>
          <h1>TradeBot</h1>
        </div>
        <nav>
          {PAGES.map(p => (
            <button
              key={p.id}
              className={`nav-item ${page === p.id ? 'active' : ''}`}
              onClick={() => navigate(p.id)}
            >
              <p.icon size={18} />
              {p.label}
            </button>
          ))}
        </nav>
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
      </aside>

      <main className="main-content">
        <div className={`page-panel ${page === 'screener' ? 'active' : ''}`}><Screener /></div>
        <div className={`page-panel ${page === 'crypto' ? 'active' : ''}`}><Crypto /></div>
        <div className={`page-panel ${page === 'backtest' ? 'active' : ''}`}><Backtest /></div>
        <div className={`page-panel ${page === 'paper' ? 'active' : ''}`}><PaperTrading /></div>
        <div className={`page-panel ${page === 'charts' ? 'active' : ''}`}><Charts /></div>
      </main>
    </div>
  )
}

export default App
