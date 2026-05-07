from __future__ import annotations

import copy
import logging
import re
import sys
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent.parent))

from datetime import date, timedelta

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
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

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_providers = {
    Market.US: USDataProvider(),
    Market.NSE: NSEDataProvider(),
}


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
    return [
        ScreenerResponse(
            ticker=r.option.underlying.ticker,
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
        )
        for r in results
    ]


@app.get("/api/scan/top", response_model=list[ScreenerResponse])
def scan_top_opportunities(
    market: str = Query("us"),
    top: int = Query(20),
    min_dte: int = Query(None, description="Minimum days to expiry"),
    max_dte: int = Query(None, description="Maximum days to expiry"),
):
    from concurrent.futures import ThreadPoolExecutor, as_completed

    try:
        mkt = Market(market)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid market: {market}")
    provider = _providers[mkt]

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
    return all_results[:top]


@app.get("/api/screen", response_model=list[ScreenerResponse])
def screen_options(
    market: str = Query("us", description="us or nse"),
    strategy: str = Query("covered_call", description="covered_call, naked_call, or leaps_pmcc"),
    ticker: str | None = Query(None, description="Single ticker or None for full watchlist"),
    top: int = Query(20, description="Max results"),
    min_dte: int = Query(None, description="Minimum days to expiry"),
    max_dte: int = Query(None, description="Maximum days to expiry"),
):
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

    return _format_results(results, strat.value)


@app.get("/api/backtest", response_model=BacktestResponse)
def run_backtest(
    market: str = Query("us"),
    strategy: str = Query("covered_call"),
    ticker: str = Query("AAPL"),
    days: int = Query(365),
    capital: int = Query(100000),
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
    days: int = Query(365),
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
    days: int = Query(365),
):
    hist = _fetch_chart_history(ticker, days)
    return _build_chart_data(hist)


@app.get("/api/chart/levels")
def get_chart_levels(
    ticker: str = Query("AAPL"),
    market: str = Query("us"),
    days: int = Query(365),
):
    hist = _fetch_chart_history(ticker, days)
    return _build_chart_levels(hist)


@app.get("/api/chart/signals")
def get_chart_signals(
    ticker: str = Query("AAPL"),
    market: str = Query("us"),
    days: int = Query(365),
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


_FRONTEND_DIR = Path(__file__).parent.parent.parent / "frontend" / "dist"

if _FRONTEND_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=_FRONTEND_DIR / "assets"), name="static")

    @app.get("/{path:path}")
    def serve_frontend(path: str):
        file = _FRONTEND_DIR / path
        if file.is_file():
            return FileResponse(file)
        return FileResponse(_FRONTEND_DIR / "index.html")
