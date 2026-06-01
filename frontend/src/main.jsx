import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { AuthProvider } from './AuthContext.jsx'
import { MarketProvider } from './MarketContext.jsx'
import { TradeSettingsProvider } from './TradeSettingsContext.jsx'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AuthProvider>
      <MarketProvider>
        <TradeSettingsProvider>
          <App />
        </TradeSettingsProvider>
      </MarketProvider>
    </AuthProvider>
  </StrictMode>,
)
