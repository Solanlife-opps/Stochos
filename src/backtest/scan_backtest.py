"""Scan-level backtest engine.

For each historical day, replays the scan signal (using only data available
at that point — no lookahead), simulates the trade plan (entry/stop/T1/T2),
walks forward until exit, and records the outcome.

Aggregates across thousands of historical signals to produce honest metrics:
win rate, expectancy in R, Sharpe ratio, max drawdown, etc.
"""
from __future__ import annotations

import json
import logging
import math
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import yfinance as yf

logger = logging.getLogger(__name__)


# ─── Technical indicators (vectorised, no lookahead) ──────────────

def rolling_rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gains = delta.where(delta > 0, 0)
    losses = -delta.where(delta < 0, 0)
    avg_gain = gains.rolling(period).mean()
    avg_loss = losses.rolling(period).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    return 100 - (100 / (1 + rs))


def rolling_atr(high: pd.Series, low: pd.Series, close: pd.Series, period: int = 14) -> pd.Series:
    prev_close = close.shift(1)
    tr = pd.concat([
        (high - low).abs(),
        (high - prev_close).abs(),
        (low - prev_close).abs(),
    ], axis=1).max(axis=1)
    return tr.rolling(period).mean()


# ─── Signal definitions (point-in-time, no lookahead) ───────────────
#
# These are simplified versions of the live scan_market scorers that ONLY
# use OHLCV-derivable indicators (so they're cleanly replayable historically).
# We avoid fundamentals here because point-in-time fundamentals are messy.

def signal_swing_trade(df: pd.DataFrame, idx: int) -> dict | None:
    """Swing trade signal: trend pullback in uptrend.

    Conditions: above 50MA AND above 200MA AND RSI in 30-50 AND ATR > 1.5%.
    Returns trade plan dict if signal fires, None otherwise.
    """
    if idx < 200:
        return None
    close = df["Close"].iloc[idx]
    sma50 = df["Close"].iloc[idx - 50:idx + 1].mean()
    sma200 = df["Close"].iloc[idx - 200:idx + 1].mean()
    if close < sma50 or close < sma200:
        return None
    if sma50 < sma200:  # require golden cross
        return None

    rsi = df["_rsi"].iloc[idx]
    if pd.isna(rsi) or not (30 <= rsi <= 50):
        return None

    atr = df["_atr"].iloc[idx]
    atr_pct = (atr / close) * 100 if close > 0 else 0
    if atr_pct < 1.5:
        return None

    # Volume confirmation (current vs 20-day avg)
    vol_20 = df["Volume"].iloc[idx - 20:idx + 1].mean()
    vol_ratio = df["Volume"].iloc[idx] / vol_20 if vol_20 > 0 else 1
    if vol_ratio < 0.8:  # at least near-average volume
        return None

    # Trade plan using ATR-based stops/targets (matches live system)
    stop = close - 1.5 * atr
    t1 = close + 2.5 * atr
    t2 = close + 4.0 * atr
    return {
        "entry": close,
        "stop": stop,
        "t1": t1,
        "t2": t2,
        "max_hold_days": 28,  # 1-4 weeks
        "rsi": rsi,
        "atr_pct": atr_pct,
    }


def signal_mean_reversion(df: pd.DataFrame, idx: int) -> dict | None:
    """Mean reversion: oversold quality stock near 52w low."""
    if idx < 252:
        return None
    close = df["Close"].iloc[idx]
    rsi = df["_rsi"].iloc[idx]
    if pd.isna(rsi) or rsi >= 35:
        return None

    # 52-week range position (must be in bottom 30%)
    high_52w = df["Close"].iloc[idx - 252:idx + 1].max()
    low_52w = df["Close"].iloc[idx - 252:idx + 1].min()
    range_pct = (close - low_52w) / max(high_52w - low_52w, 0.01) * 100
    if range_pct > 30:
        return None

    atr = df["_atr"].iloc[idx]
    stop = close - 1.5 * atr
    t1 = close + 2.5 * atr
    t2 = close + 4.0 * atr
    return {
        "entry": close,
        "stop": stop,
        "t1": t1,
        "t2": t2,
        "max_hold_days": 28,
        "rsi": rsi,
        "range_pct": range_pct,
    }


def signal_momentum(df: pd.DataFrame, idx: int) -> dict | None:
    """Strong uptrend breakout — near 52w high, RSI strong but not extreme."""
    if idx < 252:
        return None
    close = df["Close"].iloc[idx]
    rsi = df["_rsi"].iloc[idx]
    if pd.isna(rsi) or not (55 <= rsi <= 75):
        return None

    sma50 = df["Close"].iloc[idx - 50:idx + 1].mean()
    sma200 = df["Close"].iloc[idx - 200:idx + 1].mean()
    if close < sma50 or sma50 < sma200:
        return None

    high_52w = df["Close"].iloc[idx - 252:idx + 1].max()
    if close < high_52w * 0.92:  # within 8% of 52w high
        return None

    atr = df["_atr"].iloc[idx]
    stop = close - 1.5 * atr
    t1 = close + 2.5 * atr
    t2 = close + 4.0 * atr
    return {
        "entry": close,
        "stop": stop,
        "t1": t1,
        "t2": t2,
        "max_hold_days": 28,
    }


def signal_covered_call(df: pd.DataFrame, idx: int) -> dict | None:
    """Covered call signal: own quality stock, sell 30-day OTM call for premium income.

    Trigger conditions (mirrors a sensible CC-screener gate):
      - Stock above 200MA (we want to own it long term)
      - RSI between 40 and 70 (not overbought, not crashing)
      - ATR% between 1.5% and 8% (need enough vol to earn premium, but not chaos)

    Returns a CC plan: { entry, strike, premium_estimate, dte } — NOT a stop/target plan.
    The simulate_cc_trade walker handles the assignment/expiry mechanic separately.
    """
    if idx < 200:
        return None
    close = df["Close"].iloc[idx]
    sma200 = df["Close"].iloc[idx - 200:idx + 1].mean()
    if close < sma200:
        return None

    rsi = df["_rsi"].iloc[idx]
    if pd.isna(rsi) or not (40 <= rsi <= 70):
        return None

    atr = df["_atr"].iloc[idx]
    atr_pct = (atr / close) * 100 if close > 0 else 0
    if atr_pct < 1.5 or atr_pct > 8:
        return None

    # ── Premium model (no real options chain in history; we approximate) ──
    # Sell a 5% OTM call with 30-day expiry.
    # Premium estimate using a simplified Black-Scholes-ish heuristic:
    #   monthly ATM premium ≈ stock_price × atr_pct% × 0.60
    #   OTM discount: 5% OTM ≈ 50% of ATM premium (empirically — verified vs market quotes)
    otm_pct = 5.0
    strike = close * (1 + otm_pct / 100)
    monthly_atm = close * (atr_pct / 100) * 0.60
    otm_factor = max(0.20, 1 - 0.10 * otm_pct)  # 5% OTM → 0.50
    premium = monthly_atm * otm_factor

    return {
        "type": "covered_call",
        "entry": close,
        "strike": strike,
        "premium": premium,
        "otm_pct": otm_pct,
        "dte": 30,
        "max_hold_days": 30,
        "atr_pct": atr_pct,
        "rsi": rsi,
    }


def simulate_cc_trade(df: pd.DataFrame, entry_idx: int, plan: dict) -> dict | None:
    """Walk forward 30 days, settle the CC at expiry.

    Outcome accounting (1R = 1% of capital, so equity curve = cumulative % return):
      - Stock < strike at expiry: kept full premium → pnl_pct = premium_pct + stock_return_pct
        (capped — if stock rallied to but not above strike, full appreciation counted)
      - Stock ≥ strike at expiry: assigned → pnl_pct = premium_pct + (strike - entry)/entry
        (capped upside, but max gain is premium + OTM%)
      - Stock dropped: pnl_pct = premium_pct + stock_return_pct (negative if drop > premium)
    """
    n = len(df)
    next_idx = entry_idx + 1
    if next_idx >= n:
        return None
    entry_open = df["Open"].iloc[next_idx]
    if pd.isna(entry_open) or entry_open <= 0:
        return None

    # Re-anchor strike + premium to the actual entry_open (close-anchored signal, open execution)
    strike = entry_open * (1 + plan["otm_pct"] / 100)
    premium = plan["premium"]  # premium is stable enough — using the close-time estimate
    premium_pct = (premium / entry_open) * 100

    max_hold = plan["max_hold_days"]
    end_idx = min(next_idx + max_hold, n - 1)
    hold_days = end_idx - next_idx
    close_at_expiry = df["Close"].iloc[end_idx]

    # Settle
    if close_at_expiry >= strike:
        # Assigned at strike — capped upside
        stock_return_pct = (strike - entry_open) / entry_open * 100
        exit_reason = "assigned"
    else:
        # Kept full premium, stock change is whatever happened
        stock_return_pct = (close_at_expiry - entry_open) / entry_open * 100
        exit_reason = "expired_otm" if close_at_expiry < strike else "at_strike"

    pnl_pct = premium_pct + stock_return_pct

    # R definition: 1R = 1% of capital. Equity curve sums to cumulative % return.
    r_multiple = pnl_pct

    return {
        "entry_date": df.index[next_idx].strftime("%Y-%m-%d"),
        "exit_date": df.index[end_idx].strftime("%Y-%m-%d"),
        "entry_price": round(float(entry_open), 2),
        "exit_price": round(float(close_at_expiry), 2),
        "strike": round(float(strike), 2),
        "premium": round(float(premium), 2),
        "premium_pct": round(float(premium_pct), 2),
        "stop": round(float(strike), 2),     # placeholder (no real stop in CC)
        "t1": round(float(strike), 2),       # placeholder
        "t2": round(float(strike), 2),       # placeholder
        "hold_days": int(hold_days),
        "exit_reason": exit_reason,
        "pnl_pct": round(float(pnl_pct), 2),
        "r_multiple": round(float(r_multiple), 2),
        "win": bool(pnl_pct > 0),
    }


SIGNALS = {
    "swing_trade": signal_swing_trade,
    "mean_reversion": signal_mean_reversion,
    "momentum": signal_momentum,
    "covered_call": signal_covered_call,
}

# Map mode → custom simulator (defaults to generic stop/target simulator)
SIMULATORS = {
    "covered_call": simulate_cc_trade,
}


# ─── Walk-forward trade simulator ──────────────────────────────────

def simulate_trade(df: pd.DataFrame, entry_idx: int, plan: dict) -> dict:
    """Walk forward from entry, exit on stop / target / max_hold.

    Entry is at the OPEN of the next day (entry_idx + 1).
    Returns a trade record with outcome.
    """
    n = len(df)
    next_idx = entry_idx + 1
    if next_idx >= n:
        return None  # no forward data to simulate

    # Entry at next day open (realistic — signal fires at close, we buy next morning)
    entry_open = df["Open"].iloc[next_idx]
    if pd.isna(entry_open) or entry_open <= 0:
        return None

    stop = plan["stop"]
    t1 = plan["t1"]
    t2 = plan["t2"]
    max_hold = plan["max_hold_days"]

    risk_per_share = entry_open - stop

    exit_idx = None
    exit_price = None
    exit_reason = None

    end_idx = min(next_idx + max_hold, n - 1)
    for i in range(next_idx, end_idx + 1):
        low = df["Low"].iloc[i]
        high = df["High"].iloc[i]
        close = df["Close"].iloc[i]

        # Conservative ordering: check stop first (worst-case fills)
        if low <= stop:
            exit_idx = i
            exit_price = stop
            exit_reason = "stop"
            break
        if high >= t2:
            exit_idx = i
            exit_price = t2
            exit_reason = "t2"
            break
        if high >= t1:
            # Hold for T2 — we modelled the strategy as letting winners run
            # (matches live behavior of showing 2:1 + 3:1 targets)
            # But if T1 hits and price retraces to near stop, we exit at T1
            # to be realistic. Simpler: take T1 on first touch.
            exit_idx = i
            exit_price = t1
            exit_reason = "t1"
            break

    # Timeout exit
    if exit_idx is None:
        exit_idx = end_idx
        exit_price = df["Close"].iloc[end_idx]
        exit_reason = "timeout"

    hold_days = exit_idx - next_idx
    pnl_pct = (exit_price - entry_open) / entry_open * 100 if entry_open > 0 else 0
    r_multiple = (exit_price - entry_open) / risk_per_share if risk_per_share > 0 else 0

    return {
        "entry_date": df.index[next_idx].strftime("%Y-%m-%d"),
        "exit_date": df.index[exit_idx].strftime("%Y-%m-%d"),
        "entry_price": round(float(entry_open), 2),
        "exit_price": round(float(exit_price), 2),
        "stop": round(float(stop), 2),
        "t1": round(float(t1), 2),
        "t2": round(float(t2), 2),
        "hold_days": int(hold_days),
        "exit_reason": exit_reason,
        "pnl_pct": round(float(pnl_pct), 2),
        "r_multiple": round(float(r_multiple), 2),
        "win": bool(pnl_pct > 0),
    }


# ─── Per-ticker backtest ──────────────────────────────────────────

def backtest_ticker(ticker: str, scan_mode: str, years: int = 5) -> list[dict]:
    """Backtest one ticker over `years` years for `scan_mode` signal."""
    signal_fn = SIGNALS.get(scan_mode)
    if not signal_fn:
        raise ValueError(f"Unknown scan_mode: {scan_mode}")
    simulator = SIMULATORS.get(scan_mode, simulate_trade)

    end = date.today()
    start = end - timedelta(days=int(years * 365 + 30))  # extra buffer for indicators

    try:
        df = yf.Ticker(ticker).history(start=start.isoformat(), end=end.isoformat(), auto_adjust=True)
        if df.empty or len(df) < 252:
            return []
    except Exception as e:
        logger.warning(f"yf fetch failed for {ticker}: {e}")
        return []

    # Pre-compute indicators
    df["_rsi"] = rolling_rsi(df["Close"], 14)
    df["_atr"] = rolling_atr(df["High"], df["Low"], df["Close"], 14)

    trades = []
    cooldown_until_idx = 0  # avoid taking overlapping signals on same name

    for idx in range(len(df) - 1):
        if idx < cooldown_until_idx:
            continue
        plan = signal_fn(df, idx)
        if not plan:
            continue
        trade = simulator(df, idx, plan)
        if trade:
            trade["ticker"] = ticker
            trades.append(trade)
            # Cooldown: don't re-enter same name until exit + 5 trading days
            cooldown_until_idx = idx + trade["hold_days"] + 5

    return trades


# ─── Aggregate across all tickers ──────────────────────────────────

def aggregate(trades: list[dict]) -> dict:
    """Compute headline metrics + per-year breakdown."""
    if not trades:
        return {"total_trades": 0}

    pnls = np.array([t["pnl_pct"] for t in trades])
    rs = np.array([t["r_multiple"] for t in trades])
    holds = np.array([t["hold_days"] for t in trades])
    wins = pnls[pnls > 0]
    losses = pnls[pnls <= 0]

    # Build cumulative R equity curve (sorted by exit date)
    by_exit = sorted(trades, key=lambda t: t["exit_date"])
    cum_r = []
    running = 0.0
    for t in by_exit:
        running += t["r_multiple"]
        cum_r.append({"date": t["exit_date"], "cumulative_r": round(running, 2)})

    # Max drawdown on R curve
    peak = 0.0
    max_dd = 0.0
    for p in cum_r:
        peak = max(peak, p["cumulative_r"])
        dd = peak - p["cumulative_r"]
        max_dd = max(max_dd, dd)

    # Sharpe (annualised, using R-multiples)
    sharpe = 0.0
    if rs.std() > 0:
        avg_hold = holds.mean()
        trades_per_year = 252 / max(avg_hold, 1)
        sharpe = (rs.mean() / rs.std()) * math.sqrt(trades_per_year)

    # Per-year breakdown
    by_year = {}
    for t in trades:
        year = t["exit_date"][:4]
        if year not in by_year:
            by_year[year] = {"trades": 0, "wins": 0, "total_r": 0.0}
        by_year[year]["trades"] += 1
        if t["win"]:
            by_year[year]["wins"] += 1
        by_year[year]["total_r"] += t["r_multiple"]
    yearly = [
        {
            "year": y,
            "trades": v["trades"],
            "win_rate": round(v["wins"] / v["trades"] * 100, 1) if v["trades"] else 0,
            "total_r": round(v["total_r"], 2),
        }
        for y, v in sorted(by_year.items())
    ]

    # Exit reason mix
    exit_mix = {"stop": 0, "t1": 0, "t2": 0, "timeout": 0}
    for t in trades:
        exit_mix[t["exit_reason"]] = exit_mix.get(t["exit_reason"], 0) + 1

    # Best/worst trades
    best = sorted(trades, key=lambda t: t["r_multiple"], reverse=True)[:5]
    worst = sorted(trades, key=lambda t: t["r_multiple"])[:5]

    # ── Per-ticker breakdown ── (used on recommendation cards: "this ticker
    # has worked X% of the time historically with this strategy")
    by_ticker = {}
    for t in trades:
        tk = t.get("ticker", "?")
        if tk not in by_ticker:
            by_ticker[tk] = {"trades": 0, "wins": 0, "total_r": 0.0, "best_r": -999.0, "worst_r": 999.0}
        by_ticker[tk]["trades"] += 1
        if t["win"]:
            by_ticker[tk]["wins"] += 1
        by_ticker[tk]["total_r"] += t["r_multiple"]
        by_ticker[tk]["best_r"] = max(by_ticker[tk]["best_r"], t["r_multiple"])
        by_ticker[tk]["worst_r"] = min(by_ticker[tk]["worst_r"], t["r_multiple"])
    per_ticker = {
        tk: {
            "ticker": tk,
            "trades": v["trades"],
            "win_rate": round(v["wins"] / v["trades"] * 100, 1) if v["trades"] else 0,
            "total_r": round(v["total_r"], 2),
            "avg_r": round(v["total_r"] / v["trades"], 2) if v["trades"] else 0,
            "best_r": round(v["best_r"], 2),
            "worst_r": round(v["worst_r"], 2),
        }
        for tk, v in by_ticker.items()
    }

    return {
        "total_trades": len(trades),
        "win_rate": round(len(wins) / len(trades) * 100, 1),
        "avg_pnl_pct": round(pnls.mean(), 2),
        "avg_win_pct": round(wins.mean(), 2) if len(wins) else 0,
        "avg_loss_pct": round(losses.mean(), 2) if len(losses) else 0,
        "avg_r": round(rs.mean(), 2),
        "expectancy_r": round(rs.mean(), 2),  # R-based expectancy is the cleanest metric
        "sharpe": round(sharpe, 2),
        "max_drawdown_r": round(max_dd, 2),
        "avg_hold_days": round(holds.mean(), 1),
        "best_r": round(rs.max(), 2),
        "worst_r": round(rs.min(), 2),
        "equity_curve": cum_r,
        "yearly": yearly,
        "exit_mix": exit_mix,
        "best_trades": best,
        "worst_trades": worst,
        # R-multiple histogram (buckets)
        "r_histogram": _histogram(rs),
        # Per-ticker breakdown — for showing "historical hit rate on this ticker" on cards
        "per_ticker": per_ticker,
    }


def _histogram(rs: np.ndarray) -> list[dict]:
    """Build bucket counts for R-multiple distribution chart."""
    buckets = [(-10, -3), (-3, -2), (-2, -1), (-1, 0), (0, 1), (1, 2), (2, 3), (3, 5), (5, 10)]
    labels = ["<-3", "-3 to -2", "-2 to -1", "-1 to 0", "0 to 1", "1 to 2", "2 to 3", "3 to 5", ">5"]
    counts = []
    for (lo, hi), lab in zip(buckets, labels):
        n = int(((rs > lo) & (rs <= hi)).sum())
        counts.append({"bucket": lab, "count": n})
    return counts


# ─── Top-level: backtest a scan mode across a universe ─────────────

def backtest_scan(scan_mode: str, tickers: list[str], years: int = 5, max_workers: int = 8) -> dict:
    """Run scan_mode backtest across all tickers in parallel.

    Returns aggregated metrics + sample trades.
    """
    start_time = time.time()
    logger.info(f"Backtesting {scan_mode} on {len(tickers)} tickers over {years}y...")

    all_trades = []
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for ticker, trades in zip(tickers, pool.map(lambda t: backtest_ticker(t, scan_mode, years), tickers)):
            all_trades.extend(trades)

    agg = aggregate(all_trades)
    agg["scan_mode"] = scan_mode
    agg["tickers_count"] = len(tickers)
    agg["years"] = years
    agg["generated_at"] = pd.Timestamp.now().isoformat()
    agg["duration_seconds"] = round(time.time() - start_time, 1)

    logger.info(
        f"Done: {agg['total_trades']} trades · "
        f"win rate {agg.get('win_rate', 0)}% · "
        f"avg R {agg.get('avg_r', 0)} · "
        f"took {agg['duration_seconds']}s"
    )
    return agg


# ─── CLI: run + save results ────────────────────────────────────────

def main():
    """Run all scan modes for US + NSE and save to /tmp/backtest_results.json."""
    from src.scanner.universe import CORE_UNIVERSE, NSE_CORE_UNIVERSE

    results = {
        "us": {},
        "nse": {},
        "generated_at": pd.Timestamp.now().isoformat(),
    }

    for mode in SIGNALS:
        print(f"\n=== US · {mode} ===")
        results["us"][mode] = backtest_scan(mode, CORE_UNIVERSE, years=5)
        print(f"=== NSE · {mode} ===")
        results["nse"][mode] = backtest_scan(mode, NSE_CORE_UNIVERSE, years=5)

    out_path = Path(os.environ.get("BACKTEST_RESULTS", "/tmp/backtest_results.json"))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w") as f:
        json.dump(results, f, indent=2, default=str)
    print(f"\nSaved to {out_path}")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    main()
