/**
 * Per-user Firestore-backed trade journal.
 *
 * Path: users/{uid}/trades/{tradeId}
 *
 * Surface as much as the legacy backend journal so existing callers
 * keep working. Trades persist across container restarts and devices,
 * scoped to the signed-in user via Firestore security rules.
 */
import {
  collection, doc, addDoc, updateDoc, deleteDoc, getDocs,
  query, orderBy, where, Timestamp, serverTimestamp,
} from 'firebase/firestore'
import { db, auth } from './firebase'

function userTradesRef() {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  return collection(db, 'users', uid, 'trades')
}

/** Log a new trade. Returns the created doc (with .id). */
export async function logTrade(payload) {
  const data = {
    ticker: payload.ticker || '',
    market: payload.market || 'us',
    scan_type: payload.scan_type || '',
    sector: payload.sector || '',                       // for correlation checks
    avg_volume: Number(payload.avg_volume) || null,     // for liquidity checks
    entry_low: Number(payload.entry_low) || null,
    entry_high: Number(payload.entry_high) || null,
    entry_price: Number(payload.entry_price) || null,
    stop_loss: Number(payload.stop_loss) || null,
    target_1: Number(payload.target_1) || null,
    target_2: Number(payload.target_2) || null,
    shares: Number(payload.shares) || 0,
    risk_amount: Number(payload.risk_amount) || 0,
    hold_time: payload.hold_time || '',
    signals: payload.signals || '',
    notes: payload.notes || '',
    status: 'open',
    created_at: serverTimestamp(),
    // Stored as ISO string for portability with existing UI
    created_at_iso: new Date().toISOString(),
  }
  const ref = await addDoc(userTradesRef(), data)
  return { id: ref.id, ...data, created_at: data.created_at_iso }
}

/** List trades. Optional filter by status. */
export async function listTrades({ market, status, limit: lim } = {}) {
  // Build query — Firestore doesn't support OR easily so we filter client-side
  let q = query(userTradesRef(), orderBy('created_at_iso', 'desc'))
  const snap = await getDocs(q)
  let trades = snap.docs.map(d => ({ id: d.id, ...d.data() }))
  if (market) trades = trades.filter(t => t.market === market)
  if (status) trades = trades.filter(t => t.status === status)
  if (lim) trades = trades.slice(0, lim)
  return trades
}

/** Close a trade with exit price + outcome. */
export async function closeTrade(tradeId, exitPrice, outcome = 'manual') {
  const tradeRef = doc(userTradesRef(), tradeId)
  // We need the original to compute pnl — caller can pass it via second list call
  // but for atomicity we just store exit details; the list view computes pnl
  const exit_iso = new Date().toISOString()
  await updateDoc(tradeRef, {
    status: 'closed',
    exit_price: Number(exitPrice),
    exit_date: exit_iso,
    outcome,
  })
  return true
}

/** Delete a trade. */
export async function deleteTrade(tradeId) {
  await deleteDoc(doc(userTradesRef(), tradeId))
  return true
}

/** Save an AI-generated lesson to a trade. */
export async function updateTradeLesson(tradeId, lesson) {
  await updateDoc(doc(userTradesRef(), tradeId), {
    lesson,
    lesson_at: new Date().toISOString(),
  })
  return true
}

/** Get hold-days for a trade (created_at to exit_date). */
export function holdDays(trade) {
  if (!trade.exit_date) return 0
  const start = new Date(trade.created_at_iso || trade.created_at)
  const end = new Date(trade.exit_date)
  return Math.max(0, Math.round((end - start) / 86400000))
}

/** Compute P&L for any trade row (helper, not stored). */
export function computePnL(trade) {
  if (trade.status !== 'closed') return { pnl: null, pnl_pct: null }
  const entry = trade.entry_price ||
    ((trade.entry_low || 0) + (trade.entry_high || 0)) / 2
  if (!entry || !trade.exit_price) return { pnl: 0, pnl_pct: 0 }
  const shares = trade.shares || 0
  const pnl = (trade.exit_price - entry) * shares
  const pnl_pct = ((trade.exit_price / entry) - 1) * 100
  return { pnl, pnl_pct }
}

/** Compute live P&L for OPEN trades given a price-by-ticker map. */
export function computeLivePnL(trade, currentPrice) {
  if (trade.status !== 'open' || !currentPrice) return null
  const entry = trade.entry_price ||
    ((trade.entry_low || 0) + (trade.entry_high || 0)) / 2
  if (!entry) return null
  const shares = trade.shares || 0
  const pnl = (currentPrice - entry) * shares
  const pnl_pct = ((currentPrice / entry) - 1) * 100
  // Check if stop or target has been hit (informational only)
  let hint = ''
  if (trade.stop_loss && currentPrice <= trade.stop_loss) hint = 'stop-hit'
  else if (trade.target_2 && currentPrice >= trade.target_2) hint = 'target-2-hit'
  else if (trade.target_1 && currentPrice >= trade.target_1) hint = 'target-1-hit'
  return { pnl, pnl_pct, currentPrice, hint }
}

/** Aggregate stats from a list of trades. */
export function computeStats(trades) {
  const closed = trades.filter(t => t.status === 'closed')
  const open = trades.filter(t => t.status === 'open')
  if (closed.length === 0) {
    return {
      total_trades: 0,
      open_trades: open.length,
      win_rate: 0,
      total_pnl: 0,
      avg_pnl: 0,
      best_trade: 0,
      worst_trade: 0,
    }
  }
  const pnls = closed.map(t => computePnL(t).pnl || 0)
  const wins = pnls.filter(p => p > 0)
  return {
    total_trades: closed.length,
    open_trades: open.length,
    win_rate: Math.round((wins.length / closed.length) * 100 * 10) / 10,
    total_pnl: Math.round(pnls.reduce((a, b) => a + b, 0) * 100) / 100,
    avg_pnl: Math.round((pnls.reduce((a, b) => a + b, 0) / pnls.length) * 100) / 100,
    best_trade: Math.round(Math.max(...pnls) * 100) / 100,
    worst_trade: Math.round(Math.min(...pnls) * 100) / 100,
  }
}

/** Build equity curve from closed trades, sorted by exit_date. */
export function buildEquityCurve(trades) {
  const closed = trades
    .filter(t => t.status === 'closed' && t.exit_date)
    .sort((a, b) => new Date(a.exit_date) - new Date(b.exit_date))
  let cum = 0
  return closed.map(t => {
    const { pnl } = computePnL(t)
    cum += pnl || 0
    return {
      date: t.exit_date.slice(0, 10),
      ticker: t.ticker,
      pnl: pnl || 0,
      cumulative: cum,
    }
  })
}

/** Group closed trades by scan_type for strategy performance breakdown. */
export function strategyBreakdown(trades) {
  const closed = trades.filter(t => t.status === 'closed')
  const groups = {}
  for (const t of closed) {
    const key = t.scan_type || 'unknown'
    if (!groups[key]) groups[key] = { count: 0, wins: 0, total_pnl: 0 }
    const { pnl } = computePnL(t)
    groups[key].count += 1
    groups[key].total_pnl += pnl || 0
    if ((pnl || 0) > 0) groups[key].wins += 1
  }
  return Object.entries(groups).map(([key, v]) => ({
    scan_type: key,
    count: v.count,
    wins: v.wins,
    win_rate: v.count > 0 ? Math.round((v.wins / v.count) * 100) : 0,
    total_pnl: Math.round(v.total_pnl * 100) / 100,
  })).sort((a, b) => b.total_pnl - a.total_pnl)
}
