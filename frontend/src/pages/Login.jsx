import { useState } from 'react'
import { AlertCircle, Sparkles, Target, BookOpen, GraduationCap } from 'lucide-react'
import { useAuth } from '../AuthContext'
import StochosLogo from '../components/StochosLogo'

export default function Login() {
  const { loginWithGoogle } = useAuth()
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)

  async function handleGoogle() {
    setLoading(true)
    setError(null)
    try {
      await loginWithGoogle()
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user' ||
          err.code === 'auth/cancelled-popup-request' ||
          err.code === 'auth/popup-blocked') {
        setLoading(false)
        return
      }
      console.error('Login failed:', err)
      setError('Login failed. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-logo">
          <div className="login-logo-icon">
            <StochosLogo size={32} color="white" accentColor="#fbbf24" />
          </div>
          <h1 className="brand-wordmark">Stochos</h1>
          <p className="login-tagline">Trade with intent.</p>
        </div>

        <p className="login-hero-line">
          Your AI trading coach. A morning brief, a clear plan for every trade,
          and a journal that learns from every outcome.
        </p>

        {error && (
          <div className="login-error">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        <button className="login-google-btn" onClick={handleGoogle} disabled={loading}>
          <svg width="18" height="18" viewBox="0 0 18 18">
            <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
            <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 009 18z" fill="#34A853"/>
            <path d="M3.964 10.71A5.41 5.41 0 013.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 000 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
            <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 00.957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
          </svg>
          {loading ? 'Signing in...' : 'Continue with Google'}
        </button>

        <div className="login-features">
          <div className="login-feature">
            <span className="login-feature-icon"><Sparkles size={16} /></span>
            <div>
              <strong>AI Morning Brief</strong>
              <span>Two paragraphs every morning — what the market's doing and which one trade to focus on.</span>
            </div>
          </div>
          <div className="login-feature">
            <span className="login-feature-icon"><Target size={16} /></span>
            <div>
              <strong>Structured Trade Plans</strong>
              <span>Every idea comes with entry zone, stop, two targets, and exact share count for your capital.</span>
            </div>
          </div>
          <div className="login-feature">
            <span className="login-feature-icon"><BookOpen size={16} /></span>
            <div>
              <strong>Smart Journal</strong>
              <span>Live P&L, equity curve, and performance by strategy — synced across devices.</span>
            </div>
          </div>
          <div className="login-feature">
            <span className="login-feature-icon"><GraduationCap size={16} /></span>
            <div>
              <strong>A Coach That Learns</strong>
              <span>Every closed trade gets a personalized AI lesson. Tomorrow's brief gets smarter.</span>
            </div>
          </div>
        </div>

        <p className="login-footer">
          Analysis and education only. Not financial advice.
          <br />
          By signing in, you agree to our Terms of Service.
        </p>
      </div>
    </div>
  )
}
