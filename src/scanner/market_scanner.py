"""Market-wide opportunity scanner.

Scans 100+ stocks for different opportunity types:
- mean_reversion: oversold stocks likely to bounce
- short_squeeze: high short interest + rising price
- momentum: strongest trending stocks (breakouts)
- growth_10x: small/mid cap with explosive growth potential
- value: fundamentally cheap relative to earnings/cash flow
"""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime

import numpy as np
import pandas as pd
import yfinance as yf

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


# ── Technical indicator helpers ──

def _rsi(prices: np.ndarray, period: int = 14) -> float:
    """Compute RSI from price array.  Returns last RSI value."""
    if len(prices) < period + 1:
        return 50.0
    deltas = np.diff(prices)
    gains = np.where(deltas > 0, deltas, 0)
    losses = np.where(deltas < 0, -deltas, 0)
    avg_gain = np.mean(gains[-period:])
    avg_loss = np.mean(losses[-period:])
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100 - (100 / (1 + rs))


def _sma(prices: np.ndarray, period: int) -> float:
    """Simple moving average of last `period` prices."""
    if len(prices) < period:
        return float(prices[-1]) if len(prices) > 0 else 0.0
    return float(np.mean(prices[-period:]))


def _atr(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> float:
    """Average True Range."""
    if len(closes) < period + 1:
        return 0.0
    tr = np.maximum(
        highs[1:] - lows[1:],
        np.maximum(
            np.abs(highs[1:] - closes[:-1]),
            np.abs(lows[1:] - closes[:-1]),
        ),
    )
    return float(np.mean(tr[-period:]))


def _volume_ratio(volumes: np.ndarray, period: int = 20) -> float:
    """Current volume relative to average."""
    if len(volumes) < period + 1:
        return 1.0
    avg = np.mean(volumes[-period - 1:-1])
    if avg <= 0:
        return 1.0
    return float(volumes[-1] / avg)


# ── Single-stock analysis ──

def _analyze_stock(ticker: str, hist: pd.DataFrame, info: dict, market: str = "us") -> dict | None:
    """Compute all metrics for a single stock.  Returns a flat dict."""
    try:
        if hist is None or hist.empty or len(hist) < 30:
            return None

        closes = hist["Close"].values
        highs = hist["High"].values
        lows = hist["Low"].values
        volumes = hist["Volume"].values
        price = float(closes[-1])

        if price <= 0:
            return None

        # Moving averages
        sma20 = _sma(closes, 20)
        sma50 = _sma(closes, 50)
        sma200 = _sma(closes, 200) if len(closes) >= 200 else sma50

        # RSI
        rsi = _rsi(closes, 14)

        # 52-week range
        high_52w = float(np.max(closes[-252:])) if len(closes) >= 252 else float(np.max(closes))
        low_52w = float(np.min(closes[-252:])) if len(closes) >= 252 else float(np.min(closes))
        range_pct = ((price - low_52w) / (high_52w - low_52w) * 100) if high_52w > low_52w else 50.0

        # Distance from MAs
        dist_50ma = ((price - sma50) / sma50 * 100) if sma50 > 0 else 0
        dist_200ma = ((price - sma200) / sma200 * 100) if sma200 > 0 else 0

        # Volume
        vol_ratio = _volume_ratio(volumes)
        avg_volume = int(np.mean(volumes[-20:])) if len(volumes) >= 20 else int(np.mean(volumes))

        # ATR for volatility
        atr = _atr(highs, lows, closes)
        atr_pct = (atr / price * 100) if price > 0 else 0

        # Price change
        chg_1d = ((closes[-1] / closes[-2]) - 1) * 100 if len(closes) >= 2 else 0
        chg_5d = ((closes[-1] / closes[-5]) - 1) * 100 if len(closes) >= 5 else 0
        chg_20d = ((closes[-1] / closes[-20]) - 1) * 100 if len(closes) >= 20 else 0
        chg_60d = ((closes[-1] / closes[-60]) - 1) * 100 if len(closes) >= 60 else 0

        # Trend: golden cross / death cross
        trend_score = 0
        if price > sma20:
            trend_score += 1
        if price > sma50:
            trend_score += 1
        if price > sma200:
            trend_score += 1
        if sma50 > sma200:
            trend_score += 1  # golden cross

        # Fundamentals from info
        market_cap = float(info.get("marketCap", 0) or 0)
        sector = info.get("sector", "")
        short_ratio = float(info.get("shortRatio", 0) or 0)
        short_pct = float(info.get("shortPercentOfFloat", 0) or 0) * 100
        revenue_growth = float(info.get("revenueGrowth", 0) or 0) * 100
        earnings_growth = float(info.get("earningsGrowth", 0) or 0) * 100
        forward_pe = float(info.get("forwardPE", 0) or 0)
        ps_ratio = float(info.get("priceToSalesTrailing12Months", 0) or 0)
        pb_ratio = float(info.get("priceToBook", 0) or 0)
        profit_margin = float(info.get("profitMargins", 0) or 0) * 100
        beta = float(info.get("beta", 0) or 0)
        name = info.get("shortName", ticker)

        # Earnings date (next reporting date, if available)
        # yfinance returns earningsDate as a list of [timestamp_seconds] sometimes
        days_to_earnings = None
        earnings_date_str = ""
        try:
            ed = info.get("earningsDate") or info.get("earningsTimestamp")
            if ed:
                from datetime import datetime, date as _date
                if isinstance(ed, list) and ed:
                    ed = ed[0]
                if isinstance(ed, (int, float)) and ed > 0:
                    ed_dt = datetime.fromtimestamp(ed)
                    delta = (ed_dt.date() - _date.today()).days
                    if -30 < delta < 365:  # only count near-future earnings
                        days_to_earnings = delta
                        earnings_date_str = ed_dt.date().isoformat()
        except Exception:
            pass

        from src.scanner.universe import display_ticker

        return {
            "ticker": display_ticker(ticker),
            "name": name,
            "price": round(price, 2),
            "sector": sector,
            "market_cap": market_cap,
            "market_cap_label": _format_cap(market_cap, market),
            "market": market,
            "currency": "INR" if market == "nse" else "USD",
            # Technical
            "rsi": round(rsi, 1),
            "sma50": round(sma50, 2),
            "sma200": round(sma200, 2),
            "dist_50ma": round(dist_50ma, 1),
            "dist_200ma": round(dist_200ma, 1),
            "range_52w": round(range_pct, 1),
            "atr_pct": round(atr_pct, 1),
            "vol_ratio": round(vol_ratio, 2),
            "avg_volume": avg_volume,
            "trend_score": trend_score,
            # Performance
            "chg_1d": round(chg_1d, 2),
            "chg_5d": round(chg_5d, 2),
            "chg_20d": round(chg_20d, 2),
            "chg_60d": round(chg_60d, 2),
            # Short data
            "short_ratio": round(short_ratio, 1),
            "short_pct": round(short_pct, 1),
            # Fundamentals
            "revenue_growth": round(revenue_growth, 1),
            "earnings_growth": round(earnings_growth, 1),
            "forward_pe": round(forward_pe, 1),
            "ps_ratio": round(ps_ratio, 1),
            "pb_ratio": round(pb_ratio, 1),
            "profit_margin": round(profit_margin, 1),
            "beta": round(beta, 2),
            # Earnings
            "days_to_earnings": days_to_earnings,
            "earnings_date": earnings_date_str,
        }
    except Exception:
        logger.debug("Failed to analyze %s", ticker)
        return None


def _format_cap(cap: float, market: str = "us") -> str:
    if market == "nse":
        # Indian notation: Crores (1 Cr = 10M INR)
        cr = cap / 1e7
        if cr >= 1e5:
            return f"₹{cr / 1e5:.1f}L Cr"
        if cr >= 1:
            return f"₹{cr:,.0f} Cr"
        return f"₹{cap:,.0f}"
    # US notation
    if cap >= 1e12:
        return f"${cap / 1e12:.1f}T"
    if cap >= 1e9:
        return f"${cap / 1e9:.1f}B"
    if cap >= 1e6:
        return f"${cap / 1e6:.0f}M"
    return f"${cap:.0f}"


# ── Market-specific thresholds ──
_THRESHOLDS = {
    "us": {
        "micro_cap": 500_000_000,       # $500M
        "small_cap": 2_000_000_000,     # $2B
        "mid_cap": 10_000_000_000,      # $10B
        "large_cap": 50_000_000_000,    # $50B
        "min_cap_momentum": 1_000_000_000,
        "min_cap_value": 1_000_000_000,
        "penny_stock": 5,
        "penny_stock_squeeze": 2,
        "penny_stock_growth": 3,
        "penny_stock_momentum": 10,
        "penny_stock_value": 5,
    },
    "nse": {
        "micro_cap": 50_000_000_000,        # ₹5,000 Cr
        "small_cap": 200_000_000_000,       # ₹20,000 Cr
        "mid_cap": 1_000_000_000_000,       # ₹1 lakh Cr
        "large_cap": 5_000_000_000_000,     # ₹5 lakh Cr
        "min_cap_momentum": 100_000_000_000,
        "min_cap_value": 100_000_000_000,
        "penny_stock": 50,
        "penny_stock_squeeze": 20,
        "penny_stock_growth": 30,
        "penny_stock_momentum": 100,
        "penny_stock_value": 50,
    },
}


# ── Scan modes: each returns a sorted + scored list ──

def _score_mean_reversion(stocks: list[dict]) -> list[dict]:
    """Oversold stocks likely to bounce.

    Looks for: low RSI, price far below 50MA, near 52-week lows,
    but still fundamentally alive (positive revenue, not penny stock).
    """
    results = []
    for s in stocks:
        mkt = s.get("market", "us")
        th = _THRESHOLDS.get(mkt, _THRESHOLDS["us"])
        if s["market_cap"] < th["micro_cap"]:
            continue  # skip micro-caps
        if s["price"] < th["penny_stock"]:
            continue  # skip penny stocks

        score = 0
        signals = []

        # RSI oversold
        if s["rsi"] < 30:
            score += 35
            signals.append(f"RSI {s['rsi']} (deeply oversold)")
        elif s["rsi"] < 40:
            score += 20
            signals.append(f"RSI {s['rsi']} (oversold)")
        else:
            continue  # not oversold enough

        # Below 50MA
        if s["dist_50ma"] < -15:
            score += 25
            signals.append(f"{abs(s['dist_50ma']):.0f}% below 50MA")
        elif s["dist_50ma"] < -8:
            score += 15
            signals.append(f"{abs(s['dist_50ma']):.0f}% below 50MA")

        # Near 52-week low
        if s["range_52w"] < 15:
            score += 20
            signals.append(f"Near 52wk low ({s['range_52w']:.0f}% of range)")
        elif s["range_52w"] < 30:
            score += 10
            signals.append(f"Lower end of 52wk range")

        # Volume spike (capitulation signal)
        if s["vol_ratio"] > 2.0:
            score += 10
            signals.append(f"Volume spike {s['vol_ratio']:.1f}x avg")

        # Not a dying company
        if s["revenue_growth"] > 0:
            score += 10
            signals.append("Revenue still growing")

        if score >= 30:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "mean_reversion"
            s["scan_label"] = "Mean Reversion"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="swing")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


def _score_short_squeeze(stocks: list[dict]) -> list[dict]:
    """Stocks with high short interest + catalysts for a squeeze.

    Looks for: high short % of float, high days-to-cover,
    price starting to rise (above 20MA), volume increasing.
    Note: Not available for NSE — short data not reported.
    """
    results = []
    for s in stocks:
        if s.get("market") == "nse":
            continue  # short data not available for Indian stocks
        if s["short_pct"] < 10:
            continue  # not enough short interest
        th = _THRESHOLDS.get(s.get("market", "us"), _THRESHOLDS["us"])
        if s["price"] < th["penny_stock_squeeze"]:
            continue

        score = 0
        signals = []

        # Short interest
        if s["short_pct"] > 30:
            score += 35
            signals.append(f"{s['short_pct']:.0f}% of float shorted (extreme)")
        elif s["short_pct"] > 20:
            score += 25
            signals.append(f"{s['short_pct']:.0f}% of float shorted (high)")
        else:
            score += 15
            signals.append(f"{s['short_pct']:.0f}% of float shorted")

        # Days to cover
        if s["short_ratio"] > 8:
            score += 20
            signals.append(f"{s['short_ratio']:.0f} days to cover (very high)")
        elif s["short_ratio"] > 4:
            score += 12
            signals.append(f"{s['short_ratio']:.0f} days to cover")

        # Price rising (shorts getting squeezed)
        if s["chg_5d"] > 5:
            score += 15
            signals.append(f"Up {s['chg_5d']:.1f}% this week")
        elif s["chg_5d"] > 0:
            score += 5

        # Volume increasing
        if s["vol_ratio"] > 1.5:
            score += 10
            signals.append(f"Volume {s['vol_ratio']:.1f}x average")

        # Price above 20MA (trend turning)
        if s["dist_50ma"] > 0:
            score += 10
            signals.append("Above 50MA (trend turning bullish)")

        if score >= 30:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "short_squeeze"
            s["scan_label"] = "Short Squeeze"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="swing")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


def _score_momentum(stocks: list[dict]) -> list[dict]:
    """Stocks with strongest momentum / breakout setups.

    Looks for: price above all MAs, near 52-week highs,
    strong recent performance, expanding volume.
    """
    results = []
    for s in stocks:
        mkt = s.get("market", "us")
        th = _THRESHOLDS.get(mkt, _THRESHOLDS["us"])
        if s["market_cap"] < th["min_cap_momentum"]:
            continue
        if s["price"] < th["penny_stock_momentum"]:
            continue

        score = 0
        signals = []

        # Trend alignment (price > 20MA > 50MA > 200MA)
        if s["trend_score"] >= 4:
            score += 25
            signals.append("All MAs aligned bullish (golden cross)")
        elif s["trend_score"] >= 3:
            score += 15
            signals.append("Strong trend (above 50 & 200 MA)")
        else:
            continue  # not trending

        # Near 52-week high (breakout territory)
        if s["range_52w"] > 90:
            score += 25
            signals.append(f"Near 52wk high ({s['range_52w']:.0f}%)")
        elif s["range_52w"] > 75:
            score += 15
            signals.append(f"Upper 52wk range ({s['range_52w']:.0f}%)")

        # Recent performance
        if s["chg_20d"] > 10:
            score += 15
            signals.append(f"Up {s['chg_20d']:.0f}% in 20 days")
        elif s["chg_20d"] > 5:
            score += 8

        if s["chg_60d"] > 20:
            score += 10
            signals.append(f"Up {s['chg_60d']:.0f}% in 3 months")

        # RSI strong but not overbought
        if 55 <= s["rsi"] <= 75:
            score += 10
            signals.append(f"RSI {s['rsi']:.0f} (strong momentum)")

        # Volume confirmation
        if s["vol_ratio"] > 1.3:
            score += 5
            signals.append(f"Volume {s['vol_ratio']:.1f}x avg")

        if score >= 30:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "momentum"
            s["scan_label"] = "Momentum"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="swing")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


def _score_growth_10x(stocks: list[dict]) -> list[dict]:
    """Small/mid cap stocks with 10X potential.

    Looks for: high revenue growth, reasonable valuation relative
    to growth, small market cap with room to run.
    """
    results = []
    for s in stocks:
        mkt = s.get("market", "us")
        th = _THRESHOLDS.get(mkt, _THRESHOLDS["us"])
        if s["market_cap"] > th["large_cap"]:
            continue  # too big for 10X
        if s["market_cap"] < th["micro_cap"] * 0.4:
            continue  # too micro
        if s["price"] < th["penny_stock_growth"]:
            continue

        score = 0
        signals = []

        # Revenue growth
        if s["revenue_growth"] > 50:
            score += 30
            signals.append(f"Revenue growth {s['revenue_growth']:.0f}% (hyper-growth)")
        elif s["revenue_growth"] > 25:
            score += 20
            signals.append(f"Revenue growth {s['revenue_growth']:.0f}%")
        elif s["revenue_growth"] > 10:
            score += 10
            signals.append(f"Revenue growth {s['revenue_growth']:.0f}%")

        # Small cap = more upside room
        if s["market_cap"] < th["small_cap"]:
            score += 20
            signals.append(f"Small cap ({s['market_cap_label']})")
        elif s["market_cap"] < th["mid_cap"]:
            score += 12
            signals.append(f"Mid cap ({s['market_cap_label']})")

        # Valuation relative to growth (PEG-like)
        if 0 < s["ps_ratio"] < 5 and s["revenue_growth"] > 20:
            score += 15
            signals.append(f"P/S {s['ps_ratio']:.1f}x with {s['revenue_growth']:.0f}% growth")
        elif 0 < s["forward_pe"] < 20 and s["earnings_growth"] > 20:
            score += 15
            signals.append(f"Fwd P/E {s['forward_pe']:.0f}x with {s['earnings_growth']:.0f}% EPS growth")

        # Technical momentum (trend confirmation)
        if s["trend_score"] >= 3:
            score += 10
            signals.append("Uptrend confirmed")

        # Not a total disaster
        if s["chg_60d"] > 0:
            score += 5

        if score >= 25:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "growth_10x"
            s["scan_label"] = "10X Growth"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="swing")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


def _score_value(stocks: list[dict]) -> list[dict]:
    """Fundamentally undervalued stocks.

    Looks for: low P/E, low P/B, positive profit margins,
    reasonable growth, not a value trap (some momentum).
    """
    results = []
    for s in stocks:
        mkt = s.get("market", "us")
        th = _THRESHOLDS.get(mkt, _THRESHOLDS["us"])
        if s["market_cap"] < th["min_cap_value"]:
            continue
        if s["price"] < th["penny_stock_value"]:
            continue

        score = 0
        signals = []

        # Low P/E
        if 0 < s["forward_pe"] < 10:
            score += 25
            signals.append(f"Fwd P/E {s['forward_pe']:.0f}x (deep value)")
        elif 0 < s["forward_pe"] < 15:
            score += 15
            signals.append(f"Fwd P/E {s['forward_pe']:.0f}x (value)")
        elif s["forward_pe"] <= 0:
            pass  # no earnings data
        else:
            continue  # not cheap enough

        # Low P/B
        if 0 < s["pb_ratio"] < 1.5:
            score += 15
            signals.append(f"P/B {s['pb_ratio']:.1f}x (below book)")
        elif 0 < s["pb_ratio"] < 3:
            score += 8

        # Profitable
        if s["profit_margin"] > 15:
            score += 15
            signals.append(f"Profit margin {s['profit_margin']:.0f}%")
        elif s["profit_margin"] > 5:
            score += 8
            signals.append(f"Profitable ({s['profit_margin']:.0f}% margin)")

        # Not a value trap (some growth)
        if s["revenue_growth"] > 5:
            score += 10
            signals.append(f"Revenue growing {s['revenue_growth']:.0f}%")
        elif s["revenue_growth"] > 0:
            score += 5

        # Not in a death spiral
        if s["trend_score"] >= 2:
            score += 5
            signals.append("Not in downtrend")

        if score >= 25:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "value"
            s["scan_label"] = "Value"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="swing")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


def _build_trade_plan(s: dict, style: str = "swing") -> dict:
    """Build a beginner-friendly trade plan: buy zone, stop loss, targets.

    Only suggests LONG (buy) trades — short selling is too complex for beginners.
    Uses ATR to size the stop, then 2:1 and 3:1 reward-to-risk for targets.
    """
    price = s["price"]
    atr = price * s["atr_pct"] / 100  # convert % to absolute price units
    rsi = s["rsi"]
    trend = s["trend_score"]

    # ── Earnings blackout: skip trades into earnings ──
    # Swing trades are too long to hold through earnings volatility
    # Day trades within 1 day of earnings = lottery ticket, not a trade
    days_to_er = s.get("days_to_earnings")
    blackout_days = 7 if style == "swing" else 1
    if days_to_er is not None and 0 <= days_to_er <= blackout_days:
        return {
            "action": "wait",
            "reason": f"Earnings in {days_to_er} day{'s' if days_to_er != 1 else ''} — too risky, wait for the report",
        }

    # Skip overbought stocks — wait for a pullback to enter
    if rsi > 72:
        return {"action": "wait", "reason": "Overbought right now — wait for a pullback before buying"}
    # Skip downtrending stocks unless deeply oversold (mean reversion bounce)
    if trend <= 1 and rsi > 32:
        return {"action": "wait", "reason": "Downtrend without oversold signal — skip for now"}

    # Stop and target multiples (in ATRs) — day trades use tighter stops, swing wider
    if style == "day":
        stop_mult, t1_mult, t2_mult = 1.0, 1.5, 2.5
        hold_time = "1-3 days"
    else:
        stop_mult, t1_mult, t2_mult = 1.5, 2.5, 4.0
        hold_time = "1-4 weeks"

    # Entry: a tight range around the current price (±0.5%)
    entry_low = round(price * 0.995, 2)
    entry_high = round(price * 1.005, 2)

    # Stop loss: ATR-based, below current price
    stop_loss = round(price - (atr * stop_mult), 2)

    # Take-profit targets at 2:1 and 3:1 reward-to-risk
    target_1 = round(price + (atr * t1_mult), 2)
    target_2 = round(price + (atr * t2_mult), 2)

    # Per-share risk/reward
    risk = price - stop_loss
    reward_1 = target_1 - price
    reward_2 = target_2 - price

    return {
        "action": "buy",
        "hold_time": hold_time,
        "entry_low": entry_low,
        "entry_high": entry_high,
        "stop_loss": stop_loss,
        "target_1": target_1,
        "target_2": target_2,
        "risk_per_share": round(risk, 2),
        "reward_1_per_share": round(reward_1, 2),
        "reward_2_per_share": round(reward_2, 2),
        "risk_pct": round((risk / price) * 100, 1) if price > 0 else 0,
        "reward_1_pct": round((reward_1 / price) * 100, 1) if price > 0 else 0,
        "reward_2_pct": round((reward_2 / price) * 100, 1) if price > 0 else 0,
    }


def _score_day_trade(stocks: list[dict]) -> list[dict]:
    """Best day-trade setups (1-3 day horizon).

    Prioritises: high ATR% for movement, RSI at extremes for mean-reversion
    or strong intraday momentum, elevated volume for liquidity, near key MA
    levels for clean entries, and reasonable valuation context.
    """
    results = []
    for s in stocks:
        mkt = s.get("market", "us")
        th = _THRESHOLDS.get(mkt, _THRESHOLDS["us"])
        if s["market_cap"] < th["micro_cap"]:
            continue
        if s["price"] < th["penny_stock"]:
            continue
        # Day trades need liquidity
        if s["avg_volume"] < (200_000 if mkt == "us" else 500_000):
            continue

        score = 0
        signals = []

        # ── ATR (daily range = profit potential) ──
        if s["atr_pct"] > 3.5:
            score += 30
            signals.append(f"ATR {s['atr_pct']:.1f}% (high daily range)")
        elif s["atr_pct"] > 2.5:
            score += 22
            signals.append(f"ATR {s['atr_pct']:.1f}% (good range)")
        elif s["atr_pct"] > 1.8:
            score += 12
            signals.append(f"ATR {s['atr_pct']:.1f}%")
        else:
            continue  # not enough movement for day trading

        # ── RSI extremes (mean-reversion edge) ──
        if s["rsi"] < 25:
            score += 25
            signals.append(f"RSI {s['rsi']:.0f} (extreme oversold — bounce setup)")
        elif s["rsi"] < 35:
            score += 15
            signals.append(f"RSI {s['rsi']:.0f} (oversold)")
        elif s["rsi"] > 75:
            score += 20
            signals.append(f"RSI {s['rsi']:.0f} (overbought — fade/short setup)")
        elif s["rsi"] > 65:
            score += 8
            signals.append(f"RSI {s['rsi']:.0f} (strong momentum)")

        # ── Volume spike (institutional participation) ──
        if s["vol_ratio"] > 2.5:
            score += 20
            signals.append(f"Volume surge {s['vol_ratio']:.1f}x avg (unusual activity)")
        elif s["vol_ratio"] > 1.5:
            score += 12
            signals.append(f"Volume {s['vol_ratio']:.1f}x avg")
        elif s["vol_ratio"] > 1.0:
            score += 5

        # ── Near key MA (clear level to trade against) ──
        if abs(s["dist_50ma"]) < 2:
            score += 10
            signals.append("Pinned to 50MA (decision point)")
        elif abs(s["dist_200ma"]) < 2:
            score += 10
            signals.append("At 200MA (major support/resistance)")

        # ── Strong 1D / 5D move (catalyst in play) ──
        if abs(s["chg_1d"]) > 4:
            score += 12
            direction = "up" if s["chg_1d"] > 0 else "down"
            signals.append(f"Moved {abs(s['chg_1d']):.1f}% {direction} today")
        elif abs(s["chg_1d"]) > 2:
            score += 6

        if abs(s["chg_5d"]) > 8:
            score += 8
            signals.append(f"{'Up' if s['chg_5d'] > 0 else 'Down'} {abs(s['chg_5d']):.1f}% this week")

        # ── P/E context (avoid garbage) ──
        if 0 < s["forward_pe"] < 30:
            score += 5
            signals.append(f"P/E {s['forward_pe']:.0f}x")

        if score >= 35:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "day_trade"
            s["scan_label"] = "Day Trade"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="day")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


def _score_swing_trade(stocks: list[dict]) -> list[dict]:
    """Best swing-trade setups (5-20 day horizon).

    Prioritises: trend alignment, moderate ATR for steady moves, RSI in
    the sweet spot (not overbought), good risk/reward from key levels,
    solid fundamentals (P/E, margins), and volume confirmation.
    """
    results = []
    for s in stocks:
        mkt = s.get("market", "us")
        th = _THRESHOLDS.get(mkt, _THRESHOLDS["us"])
        if s["market_cap"] < th["micro_cap"]:
            continue
        if s["price"] < th["penny_stock"]:
            continue

        score = 0
        signals = []

        # ── Trend alignment (most important for swing) ──
        if s["trend_score"] == 4:
            score += 25
            signals.append("All MAs aligned bullish (golden cross)")
        elif s["trend_score"] == 3:
            score += 18
            signals.append("Strong uptrend (above 50 & 200MA)")
        elif s["trend_score"] == 2:
            score += 10
            signals.append("Moderate uptrend")
        elif s["trend_score"] <= 1:
            # Downtrend — only interesting if deeply oversold for reversal
            if s["rsi"] > 35:
                continue  # skip downtrending stocks that aren't oversold

        # ── RSI sweet spot ──
        if 30 <= s["rsi"] <= 45:
            score += 20
            signals.append(f"RSI {s['rsi']:.0f} (pullback in uptrend — ideal entry)")
        elif 45 < s["rsi"] <= 60:
            score += 12
            signals.append(f"RSI {s['rsi']:.0f} (mid-range, room to run)")
        elif s["rsi"] < 30:
            score += 18
            signals.append(f"RSI {s['rsi']:.0f} (oversold — reversal swing)")
        elif s["rsi"] > 70:
            score -= 5  # overbought, risky for new swing entry

        # ── ATR (enough movement but not too wild) ──
        if 1.5 <= s["atr_pct"] <= 4.0:
            score += 15
            signals.append(f"ATR {s['atr_pct']:.1f}% (good swing range)")
        elif 1.0 <= s["atr_pct"] < 1.5:
            score += 8
            signals.append(f"ATR {s['atr_pct']:.1f}% (moderate)")
        elif s["atr_pct"] > 4.0:
            score += 5
            signals.append(f"ATR {s['atr_pct']:.1f}% (volatile — size small)")

        # ── 52-week position (reward potential) ──
        if 20 <= s["range_52w"] <= 60:
            score += 10
            signals.append(f"Mid 52wk range ({s['range_52w']:.0f}%) — room to run")
        elif s["range_52w"] < 20:
            score += 8
            signals.append(f"Near 52wk low ({s['range_52w']:.0f}%) — mean reversion")
        elif s["range_52w"] > 85:
            score -= 5  # near highs, less upside

        # ── Volume confirmation ──
        if s["vol_ratio"] > 1.3:
            score += 8
            signals.append(f"Volume {s['vol_ratio']:.1f}x avg (confirmed)")

        # ── Recent momentum context ──
        if -5 <= s["chg_5d"] <= 0 and s["trend_score"] >= 3:
            score += 10
            signals.append(f"Pulled back {abs(s['chg_5d']):.1f}% in uptrend (dip buy)")
        elif s["chg_5d"] > 3 and s["trend_score"] >= 2:
            score += 5
            signals.append(f"Up {s['chg_5d']:.1f}% this week (momentum)")

        # ── Fundamentals (quality filter) ──
        if 0 < s["forward_pe"] < 25:
            score += 10
            signals.append(f"P/E {s['forward_pe']:.0f}x (reasonable)")
        elif 0 < s["forward_pe"] < 40:
            score += 5

        if s["profit_margin"] > 10:
            score += 5
            signals.append(f"Margin {s['profit_margin']:.0f}%")

        if s["revenue_growth"] > 10:
            score += 5
            signals.append(f"Revenue +{s['revenue_growth']:.0f}%")

        if score >= 30:
            s["scan_score"] = min(100, score)
            s["scan_type"] = "swing_trade"
            s["scan_label"] = "Swing Trade"
            s["signals"] = signals
            s["trade_plan"] = _build_trade_plan(s, style="swing")
            results.append(s)

    results.sort(key=lambda x: x["scan_score"], reverse=True)
    return results[:20]


# ── Main scan function ──

SCAN_MODES = {
    "mean_reversion": _score_mean_reversion,
    "short_squeeze": _score_short_squeeze,
    "momentum": _score_momentum,
    "growth_10x": _score_growth_10x,
    "value": _score_value,
    "day_trade": _score_day_trade,
    "swing_trade": _score_swing_trade,
}


def scan_market(mode: str, tickers: list[str] | None = None, market: str = "us") -> list[dict]:
    """Run a market scan.

    Args:
        mode: one of SCAN_MODES keys, or "all" for every mode
        tickers: optional override; defaults to CORE_UNIVERSE / NSE_CORE_UNIVERSE
        market: "us" or "nse"

    Returns:
        List of scored stock dicts
    """
    from src.scanner.universe import CORE_UNIVERSE, NSE_CORE_UNIVERSE

    if tickers is None:
        tickers = NSE_CORE_UNIVERSE if market == "nse" else CORE_UNIVERSE

    cache_key = f"market_{market}_{mode}_{'_'.join(sorted(tickers[:5]))}"
    cached = _get_cached(cache_key)
    if cached is not None:
        return cached

    logger.info("Market scan [%s] — %d tickers", mode, len(tickers))

    # ── Phase 1: Bulk price download (single HTTP call for all tickers) ──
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

    with ThreadPoolExecutor(max_workers=10) as pool:
        for ticker_name, info in pool.map(lambda t: _fetch_info(t), tickers):
            infos[ticker_name] = info

    # ── Phase 3: Analyze each stock ──
    stocks = []
    for t in tickers:
        try:
            if len(tickers) > 1:
                # Multi-ticker download has multi-level columns
                if t not in hist_data.columns.get_level_values(0):
                    continue
                th = hist_data[t].dropna()
            else:
                th = hist_data.dropna()

            result = _analyze_stock(t, th, infos.get(t, {}), market=market)
            if result:
                stocks.append(result)
        except Exception:
            logger.debug("Skipping %s", t)

    logger.info("Analyzed %d stocks successfully", len(stocks))

    # ── Phase 4: Score based on mode ──
    if mode == "all":
        all_results = []
        for scan_key, scan_fn in SCAN_MODES.items():
            if market == "nse" and scan_key == "short_squeeze":
                continue  # short data not available for Indian stocks
            all_results.extend(scan_fn(stocks))
        # Deduplicate by ticker, keep highest score
        seen = {}
        for r in sorted(all_results, key=lambda x: x["scan_score"], reverse=True):
            if r["ticker"] not in seen:
                seen[r["ticker"]] = r
        results = list(seen.values())[:30]
    elif mode in SCAN_MODES:
        results = SCAN_MODES[mode](stocks)
    else:
        results = []

    _set_cached(cache_key, results)
    return results
