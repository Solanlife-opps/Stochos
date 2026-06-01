from __future__ import annotations

import copy
import logging
import os
import re
import sys
import threading
import time
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent.parent))

from datetime import date, timedelta

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from src.core.config import load_config
from src.core.enums import Market, StrategyType

logger = logging.getLogger(__name__)

from src.data.us_provider import USDataProvider
from src.data.nse_provider import NSEDataProvider
from src.screener.engine import ScreenerEngine
from src.backtest.engine import BacktestEngine
from src.api.indicators import (
    compute_bollinger_bands,
    compute_atr,
    detect_support_resistance,
    generate_signals,
)
from src.api.crypto import scan_crypto, analyze_crypto


def _validate_ticker(ticker: str) -> str:
    ticker = ticker.strip().upper()
    if not re.match(r'^[A-Z0-9.\-]{1,20}$', ticker):
        raise HTTPException(status_code=400, detail=f"Invalid ticker: {ticker}")
    return ticker


@lru_cache(maxsize=4)
def _cached_config(strategy_key: str = ""):
    if strategy_key:
        return load_config(StrategyType(strategy_key))
    return load_config()


app = FastAPI(title="Trading Bot API", version="1.0.0")

_CORS_ORIGINS = os.environ.get("CORS_ORIGINS", "").split(",") if os.environ.get("CORS_ORIGINS") else [
    "http://localhost:5173",
    "http://localhost:4173",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

_providers = {
    Market.US: USDataProvider(),
    Market.NSE: NSEDataProvider(),
}


_scan_cache: dict[str, tuple[float, list]] = {}
_scan_lock = threading.Lock()
_CACHE_TTL = 300
_CACHE_MAX = 50


def _cache_key(*parts) -> str:
    return "|".join(str(p) for p in parts)


def _get_cached(key: str):
    with _scan_lock:
        entry = _scan_cache.get(key)
        if entry and (time.time() - entry[0]) < _CACHE_TTL:
            return entry[1]
    return None


def _set_cached(key: str, data):
    with _scan_lock:
        _scan_cache[key] = (time.time(), data)
        if len(_scan_cache) > _CACHE_MAX:
            oldest = min(_scan_cache, key=lambda k: _scan_cache[k][0])
            del _scan_cache[oldest]


@app.get("/health")
def health():
    return {"status": "ok"}


class ScreenerResponse(BaseModel):
    ticker: str
    strike: float
    expiry: str
    dte: int
    bid: float
    ask: float
    mid_price: float
    premium_yield_pct: float
    annualized_yield_pct: float
    delta: float
    iv: float
    open_interest: int
    volume: int
    composite_score: float
    signal_strength: str
    iv_rank: float
    otm_pct: float
    strategy: str = ""
    # New enriched fields
    sector: str = ""
    next_earnings: str = ""        # ISO date or empty
    ex_dividend: str = ""          # ISO date or empty
    trend_above_50ma: bool | None = None
    fifty_two_week_pct: float | None = None  # 0-100, position in 52-week range
    criteria_details: list[dict] = []  # individual criterion scores for transparency


class BacktestResponse(BaseModel):
    metrics: dict
    trades: list[dict]
    equity_curve: list[dict]


class WatchlistResponse(BaseModel):
    us: list[str]
    nse: list[str]


@app.get("/api/watchlist", response_model=WatchlistResponse)
def get_watchlist():
    config = copy.deepcopy(_cached_config())
    wl = config.get("watchlists", {})
    return WatchlistResponse(us=wl.get("us", []), nse=wl.get("nse", []))


_STRATEGY_LABELS = {
    "covered_call": "Covered Call",
    "naked_call": "Naked Call",
    "leaps_pmcc": "LEAPS / PMCC",
}


def _format_results(results, strategy_key: str = "") -> list[ScreenerResponse]:
    label = _STRATEGY_LABELS.get(strategy_key, strategy_key)
    formatted = []
    for r in results:
        u = r.option.underlying
        # 52-week range position
        range_pct = None
        if u.fifty_two_week_high > u.fifty_two_week_low > 0:
            range_pct = round(((u.current_price - u.fifty_two_week_low) / (u.fifty_two_week_high - u.fifty_two_week_low)) * 100, 1)

        # Trend
        above_50ma = None
        if u.fifty_day_ma > 0:
            above_50ma = u.current_price >= u.fifty_day_ma

        # Criteria breakdown for transparency
        criteria_details = [
            {"name": cr.name, "score": round(cr.score, 1), "passed": cr.passed, "reason": cr.reason}
            for cr in r.criteria_results
        ]

        formatted.append(ScreenerResponse(
            ticker=u.ticker,
            strike=r.option.strike,
            expiry=r.option.expiry.isoformat(),
            dte=r.option.days_to_expiry,
            bid=r.option.bid,
            ask=r.option.ask,
            mid_price=r.option.mid_price,
            premium_yield_pct=round(r.option.premium_yield_pct, 2),
            annualized_yield_pct=round(r.option.annualized_yield_pct, 1),
            delta=round(r.option.delta, 3),
            iv=round(r.option.implied_volatility, 1),
            open_interest=r.option.open_interest,
            volume=r.option.volume,
            composite_score=round(r.composite_score, 1),
            signal_strength=r.signal_strength.value,
            iv_rank=round(r.iv_rank, 1),
            otm_pct=round(r.option.otm_pct, 2),
            strategy=label,
            sector=u.sector,
            next_earnings=u.next_earnings_date.isoformat() if u.next_earnings_date else "",
            ex_dividend=u.ex_dividend_date.isoformat() if u.ex_dividend_date else "",
            trend_above_50ma=above_50ma,
            fifty_two_week_pct=range_pct,
            criteria_details=criteria_details,
        ))
    return formatted


def _prewarm_tickers(provider, tickers: list[str]):
    """Pre-fetch metadata + historical data for all tickers in parallel.

    This warms the provider's internal caches so that when the screener
    engine processes each ticker, the expensive HTTP calls are already done.
    Cuts total scan time roughly in half because all 3 strategies share
    the same underlying ticker data.

    Uses fewer workers for NSE to avoid yfinance crumb conflicts.
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed
    from src.core.enums import Market

    is_nse = isinstance(provider, _providers[Market.NSE].__class__) if Market.NSE in _providers else False
    max_workers = 3 if is_nse else 10

    def _warm_one(t: str):
        try:
            provider._get_meta(t)            # price + fundamentals + calendar
            provider.get_historical_prices(t) # for IV rank computation
        except Exception:
            logger.debug("Prewarm failed for %s", t)

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        list(pool.map(_warm_one, tickers))


@app.get("/api/scan/top", response_model=list[ScreenerResponse])
def scan_top_opportunities(
    market: str = Query("us"),
    top: int = Query(20, ge=1, le=100),
    min_dte: int = Query(None, ge=1, le=730, description="Minimum days to expiry"),
    max_dte: int = Query(None, ge=1, le=730, description="Maximum days to expiry"),
):
    from concurrent.futures import ThreadPoolExecutor, as_completed

    ck = _cache_key("scan_top", market, min_dte, max_dte)
    cached = _get_cached(ck)
    if cached is not None:
        return cached[:top]

    try:
        mkt = Market(market)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid market: {market}")
    provider = _providers[mkt]

    # ── Phase 1: Pre-warm all ticker data in parallel (10 threads) ──
    watchlists = _cached_config().get("watchlists", {})
    tickers = watchlists.get(mkt.value, [])
    _prewarm_tickers(provider, tickers)

    # ── Phase 2: Run all 3 strategies in parallel (data already cached) ──
    def _scan_strategy(strat: StrategyType) -> list[ScreenerResponse]:
        try:
            config = copy.deepcopy(_cached_config(strat.value))
            config.setdefault("alerts", {})["top_n_results"] = 50
            if min_dte is not None:
                config.setdefault("screening", {}).setdefault("dte", {})["min"] = min_dte
            if max_dte is not None:
                config.setdefault("screening", {}).setdefault("dte", {})["max"] = max_dte
            engine = ScreenerEngine(provider, config)
            results = engine.screen_watchlist(mkt, strat)
            return _format_results(results, strat.value)
        except Exception as e:
            logger.exception(f"Strategy {strat} failed")
            return []

    all_results: list[ScreenerResponse] = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(_scan_strategy, strat): strat for strat in StrategyType}
        for future in as_completed(futures):
            all_results.extend(future.result())

    all_results.sort(key=lambda r: r.composite_score, reverse=True)
    _set_cached(ck, all_results)
    return all_results[:top]


@app.get("/api/screen", response_model=list[ScreenerResponse])
def screen_options(
    market: str = Query("us", description="us or nse"),
    strategy: str = Query("covered_call", description="covered_call, naked_call, or leaps_pmcc"),
    ticker: str | None = Query(None, description="Single ticker or None for full watchlist"),
    top: int = Query(20, ge=1, le=100, description="Max results"),
    min_dte: int = Query(None, ge=1, le=730, description="Minimum days to expiry"),
    max_dte: int = Query(None, ge=1, le=730, description="Maximum days to expiry"),
):
    ck = _cache_key("screen", market, strategy, ticker, min_dte, max_dte)
    cached = _get_cached(ck)
    if cached is not None:
        return cached[:top]

    try:
        mkt = Market(market)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid market: {market}")
    strat = StrategyType(strategy)
    config = copy.deepcopy(_cached_config(strat.value))
    config.setdefault("alerts", {})["top_n_results"] = top
    if min_dte is not None:
        config.setdefault("screening", {}).setdefault("dte", {})["min"] = min_dte
    if max_dte is not None:
        config.setdefault("screening", {}).setdefault("dte", {})["max"] = max_dte

    provider = _providers[mkt]
    engine = ScreenerEngine(provider, config)

    if ticker:
        ticker = _validate_ticker(ticker)
        results = engine.screen_ticker(ticker, strat)
    else:
        results = engine.screen_watchlist(mkt, strat)

    formatted = _format_results(results, strat.value)
    _set_cached(ck, formatted)
    return formatted[:top]


@app.get("/api/backtest", response_model=BacktestResponse)
def run_backtest(
    market: str = Query("us"),
    strategy: str = Query("covered_call"),
    ticker: str = Query("AAPL"),
    days: int = Query(365, ge=30, le=1825),
    capital: int = Query(100000, ge=1000, le=10000000),
):
    ticker = _validate_ticker(ticker)
    try:
        mkt = Market(market)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid market: {market}")
    strat = StrategyType(strategy)
    config = copy.deepcopy(_cached_config(strat.value))

    provider = _providers[mkt]
    engine = BacktestEngine(provider, config, strat, mkt)

    end_date = date.today()
    start_date = end_date - timedelta(days=days)

    tickers = [t.strip() for t in ticker.split(",")]
    results = engine.run(tickers, start_date, end_date, initial_capital=capital)

    equity_curve = [
        {"date": s["date"], "value": s["cash"]}
        for s in results.get("snapshots", [])
    ]

    return BacktestResponse(
        metrics=results.get("metrics", {}),
        trades=results.get("trades", []),
        equity_curve=equity_curve,
    )


@app.get("/api/tickers/price")
def get_ticker_price(ticker: str = Query(...), market: str = Query("us")):
    ticker = _validate_ticker(ticker)
    try:
        mkt = Market(market)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid market: {market}")
    provider = _providers[mkt]
    price = provider.get_current_price(ticker)
    return {"ticker": ticker, "price": price, "market": market}


def _fetch_chart_history(ticker: str, days: int):
    """Shared helper: fetch yfinance history for chart endpoints."""
    import yfinance as yf

    ticker = _validate_ticker(ticker)
    end = date.today()
    start = end - timedelta(days=days)

    try:
        tkr = yf.Ticker(ticker)
        hist = tkr.history(start=start.isoformat(), end=end.isoformat())
    except Exception as e:
        logger.exception(f"yfinance fetch failed for {ticker}")
        raise HTTPException(status_code=502, detail="Could not fetch data")

    return hist


def _build_chart_data(hist) -> dict:
    """Build OHLC + bollinger + ATR from history DataFrame."""
    if hist.empty:
        return {"ohlc": [], "bollinger": [], "atr": []}

    ohlc = []
    for idx, row in hist.iterrows():
        d = idx.strftime("%Y-%m-%d") if hasattr(idx, "strftime") else str(idx)
        ohlc.append({
            "time": d,
            "open": round(float(row["Open"]), 2),
            "high": round(float(row["High"]), 2),
            "low": round(float(row["Low"]), 2),
            "close": round(float(row["Close"]), 2),
            "volume": int(row["Volume"]),
        })

    bb = compute_bollinger_bands(hist["Close"])
    atr_data = compute_atr(hist["High"], hist["Low"], hist["Close"])

    return {"ohlc": ohlc, "bollinger": bb, "atr": atr_data}


def _build_chart_levels(hist) -> dict:
    """Build support/resistance levels from history DataFrame."""
    if hist.empty:
        return {"support": [], "resistance": [], "current_price": 0}
    return detect_support_resistance(hist["Close"])


def _build_chart_signals(hist) -> list:
    """Build trading signals from history DataFrame."""
    if hist.empty:
        return []
    bb = compute_bollinger_bands(hist["Close"])
    return generate_signals(hist["Close"], bb)


@app.get("/api/chart/full")
def get_chart_full(
    ticker: str = Query("AAPL"),
    market: str = Query("us"),
    days: int = Query(365, ge=7, le=1825),
):
    hist = _fetch_chart_history(ticker, days)
    return {
        "data": _build_chart_data(hist),
        "levels": _build_chart_levels(hist),
        "signals": _build_chart_signals(hist),
    }


@app.get("/api/chart/data")
def get_chart_data(
    ticker: str = Query("AAPL"),
    market: str = Query("us"),
    days: int = Query(365, ge=7, le=1825),
):
    hist = _fetch_chart_history(ticker, days)
    return _build_chart_data(hist)


@app.get("/api/chart/levels")
def get_chart_levels(
    ticker: str = Query("AAPL"),
    market: str = Query("us"),
    days: int = Query(365, ge=7, le=1825),
):
    hist = _fetch_chart_history(ticker, days)
    return _build_chart_levels(hist)


@app.get("/api/chart/signals")
def get_chart_signals(
    ticker: str = Query("AAPL"),
    market: str = Query("us"),
    days: int = Query(365, ge=7, le=1825),
):
    hist = _fetch_chart_history(ticker, days)
    return _build_chart_signals(hist)


@app.get("/api/crypto/scan")
def crypto_scan():
    config = copy.deepcopy(_cached_config())
    categories = config.get("crypto", {}).get("categories", [])

    if not categories:
        return [{"name": "All", "description": "", "coins": scan_crypto(["BTC-USD", "ETH-USD", "SOL-USD"])}]

    from concurrent.futures import ThreadPoolExecutor

    coin_meta = {}
    all_tickers = []
    for cat in categories:
        for coin in cat.get("coins", []):
            t = coin["ticker"]
            all_tickers.append(t)
            coin_meta[t] = {
                "dau": coin.get("dau", "N/A"),
                "revenue": coin.get("revenue", "N/A"),
                "note": coin.get("note", ""),
            }

    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = {pool.submit(analyze_crypto, t): t for t in all_tickers}
        signals = {}
        for future in futures:
            t = futures[future]
            try:
                result = future.result()
                if result:
                    result["dau"] = coin_meta[t]["dau"]
                    result["revenue"] = coin_meta[t]["revenue"]
                    result["note"] = coin_meta[t]["note"]
                    signals[t] = result
            except Exception as e:
                logger.exception(f"Crypto analysis failed for {t}")
                continue

    result = []
    for cat in categories:
        cat_coins = []
        for coin in cat.get("coins", []):
            t = coin["ticker"]
            if t in signals:
                cat_coins.append(signals[t])
        cat_coins.sort(key=lambda x: abs(x["score"]), reverse=True)
        result.append({
            "name": cat["name"],
            "description": cat.get("description", ""),
            "coins": cat_coins,
        })

    return result


@app.get("/api/crypto/analyze")
def crypto_analyze(ticker: str = Query("BTC-USD")):
    ticker = _validate_ticker(ticker)
    result = analyze_crypto(ticker)
    if result is None:
        return {"error": "Could not fetch data for " + ticker}
    return result


# ═══════════════════════════════════════
# Market-Wide Opportunity Scanner
# ═══════════════════════════════════════

class MarketScanResult(BaseModel):
    ticker: str
    name: str
    price: float
    sector: str
    market_cap: float
    market_cap_label: str
    scan_score: float
    scan_type: str
    scan_label: str
    signals: list[str]
    market: str = "us"
    currency: str = "USD"
    # Technical
    rsi: float
    sma50: float
    sma200: float
    dist_50ma: float
    dist_200ma: float
    range_52w: float
    atr_pct: float
    vol_ratio: float
    avg_volume: int
    trend_score: int
    # Performance
    chg_1d: float
    chg_5d: float
    chg_20d: float
    chg_60d: float
    # Short data
    short_ratio: float
    short_pct: float
    # Fundamentals
    revenue_growth: float
    earnings_growth: float
    forward_pe: float
    ps_ratio: float
    pb_ratio: float
    profit_margin: float
    beta: float
    # Earnings (used by trade plan for blackout logic + UI display)
    days_to_earnings: int | None = None
    earnings_date: str = ""
    # Beginner-friendly trade plan
    trade_plan: dict | None = None


@app.get("/api/scan/market", response_model=list[MarketScanResult])
def scan_market_opportunities(
    mode: str = Query("all", description="Scan mode: all, mean_reversion, short_squeeze, momentum, growth_10x, value"),
    top: int = Query(20, ge=1, le=50),
    universe: str = Query("core", description="core or full"),
    market: str = Query("us", description="us or nse"),
):
    """Scan the market for opportunities across multiple strategies."""
    from src.scanner.market_scanner import scan_market, SCAN_MODES
    from src.scanner.universe import CORE_UNIVERSE, FULL_UNIVERSE, NSE_CORE_UNIVERSE, NSE_FULL_UNIVERSE

    valid_modes = list(SCAN_MODES.keys()) + ["all"]
    if mode not in valid_modes:
        raise HTTPException(status_code=400, detail=f"Invalid mode: {mode}. Valid: {valid_modes}")

    if market not in ("us", "nse"):
        raise HTTPException(status_code=400, detail=f"Invalid market: {market}. Valid: us, nse")

    # Short squeeze not available for NSE
    if market == "nse" and mode == "short_squeeze":
        return []

    if market == "nse":
        tickers = NSE_FULL_UNIVERSE if universe == "full" else NSE_CORE_UNIVERSE
    else:
        tickers = FULL_UNIVERSE if universe == "full" else CORE_UNIVERSE

    results = scan_market(mode, tickers, market=market)
    return results[:top]


# ═══════════════════════════════════════
# Covered Call Calculator — AI-assisted picker
# ═══════════════════════════════════════

class CCCalculatorRequest(BaseModel):
    ticker: str
    market: str = "us"
    risk_profile: str = "balanced"  # conservative | balanced | aggressive
    timeframe: str = "monthly"       # weekly | monthly | any
    capital: float | None = None     # optional


class CCOption(BaseModel):
    strike: float
    expiry: str
    dte: int
    premium: float                   # mid price
    premium_total: float             # premium × 100 (per contract)
    static_return_pct: float         # if stock unchanged (just keep premium)
    if_called_return_pct: float      # if assigned (premium + capital gain)
    annualized_return_pct: float
    probability_of_profit: float     # 0-100, % chance of full premium
    downside_protection_pct: float   # % stock can fall before breakeven
    breakeven: float
    otm_pct: float
    delta: float
    iv: float
    iv_rank: float
    open_interest: int
    volume: int
    ai_score: float                  # 0-100, composite for this risk profile
    recommendation: str = ""         # "best_pick" | "alternative" | ""


class CCCalculatorResponse(BaseModel):
    ticker: str
    current_price: float
    risk_profile: str
    timeframe: str
    options: list[CCOption]
    best_pick_index: int             # index in options[] of the AI's top choice
    ai_reasoning: str = ""           # plain-English explanation
    ai_loading: bool = False         # true when ai_reasoning not yet generated
    warnings: list[str] = []         # earnings risk, trend, etc.


def _risk_otm_range(risk_profile: str) -> tuple[float, float]:
    """Return (min_otm_pct, max_otm_pct) for a given risk profile."""
    return {
        "conservative": (5.0, 15.0),
        "balanced": (2.0, 6.0),
        "aggressive": (0.0, 2.0),
    }.get(risk_profile, (2.0, 6.0))


def _timeframe_dte_range(timeframe: str) -> tuple[int, int]:
    """Return (min_dte, max_dte) for a given timeframe preference."""
    return {
        "weekly": (3, 10),
        "monthly": (20, 45),
        "any": (3, 60),
    }.get(timeframe, (20, 45))


def _ai_score(opt: CCOption, risk_profile: str) -> float:
    """Composite score for ranking. Different weights per risk profile."""
    # Normalize each metric to 0-100
    yield_score = min(100, opt.annualized_return_pct * 2)        # 50% ann = 100
    prob_score = opt.probability_of_profit                        # already 0-100
    protection_score = min(100, opt.downside_protection_pct * 5)  # 20% buffer = 100

    if risk_profile == "conservative":
        return round(0.20 * yield_score + 0.55 * prob_score + 0.25 * protection_score, 1)
    elif risk_profile == "aggressive":
        return round(0.60 * yield_score + 0.25 * prob_score + 0.15 * protection_score, 1)
    else:  # balanced
        return round(0.35 * yield_score + 0.45 * prob_score + 0.20 * protection_score, 1)


@app.post("/api/calculator/covered-call", response_model=CCCalculatorResponse)
def calculator_covered_call(req: CCCalculatorRequest):
    """AI-assisted Covered Call calculator.

    Takes a stock + risk profile + timeframe, returns ranked CC options with
    Probability of Profit, Static Return, If-Called Return, Annualized Return,
    Downside Protection, Breakeven — plus an AI top-pick recommendation.
    """
    ticker = _validate_ticker(req.ticker)
    try:
        mkt = Market(req.market)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid market: {req.market}")

    provider = _providers[mkt]
    current_price = provider.get_current_price(ticker)
    if not current_price or current_price <= 0:
        raise HTTPException(status_code=404, detail=f"Could not fetch price for {ticker}")

    # Run the screener for this ticker (covered call strategy)
    # User explicitly picked this ticker — loosen the strict pass/fail filters
    # so they can see what's available with warnings, not get an empty result.
    config = copy.deepcopy(_cached_config("covered_call"))
    config.setdefault("alerts", {})["top_n_results"] = 100  # get all candidates

    # Set DTE range based on timeframe
    min_dte, max_dte = _timeframe_dte_range(req.timeframe)
    config.setdefault("screening", {}).setdefault("dte", {})["min"] = min_dte
    config["screening"]["dte"]["max"] = max_dte
    # Widen the "ideal" DTE so scoring doesn't punish edge values
    config["screening"]["dte"]["ideal_range"] = [min_dte, max_dte]

    # Loosen OTM filter (we'll filter post-hoc by risk profile)
    # Config key is `otm_buffer` (not `otm_pct`)
    if "otm_buffer" in config.get("screening", {}):
        config["screening"]["otm_buffer"]["min_pct"] = 0
        config["screening"]["otm_buffer"]["max_pct"] = 30
        config["screening"]["otm_buffer"]["ideal_range"] = [0, 30]

    # Loosen earnings filter — user picked this ticker on purpose
    # We'll surface earnings risk via a warning in the UI instead of hiding options
    config["screening"].setdefault("earnings", {})["buffer_days"] = 0

    # Don't require trending up — let user see CC options on any stock they own
    config["screening"].setdefault("trend", {})["require_above_50ma"] = False

    # Loosen premium yield minimum — even small premiums are valid trade-offs
    if "premium_yield_pct" in config["screening"]:
        config["screening"]["premium_yield_pct"]["min"] = 0.1

    engine = ScreenerEngine(provider, config)
    results = engine.screen_ticker(ticker, StrategyType.COVERED_CALL)

    if not results:
        raise HTTPException(
            status_code=404,
            detail=f"No covered call options found for {ticker}. The options chain may be unavailable, or all strikes failed pre-filtering. Try a different ticker.",
        )

    # Filter by risk profile OTM range
    min_otm, max_otm = _risk_otm_range(req.risk_profile)
    filtered = [
        r for r in results
        if min_otm <= r.option.otm_pct <= max_otm
    ]
    # If too few in range, widen
    if len(filtered) < 3:
        filtered = sorted(results, key=lambda r: abs(r.option.otm_pct - (min_otm + max_otm) / 2))[:8]

    # Build CCOption rows
    options: list[CCOption] = []
    for r in filtered[:8]:
        opt = r.option
        premium = opt.mid_price
        strike = opt.strike

        # Static return: just keep premium, stock unchanged
        static_return = (premium / current_price) * 100 if current_price > 0 else 0

        # If-called return: premium + (strike - current_price)
        if_called_profit = premium + max(0, strike - current_price)
        if_called_return = (if_called_profit / current_price) * 100 if current_price > 0 else 0

        # Annualized: scale by DTE
        ann_return = (static_return * 365 / opt.days_to_expiry) if opt.days_to_expiry > 0 else 0

        # Probability of profit ≈ 1 - |delta| (standard approximation)
        prob_profit = max(0, min(100, (1 - abs(opt.delta)) * 100))

        # Downside protection: stock can fall to (current - premium) before breakeven
        breakeven = current_price - premium
        protection_pct = ((current_price - breakeven) / current_price) * 100 if current_price > 0 else 0

        cc = CCOption(
            strike=round(strike, 2),
            expiry=opt.expiry.isoformat(),
            dte=opt.days_to_expiry,
            premium=round(premium, 2),
            premium_total=round(premium * 100, 2),
            static_return_pct=round(static_return, 2),
            if_called_return_pct=round(if_called_return, 2),
            annualized_return_pct=round(ann_return, 1),
            probability_of_profit=round(prob_profit, 1),
            downside_protection_pct=round(protection_pct, 2),
            breakeven=round(breakeven, 2),
            otm_pct=round(opt.otm_pct, 2),
            delta=round(opt.delta, 3),
            iv=round(opt.implied_volatility, 1),
            iv_rank=round(r.iv_rank, 1),
            open_interest=opt.open_interest,
            volume=opt.volume,
            ai_score=0,  # filled below
        )
        cc.ai_score = _ai_score(cc, req.risk_profile)
        options.append(cc)

    # Sort by AI score descending
    options.sort(key=lambda o: o.ai_score, reverse=True)

    # Mark best pick
    if options:
        options[0].recommendation = "best_pick"
        for o in options[1:3]:
            o.recommendation = "alternative"

    best_idx = 0 if options else -1

    # Build warnings from the underlying screener criteria (earnings, trend, etc.)
    warnings = []
    if results:
        sample = results[0]
        u = sample.option.underlying
        # Earnings risk
        if u.next_earnings_date:
            from datetime import date as _date
            days_to_er = (u.next_earnings_date - _date.today()).days
            if 0 <= days_to_er <= 30:
                warnings.append(
                    f"⚠️ Earnings in {days_to_er} day{'s' if days_to_er != 1 else ''} "
                    f"({u.next_earnings_date.isoformat()}) — IV may crush after the report, "
                    f"and a surprise move can blow through your strike."
                )
        # Trend
        if u.fifty_day_ma > 0 and u.current_price < u.fifty_day_ma:
            warnings.append(
                f"⚠️ {ticker} is below its 50-day moving average. "
                f"Selling covered calls in a downtrend can cap your recovery if it bounces."
            )
        # Ex-dividend
        if u.ex_dividend_date:
            from datetime import date as _date
            days_to_div = (u.ex_dividend_date - _date.today()).days
            if 0 <= days_to_div <= 14:
                warnings.append(
                    f"💰 Ex-dividend in {days_to_div} day{'s' if days_to_div != 1 else ''} — "
                    f"early assignment risk if your call is ITM the day before."
                )

    return CCCalculatorResponse(
        ticker=ticker,
        current_price=round(current_price, 2),
        risk_profile=req.risk_profile,
        timeframe=req.timeframe,
        options=options,
        best_pick_index=best_idx,
        ai_reasoning="",  # generated separately via streaming endpoint
        ai_loading=True,
        warnings=warnings,
    )


@app.post("/api/calculator/covered-call/ai-reasoning")
async def calculator_cc_ai_reasoning(req: CCCalculatorRequest):
    """Generate an AI explanation for why the top CC is the best pick.

    Streamed via SSE so the user sees the reasoning as it's written.
    """
    from src.agent.service import stream_chat

    # First run the calculator to get the candidates
    result = calculator_covered_call(req)
    if not result.options:
        raise HTTPException(status_code=404, detail="No CC candidates to analyze")

    best = result.options[0]
    sym = "₹" if req.market == "nse" else "$"

    # Build a compact prompt with the top 5 candidates
    candidates_str = "\n".join([
        f"  {i+1}. Strike {sym}{o.strike} @ {o.dte}d DTE — "
        f"Premium {sym}{o.premium} · Static return {o.static_return_pct}% · "
        f"Annualized {o.annualized_return_pct}% · "
        f"P(profit) {o.probability_of_profit}% · "
        f"Downside protection {o.downside_protection_pct}% · "
        f"OTM {o.otm_pct}% · Delta {o.delta} · IV rank {o.iv_rank}"
        for i, o in enumerate(result.options[:5])
    ])

    user_msg = (
        f"I'm looking at covered calls for {req.ticker} at {sym}{result.current_price}. "
        f"My risk profile is {req.risk_profile} and I want {req.timeframe} expirations. "
        f"Here are the top candidates ranked by your scoring:\n\n{candidates_str}\n\n"
        f"In 4-6 sentences, explain why #1 (strike {sym}{best.strike}, {best.dte}d) is the best pick "
        f"for my profile — compare it specifically to #2 and #3, and note what I should watch out for. "
        f"Use plain English, no jargon. Don't restate the numbers — interpret them."
    )

    messages = [{"role": "user", "content": user_msg}]

    return StreamingResponse(
        stream_chat(messages, market_context=""),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ═══════════════════════════════════════
# Edge Lab — 5-year scan backtest results
# ═══════════════════════════════════════

@app.get("/api/edge-lab/results")
def edge_lab_results(market: str = Query("us"), mode: str = Query("swing_trade")):
    """Return cached 5-year backtest results for a scan mode.

    Reads from a precomputed JSON file. The file is generated by running
    `python3 -m src.backtest.scan_backtest` (CLI) and bundled with the
    container. Falls back to live backtest if the cache file is missing
    (slow — first call may take 5-10 min).
    """
    import json as _json
    from pathlib import Path as _P

    # Look for bundled results in known locations
    candidates = [
        _P(__file__).parent.parent.parent / "backtest_results.json",
        _P("/app/backtest_results.json"),
        _P("/tmp/backtest_results.json"),
    ]
    for path in candidates:
        if path.exists():
            try:
                with open(path) as f:
                    data = _json.load(f)
                result = data.get(market, {}).get(mode)
                if result:
                    return result
            except Exception as e:
                logger.exception(f"Failed reading {path}")

    raise HTTPException(
        status_code=404,
        detail=f"No cached backtest for {market}/{mode}. Run `python3 -m src.backtest.scan_backtest` to generate.",
    )


@app.get("/api/edge-lab/modes")
def edge_lab_modes():
    """List which scan modes have backtest results available."""
    from src.backtest.scan_backtest import SIGNALS
    return {"available_modes": list(SIGNALS.keys())}


# ═══════════════════════════════════════
# AI Learning Loop — per-trade lesson + journal insights
# ═══════════════════════════════════════

class TradeLessonRequest(BaseModel):
    ticker: str
    market: str = "us"
    scan_type: str = ""
    entry_price: float
    exit_price: float
    stop_loss: float | None = None
    target_1: float | None = None
    target_2: float | None = None
    shares: int = 0
    signals: str = ""
    hold_days: int = 0


@app.post("/api/agent/trade-lesson")
async def trade_lesson(req: TradeLessonRequest):
    """Generate a 2-sentence reflection on a just-closed trade.

    Returns SSE stream. Frontend should collect the full text and save
    it to the Firestore trade document.
    """
    from src.agent.service import stream_chat

    pnl_per_share = req.exit_price - req.entry_price
    pnl = pnl_per_share * req.shares
    pnl_pct = ((req.exit_price / req.entry_price) - 1) * 100 if req.entry_price > 0 else 0
    outcome = "WON" if pnl > 0 else "LOST"
    sym = "₹" if req.market == "nse" else "$"

    # Did it hit stop, target, or somewhere in between?
    hit_stop = req.stop_loss and req.exit_price <= req.stop_loss
    hit_t1 = req.target_1 and req.exit_price >= req.target_1
    hit_t2 = req.target_2 and req.exit_price >= req.target_2

    if hit_t2:
        exit_quality = "Hit T2 (max target)"
    elif hit_t1:
        exit_quality = "Hit T1 (first target)"
    elif hit_stop:
        exit_quality = "Stopped out"
    elif pnl > 0:
        exit_quality = "Closed early for profit (didn't reach T1)"
    else:
        exit_quality = "Closed early for loss (before stop)"

    msg = (
        f"You're a no-nonsense trading coach reviewing a closed trade. Be specific. NO FLATTERY.\n\n"
        f"TRADE: {req.ticker} ({req.scan_type or 'manual'})\n"
        f"Entry: {sym}{req.entry_price:.2f} → Exit: {sym}{req.exit_price:.2f}\n"
        f"Stop was: {sym}{req.stop_loss:.2f}\n"
        f"Targets: T1 {sym}{req.target_1:.2f}, T2 {sym}{req.target_2:.2f}\n"
        f"Held: {req.hold_days} day{'s' if req.hold_days != 1 else ''}\n"
        f"Setup signals: {req.signals or '(none recorded)'}\n"
        f"OUTCOME: {outcome} {sym}{abs(pnl):.0f} ({pnl_pct:+.2f}%) — {exit_quality}\n\n"
        f"CRITICAL — separate the SETUP QUALITY from the OUTCOME:\n"
        f"- If the setup was weak but the trade won, say it was lucky — name what saved it (broader market rally, a catalyst the user didn't anticipate, etc.).\n"
        f"- If the setup was strong but the trade lost, defend the setup — say the process was right, the outcome random.\n"
        f"- Don't reward a win with praise if the discipline was bad. Don't punish a loss if the discipline was good.\n\n"
        f"Write 2 short sentences:\n"
        f"1. Was this a GOOD trade or a LUCKY trade (or a BAD trade that won, or a GOOD trade that lost)? Be explicit.\n"
        f"2. One concrete thing to repeat or change next time — process-focused, not outcome-focused.\n\n"
        f"Use plain English. Second person ('you'). Don't restate the numbers — interpret them. "
        f"No bullet points, no markdown headers, no 'great job', no 'well done'. "
        f"A win where you were just lucky is NOT a good trade — say so."
    )

    messages = [{"role": "user", "content": msg}]
    return StreamingResponse(
        stream_chat(messages, market_context=""),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


class JournalInsightsRequest(BaseModel):
    market: str = "us"
    trades_summary: str          # pre-formatted by frontend
    stats_summary: str = ""      # win rate, total pnl, etc.


@app.post("/api/agent/journal-insights")
async def journal_insights(req: JournalInsightsRequest):
    """Analyze the user's recent trade history and return 3 actionable insights.

    Streamed via SSE.
    """
    from src.agent.service import stream_chat

    msg = (
        f"You're an honest trading coach reviewing this trader's track record. "
        f"Cite SPECIFIC numbers from the data. No fluff.\n\n"
        f"{req.stats_summary}\n\n"
        f"RECENT TRADES:\n{req.trades_summary}\n\n"
        f"Write exactly 3 sections (1-2 sentences each, blank line between):\n\n"
        f"✅ WHAT'S WORKING — point to one specific pattern from the data\n\n"
        f"⚠️ WHAT TO IMPROVE — point to one specific weakness, cite the number\n\n"
        f"🎯 FOCUS NEXT — one actionable suggestion for the next trade\n\n"
        f"Be honest. Second person ('you'). No platitudes like 'great job!'. "
        f"Cite numbers. No markdown headers other than the emoji+title prefixes shown above."
    )

    messages = [{"role": "user", "content": msg}]
    return StreamingResponse(
        stream_chat(messages, market_context=""),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ═══════════════════════════════════════
# Trade Journal
# ═══════════════════════════════════════

class JournalEntry(BaseModel):
    ticker: str
    market: str = "us"
    scan_type: str = ""
    entry_low: float | None = None
    entry_high: float | None = None
    entry_price: float | None = None
    stop_loss: float | None = None
    target_1: float | None = None
    target_2: float | None = None
    shares: int | None = None
    risk_amount: float | None = None
    hold_time: str = ""
    signals: str = ""
    notes: str = ""


class CloseTradeRequest(BaseModel):
    exit_price: float
    outcome: str = "manual"


@app.post("/api/journal/log")
def journal_log(entry: JournalEntry):
    from src.journal.store import log_trade
    return log_trade(entry.model_dump())


@app.get("/api/journal/list")
def journal_list(market: str | None = None, status: str | None = None, limit: int = 100):
    from src.journal.store import list_trades
    return list_trades(market=market, status=status, limit=limit)


@app.post("/api/journal/{trade_id}/close")
def journal_close(trade_id: int, req: CloseTradeRequest):
    from src.journal.store import close_trade
    result = close_trade(trade_id, req.exit_price, req.outcome)
    if result is None:
        raise HTTPException(status_code=404, detail="Trade not found")
    return result


@app.delete("/api/journal/{trade_id}")
def journal_delete(trade_id: int):
    from src.journal.store import delete_trade
    if not delete_trade(trade_id):
        raise HTTPException(status_code=404, detail="Trade not found")
    return {"ok": True}


@app.get("/api/journal/stats")
def journal_stats(market: str | None = None):
    from src.journal.store import get_stats
    return get_stats(market=market)


# ═══════════════════════════════════════
# Market Regime Detection
# ═══════════════════════════════════════

@app.get("/api/regime")
def market_regime(market: str = Query("us", description="us or nse")):
    """Detect the current market regime (bull/bear/range) for the broad index.

    Uses SPY for US, ^NSEI (NIFTY 50) for India. Computes:
    - Price vs 200MA (long-term trend)
    - Price vs 50MA (medium-term trend)
    - RSI (momentum)
    - 20-day realized vol (regime stability)

    Returns a regime label + recommended action.
    """
    import yfinance as yf
    import numpy as np

    ck = _cache_key("regime", market)
    cached = _get_cached(ck)
    if cached is not None:
        return cached

    index_ticker = "^NSEI" if market == "nse" else "SPY"
    index_label = "NIFTY 50" if market == "nse" else "S&P 500 (SPY)"

    try:
        hist = yf.Ticker(index_ticker).history(period="1y")
        if hist.empty or len(hist) < 50:
            return {"regime": "unknown", "label": "Insufficient data"}

        closes = hist["Close"].values
        price = float(closes[-1])

        # Moving averages
        sma50 = float(np.mean(closes[-50:]))
        sma200 = float(np.mean(closes[-200:])) if len(closes) >= 200 else sma50

        # RSI(14)
        deltas = np.diff(closes[-15:])
        gains = np.where(deltas > 0, deltas, 0)
        losses = np.where(deltas < 0, -deltas, 0)
        avg_gain = np.mean(gains) if len(gains) > 0 else 0
        avg_loss = np.mean(losses) if len(losses) > 0 else 0.0001
        rs = avg_gain / avg_loss if avg_loss > 0 else 100
        rsi = 100 - (100 / (1 + rs))

        # Realized volatility (20-day annualized)
        returns = np.diff(closes[-21:]) / closes[-21:-1]
        realized_vol = float(np.std(returns) * np.sqrt(252) * 100) if len(returns) > 1 else 0

        # 1-month and 3-month performance
        chg_1m = ((price / closes[-21]) - 1) * 100 if len(closes) >= 21 else 0
        chg_3m = ((price / closes[-63]) - 1) * 100 if len(closes) >= 63 else 0

        # ── Regime classification ──
        above_200 = price > sma200
        above_50 = price > sma50
        golden_cross = sma50 > sma200

        if above_200 and above_50 and golden_cross and rsi < 75:
            regime = "bull"
            label = "Bullish"
            color = "#4ade80"
            advice = "Trend following + dip buys favored. Mean-reversion shorts risky."
        elif not above_200 and not above_50 and not golden_cross:
            regime = "bear"
            label = "Bearish"
            color = "#f87171"
            advice = "Cash is a position. Short rallies, avoid catching falling knives."
        elif rsi > 75:
            regime = "overbought"
            label = "Overbought"
            color = "#fbbf24"
            advice = "Late-cycle. Tighten stops, take profits, no fresh longs at the high."
        elif rsi < 30:
            regime = "oversold"
            label = "Oversold"
            color = "#a78bfa"
            advice = "Capitulation likely. Watch for bottoming patterns. Size small."
        else:
            regime = "range"
            label = "Choppy / Range-Bound"
            color = "#94a3b8"
            advice = "Mean-reversion plays favored. Avoid trend-following until breakout."

        result = {
            "regime": regime,
            "label": label,
            "color": color,
            "advice": advice,
            "index": index_label,
            "index_price": round(price, 2),
            "sma50": round(sma50, 2),
            "sma200": round(sma200, 2),
            "rsi": round(rsi, 1),
            "realized_vol": round(realized_vol, 1),
            "chg_1m": round(chg_1m, 2),
            "chg_3m": round(chg_3m, 2),
            "above_200ma": above_200,
            "golden_cross": golden_cross,
        }
        _set_cached(ck, result)
        return result
    except Exception as e:
        logger.exception(f"Regime detection failed for {market}")
        return {"regime": "unknown", "label": "Could not detect regime", "error": str(e)}


@app.get("/api/scan/market/modes")
def list_scan_modes():
    """Return available scan modes with descriptions."""
    return [
        {"id": "all", "label": "All Opportunities", "description": "Best picks from every strategy combined"},
        {"id": "mean_reversion", "label": "Mean Reversion", "description": "Oversold stocks likely to bounce back"},
        {"id": "short_squeeze", "label": "Short Squeeze", "description": "High short interest + rising price = squeeze potential"},
        {"id": "momentum", "label": "Momentum", "description": "Strongest trending stocks breaking out"},
        {"id": "growth_10x", "label": "10X Growth", "description": "Small/mid caps with explosive growth potential"},
        {"id": "value", "label": "Value", "description": "Fundamentally cheap stocks with solid earnings"},
        {"id": "day_trade", "label": "Day Trade", "description": "High ATR + RSI extremes + volume for 1-3 day setups"},
        {"id": "swing_trade", "label": "Swing Trade", "description": "Trend-aligned pullbacks with good risk/reward for 1-4 weeks"},
    ]


# ═══════════════════════════════════════
# NSE F&O Stock Screener
# ═══════════════════════════════════════

class FnoStockResult(BaseModel):
    ticker: str
    name: str
    price: float
    sector: str
    market_cap: float
    market_cap_label: str
    score: float
    signal: str
    hv_30d: float = 0.0
    hv_rank: float = 0.0
    beta: float = 0.0
    trend_score: int = 0
    above_50ma: bool = False
    above_200ma: bool = False
    range_52w: float = 0.0
    atr_pct: float = 0.0
    vol_ratio: float = 0.0
    avg_volume: int = 0
    chg_1d: float = 0.0
    chg_5d: float = 0.0
    chg_20d: float = 0.0
    dist_50ma: float = 0.0
    dist_200ma: float = 0.0
    forward_pe: float = 0.0
    dividend_yield: float = 0.0
    rsi: float = 0.0
    profit_margin: float = 0.0
    signals: list[str] = []
    criteria: list[dict] = []


@app.get("/api/scan/fno-stocks", response_model=list[FnoStockResult])
def scan_fno_stocks(
    top: int = Query(30, ge=1, le=50),
    universe: str = Query("core", description="core or full"),
):
    """Rank NSE F&O stocks by covered call writing suitability.

    Uses stock-level data only (no options chains needed).
    Scores based on volatility rank, trend, liquidity, beta, and fundamentals.
    """
    from src.scanner.fno_scanner import scan_fno_stocks as _scan
    from src.scanner.universe import NSE_FULL_UNIVERSE, NSE_CORE_UNIVERSE

    tickers = NSE_FULL_UNIVERSE if universe == "full" else NSE_CORE_UNIVERSE
    results = _scan(tickers)
    return results[:top]


# ═══════════════════════════════════════
# ARCHITECT Agent Endpoints
# ═══════════════════════════════════════

class AgentMessage(BaseModel):
    role: str          # "user" or "assistant"
    content: str

class AgentChatRequest(BaseModel):
    messages: list[AgentMessage]
    include_market_data: bool = True  # auto-inject latest screener data
    market: str = "us"               # which market context to inject


def _build_market_context(market: str = "us") -> str:
    """Build a market context string from scan/screener results.

    For US: tries the options screener cache, falls back to live scan.
    For NSE: uses the market opportunity scanner (no options data needed).
    """
    try:
        mkt = Market(market)
    except ValueError:
        mkt = Market.US

    currency_sym = "₹" if mkt == Market.NSE else "$"
    market_label = "Indian (NSE)" if mkt == Market.NSE else "US"

    # ── Try options screener cache first (US has this, NSE usually won't) ──
    ck = _cache_key("scan_top", market, None, None)
    cached = _get_cached(ck)

    if not cached and mkt == Market.US:
        # Run a quick live options scan for US
        try:
            provider = _providers[Market.US]
            _prewarm_tickers(provider, _cached_config().get("watchlists", {}).get("us", []))

            all_results = []
            for strat in StrategyType:
                try:
                    config = copy.deepcopy(_cached_config(strat.value))
                    config.setdefault("alerts", {})["top_n_results"] = 15
                    engine = ScreenerEngine(provider, config)
                    results = engine.screen_watchlist(Market.US, strat)
                    all_results.extend(_format_results(results, strat.value))
                except Exception:
                    pass
            all_results.sort(key=lambda r: r.composite_score, reverse=True)
            if all_results:
                _set_cached(ck, all_results)
                cached = all_results
        except Exception:
            logger.debug("Live US scan for agent context failed")

    # ── Build context from options screener data (if available) ──
    if cached:
        lines = [f"Top {market_label} screened opportunities (live from our scanner):"]
        for i, r in enumerate(cached[:10]):
            lines.append(
                f"  {i+1}. {r.ticker} | {r.strategy} | {currency_sym}{r.strike} strike | "
                f"{r.dte}d DTE | {r.otm_pct}% OTM | {r.annualized_yield_pct}% ann. yield | "
                f"Score: {r.composite_score} ({r.signal_strength}) | "
                f"IV Rank: {r.iv_rank} | Delta: {r.delta}"
                + (f" | Sector: {r.sector}" if r.sector else "")
                + (f" | Earnings: {r.next_earnings}" if r.next_earnings else "")
                + (f" | Trend: {'Above' if r.trend_above_50ma else 'Below'} 50MA" if r.trend_above_50ma is not None else "")
            )
        return "\n".join(lines)

    # ── Fallback: use market opportunity scanner (works for both US and NSE) ──
    try:
        from src.scanner.market_scanner import scan_market
        from src.scanner.universe import (
            CORE_UNIVERSE, NSE_CORE_UNIVERSE,
        )

        tickers = NSE_CORE_UNIVERSE if mkt == Market.NSE else CORE_UNIVERSE
        scan_results = scan_market("all", tickers, market=market)

        if not scan_results:
            return f"Market: {market_label}. No scan data available right now."

        lines = [f"Top {market_label} market opportunities (live from our scanner):"]
        for i, r in enumerate(scan_results[:12]):
            lines.append(
                f"  {i+1}. {r['ticker']} | {r['scan_label']} | Score: {r['scan_score']} | "
                f"{currency_sym}{r['price']:.2f} | RSI: {r['rsi']:.0f} | "
                f"1D: {r['chg_1d']:+.1f}% | 5D: {r['chg_5d']:+.1f}% | "
                f"Vol ratio: {r['vol_ratio']:.1f}x | Trend: {r['trend_score']}/4"
                + (f" | Sector: {r['sector']}" if r.get('sector') else "")
                + (f" | Signals: {', '.join(r['signals'][:3])}" if r.get('signals') else "")
            )
        return "\n".join(lines)
    except Exception:
        logger.debug("Market scanner fallback for agent context failed")
        return f"Market: {market_label}. Scan data temporarily unavailable."


@app.post("/api/agent/chat")
async def agent_chat_stream(request: AgentChatRequest):
    """Stream a chat response from ARCHITECT agent via SSE."""
    from src.agent.service import stream_chat

    if not request.messages:
        raise HTTPException(status_code=400, detail="No messages provided")

    # Limit conversation length to prevent abuse
    if len(request.messages) > 50:
        raise HTTPException(status_code=400, detail="Too many messages (max 50)")

    # Validate message content length
    for msg in request.messages:
        if len(msg.content) > 10000:
            raise HTTPException(status_code=400, detail="Message too long (max 10,000 chars)")

    market_context = ""
    if request.include_market_data:
        market_context = _build_market_context(request.market)

    messages = [{"role": m.role, "content": m.content} for m in request.messages]

    return StreamingResponse(
        stream_chat(messages, market_context),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/agent/status")
def agent_status():
    """Check if the AI Analyst agent is configured and ready."""
    api_key = os.environ.get("XAI_API_KEY", "")
    return {
        "configured": bool(api_key),
        "model": os.environ.get("ARCHITECT_MODEL", "grok-4.20-multi-agent"),
    }


_FRONTEND_DIR = Path(__file__).parent.parent.parent / "frontend" / "dist"

if _FRONTEND_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=_FRONTEND_DIR / "assets"), name="static")

    @app.get("/{path:path}")
    def serve_frontend(path: str):
        file = _FRONTEND_DIR / path
        if file.is_file():
            return FileResponse(file)
        return FileResponse(_FRONTEND_DIR / "index.html")


# ═══════════════════════════════════════
# Background pre-warm on startup
# ═══════════════════════════════════════
# Pre-fetches all US ticker metadata in the background so the first
# user scan hits warm caches instead of cold yfinance HTTP calls.

def _startup_prewarm():
    import time as _time
    _time.sleep(3)  # let the server finish booting
    try:
        config = _cached_config()
        # Pre-warm US tickers
        us_tickers = config.get("watchlists", {}).get("us", [])
        if us_tickers:
            logger.info("Pre-warming %d US tickers in background...", len(us_tickers))
            _prewarm_tickers(_providers[Market.US], us_tickers)
            logger.info("US pre-warm complete")
        # Pre-warm NSE tickers
        nse_tickers = config.get("watchlists", {}).get("nse", [])
        if nse_tickers:
            logger.info("Pre-warming %d NSE tickers in background...", len(nse_tickers))
            _prewarm_tickers(_providers[Market.NSE], nse_tickers)
            logger.info("NSE pre-warm complete")
    except Exception:
        logger.debug("Startup pre-warm failed (non-critical)")

threading.Thread(target=_startup_prewarm, daemon=True).start()
