"""NSE F&O Stock Screener — ranks stocks by covered call writing suitability.

Since NSE options chain data is not accessible from cloud servers (NSE API
blocks non-Indian IPs, and yfinance has no NSE options), this module ranks
F&O-eligible stocks by their STOCK-LEVEL characteristics that predict good
covered call income:

- Historical Volatility Rank (proxy for IV Rank) — higher = richer premiums
- Trend alignment — uptrend = less downside risk on the stock leg
- 52-week range position — sweet spot avoids extreme highs/lows
- Liquidity — need volume for both stock and F&O contracts
- Beta — moderate beta preferred for consistent income
- ATR% — higher daily moves = more premium potential

Uses the same bulk-download pattern as market_scanner.py for performance.
"""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import yfinance as yf

from src.scanner.market_scanner import (
    _analyze_stock,
    _format_cap,
)
from src.scanner.universe import display_ticker

logger = logging.getLogger(__name__)

# ── Cache ──
_cache: dict[str, tuple[float, list]] = {}
_cache_lock = threading.Lock()
_CACHE_TTL = 300  # 5 min


def _get_cached(key: str):
    with _cache_lock:
        entry = _cache.get(key)
        if entry and (time.time() - entry[0]) < _CACHE_TTL:
            return entry[1]
    return None


def _set_cached(key: str, data):
    with _cache_lock:
        _cache[key] = (time.time(), data)


def _compute_hv_rank(closes: np.ndarray, window: int = 30) -> tuple[float, float]:
    """Compute current HV and its percentile rank within 1-year range.

    Returns:
        (current_hv_annualized, hv_rank_0_to_100)
    """
    if len(closes) < window + 5:
        return 0.0, 50.0
    log_returns = np.log(closes[1:] / closes[:-1])
    rolling_vol = pd.Series(log_returns).rolling(window).std() * np.sqrt(252) * 100
    rolling_vol = rolling_vol.dropna()
    if rolling_vol.empty:
        return 0.0, 50.0
    current_hv = float(rolling_vol.iloc[-1])
    hv_high = float(rolling_vol.max())
    hv_low = float(rolling_vol.min())
    if hv_high <= hv_low:
        return current_hv, 50.0
    rank = ((current_hv - hv_low) / (hv_high - hv_low)) * 100
    return current_hv, max(0.0, min(100.0, rank))


def _score_fno_suitability(stock: dict, hv: float, hv_rank: float) -> dict | None:
    """Score a single stock for covered call writing suitability.

    Returns the stock dict enriched with score, signal, criteria breakdown.
    """
    score = 0.0
    criteria = []
    signals = []

    # ── 1. HV Rank (25 pts) — proxy for IV rank ──
    # Higher HV rank = volatility elevated vs its own history = richer premiums
    hv_score = hv_rank * 0.25
    score += hv_score
    reason = f"HV {hv:.1f}% (rank {hv_rank:.0f}/100)"
    if hv_rank >= 70:
        signals.append(f"High volatility rank ({hv_rank:.0f}%) — rich premiums likely")
    elif hv_rank >= 40:
        signals.append(f"Moderate volatility rank ({hv_rank:.0f}%)")
    criteria.append({"name": "Volatility Rank", "score": round(hv_score * 4, 1), "reason": reason})

    # ── 2. Trend Alignment (20 pts) ──
    ts = stock["trend_score"]
    if ts >= 4:
        trend_pts = 20
    elif ts >= 3:
        trend_pts = 16
    elif ts >= 2:
        trend_pts = 10
    elif ts >= 1:
        trend_pts = 4
    else:
        trend_pts = 0

    # Don't recommend covered calls on strong downtrends
    if ts < 2 and stock["dist_50ma"] < -10:
        return None  # skip — downtrend risk too high

    score += trend_pts
    trend_reason = f"Trend {ts}/4"
    if stock.get("dist_50ma", 0) > 0:
        trend_reason += ", above 50MA"
    if stock.get("dist_200ma", 0) > 0:
        trend_reason += ", above 200MA"
    if ts >= 3:
        signals.append(f"Strong uptrend ({ts}/4)")
    criteria.append({"name": "Trend", "score": round(trend_pts * 5, 1), "reason": trend_reason})

    # ── 3. 52-Week Range Position (15 pts) ──
    # Sweet spot: 30-80% of range (not at extreme highs or lows)
    rng = stock["range_52w"]
    if 40 <= rng <= 80:
        range_pts = 15
        range_reason = f"In sweet spot ({rng:.0f}% of 52wk range)"
    elif 30 <= rng < 40 or 80 < rng <= 90:
        range_pts = 10
        range_reason = f"Acceptable range position ({rng:.0f}%)"
    elif 20 <= rng < 30 or 90 < rng <= 95:
        range_pts = 5
        range_reason = f"Near range extreme ({rng:.0f}%)"
    else:
        range_pts = 2
        range_reason = f"At range extreme ({rng:.0f}%) — higher risk"
    score += range_pts
    criteria.append({"name": "52W Range", "score": round(range_pts / 15 * 100, 1), "reason": range_reason})

    # ── 4. Volume/Liquidity (15 pts) ──
    avg_vol = stock["avg_volume"]
    if avg_vol >= 2_000_000:
        vol_pts = 15
    elif avg_vol >= 1_000_000:
        vol_pts = 12
    elif avg_vol >= 500_000:
        vol_pts = 8
    elif avg_vol >= 100_000:
        vol_pts = 4
    else:
        return None  # too illiquid for F&O
    score += vol_pts
    vol_reason = f"Avg volume {avg_vol:,}"
    if avg_vol >= 1_000_000:
        signals.append(f"High liquidity ({avg_vol / 1e6:.1f}M avg vol)")
    criteria.append({"name": "Liquidity", "score": round(vol_pts / 15 * 100, 1), "reason": vol_reason})

    # ── 5. Beta (10 pts) ──
    beta = stock["beta"]
    if 0.8 <= beta <= 1.2:
        beta_pts = 10
        beta_reason = f"Beta {beta:.2f} (ideal for covered calls)"
    elif 0.5 <= beta < 0.8 or 1.2 < beta <= 1.5:
        beta_pts = 7
        beta_reason = f"Beta {beta:.2f} (acceptable)"
    elif 1.5 < beta <= 2.0:
        beta_pts = 4
        beta_reason = f"Beta {beta:.2f} (volatile — higher risk)"
        signals.append(f"High beta ({beta:.2f}) — wider moves")
    elif beta > 0:
        beta_pts = 2
        beta_reason = f"Beta {beta:.2f} (extreme — caution)"
    else:
        beta_pts = 5
        beta_reason = "Beta N/A"
    score += beta_pts
    criteria.append({"name": "Beta", "score": round(beta_pts * 10, 1), "reason": beta_reason})

    # ── 6. ATR% — daily volatility (10 pts) ──
    atr = stock["atr_pct"]
    if atr >= 3.0:
        atr_pts = 10
        atr_reason = f"ATR {atr:.1f}% (high daily moves — premium-rich)"
        signals.append(f"High daily volatility ({atr:.1f}% ATR)")
    elif atr >= 2.0:
        atr_pts = 7
        atr_reason = f"ATR {atr:.1f}% (good for premium)"
    elif atr >= 1.5:
        atr_pts = 4
        atr_reason = f"ATR {atr:.1f}% (moderate)"
    else:
        atr_pts = 2
        atr_reason = f"ATR {atr:.1f}% (low — thin premiums)"
    score += atr_pts
    criteria.append({"name": "Daily Volatility", "score": round(atr_pts * 10, 1), "reason": atr_reason})

    # ── 7. Fundamentals bonus (5 pts) ──
    fund_pts = 0
    if stock.get("forward_pe", 0) > 0 and stock["forward_pe"] < 25:
        fund_pts += 2
    if stock.get("profit_margin", 0) > 10:
        fund_pts += 2
    if stock.get("revenue_growth", 0) > 0:
        fund_pts += 1
    fund_pts = min(5, fund_pts)
    score += fund_pts
    criteria.append({"name": "Fundamentals", "score": round(fund_pts * 20, 1), "reason": f"P/E {stock.get('forward_pe', 0):.1f}x, margin {stock.get('profit_margin', 0):.1f}%"})

    # ── Signal classification ──
    total = min(100, round(score, 1))
    if total >= 70:
        signal = "strong"
    elif total >= 45:
        signal = "moderate"
    else:
        signal = "weak"

    stock["score"] = total
    stock["signal"] = signal
    stock["hv_30d"] = round(hv, 1)
    stock["hv_rank"] = round(hv_rank, 1)
    stock["above_50ma"] = stock.get("dist_50ma", 0) > 0
    stock["above_200ma"] = stock.get("dist_200ma", 0) > 0
    stock["dividend_yield"] = stock.get("dividend_yield", 0)
    stock["signals"] = signals
    stock["criteria"] = criteria

    return stock


def scan_fno_stocks(tickers: list[str] | None = None) -> list[dict]:
    """Scan NSE F&O stocks and rank by covered call suitability.

    Uses bulk yf.download for performance, then scores each stock.
    """
    from src.scanner.universe import NSE_CORE_UNIVERSE

    if tickers is None:
        tickers = NSE_CORE_UNIVERSE

    cache_key = f"fno_scan_{'_'.join(sorted(tickers[:5]))}"
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached

    logger.info("F&O scan — %d tickers", len(tickers))

    # ── Phase 1: Bulk price download ──
    try:
        hist_data = yf.download(
            tickers,
            period="1y",
            group_by="ticker",
            progress=False,
            threads=True,
        )
    except Exception as e:
        logger.error("Bulk download failed: %s", e)
        return []

    # ── Phase 2: Fetch fundamentals in parallel ──
    infos: dict[str, dict] = {}

    def _fetch_info(t: str):
        try:
            return t, yf.Ticker(t).info
        except Exception:
            return t, {}

    with ThreadPoolExecutor(max_workers=5) as pool:
        for ticker_name, info in pool.map(lambda t: _fetch_info(t), tickers):
            infos[ticker_name] = info

    # ── Phase 3: Analyze + score each stock ──
    results = []
    for t in tickers:
        try:
            if len(tickers) > 1:
                if t not in hist_data.columns.get_level_values(0):
                    continue
                th = hist_data[t].dropna()
            else:
                th = hist_data.dropna()

            stock = _analyze_stock(t, th, infos.get(t, {}), market="nse")
            if not stock:
                continue

            # Compute HV rank from closes
            closes = th["Close"].values
            hv, hv_rank = _compute_hv_rank(closes)

            # Add dividend yield from info
            stock["dividend_yield"] = round(float(infos.get(t, {}).get("dividendYield", 0) or 0) * 100, 2)

            scored = _score_fno_suitability(stock, hv, hv_rank)
            if scored:
                results.append(scored)
        except Exception:
            logger.debug("Skipping %s", t)

    # Sort by score descending
    results.sort(key=lambda x: x["score"], reverse=True)

    # Sector diversity bonus (post-pass): boost underrepresented sectors
    if results:
        sector_counts = {}
        for r in results:
            s = r.get("sector", "Other")
            sector_counts[s] = sector_counts.get(s, 0) + 1

        for r in results:
            s = r.get("sector", "Other")
            count = sector_counts.get(s, 0)
            if count <= 2:
                r["score"] = min(100, r["score"] + 3)
                r["signals"].append(f"Sector diversification bonus ({s})")
            elif count <= 4:
                r["score"] = min(100, r["score"] + 1)

        # Re-sort after bonus
        results.sort(key=lambda x: x["score"], reverse=True)

    logger.info("F&O scan complete: %d stocks scored", len(results))
    _set_cached(cache_key, results)
    return results
