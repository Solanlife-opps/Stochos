from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime

import numpy as np
import pandas as pd
import yfinance as yf

from src.core.enums import Market, OptionType
from src.core.models import OptionContract, UnderlyingAsset
from src.data.base import DataProvider
from src.data.cache import FileCache
from src.data.utils import compute_historical_volatility, compute_iv_rank

logger = logging.getLogger(__name__)


class USDataProvider(DataProvider):
    """Optimised US market data provider.

    Key perf choices:
    - Single `t.info` call provides price + fundamentals + calendar in one shot
      (avoids separate fast_info / info / calendar round-trips).
    - Longer cache TTL for stock metadata (15 min) vs options data (5 min).
    - Pre-filter strikes by OTM range before building OptionContract objects.
    - Shared underlying object across all contracts for a ticker.
    """

    _OPTIONS_TTL = 300       # 5 min for options chains
    _META_TTL = 900          # 15 min for stock info/fundamentals (changes rarely)
    _HIST_TTL = 900          # 15 min for historical prices

    def __init__(self, cache_ttl: int = 300):
        self.cache = FileCache(ttl_seconds=cache_ttl)
        self._hv_cache: dict[str, float] = {}
        self._ticker_cache: dict[str, tuple[float, yf.Ticker]] = {}
        self._hist_cache: dict[str, tuple[float, pd.DataFrame]] = {}
        self._meta_cache: dict[str, tuple[float, dict]] = {}
        self._lock = threading.Lock()
        self._CACHE_TTL = cache_ttl

    def _get_ticker(self, symbol: str) -> yf.Ticker:
        with self._lock:
            entry = self._ticker_cache.get(symbol)
            if entry and (time.time() - entry[0]) < self._META_TTL:
                return entry[1]
        t = yf.Ticker(symbol)
        with self._lock:
            self._ticker_cache[symbol] = (time.time(), t)
        return t

    # ─── Combined metadata fetch (ONE call instead of three) ───

    def _get_meta(self, ticker: str) -> dict:
        """Fetch price + fundamentals + calendar in a SINGLE t.info call.

        yfinance's `t.info` already contains: currentPrice, fiftyDayAverage,
        twoHundredDayAverage, 52-week range, sector, marketCap, beta,
        dividendYield, etc.  We also grab the calendar separately (cheap
        endpoint) but only if not already cached.
        """
        with self._lock:
            entry = self._meta_cache.get(ticker)
            if entry and (time.time() - entry[0]) < self._META_TTL:
                return entry[1]

        t = self._get_ticker(ticker)
        meta: dict = {"price": 0.0}

        # ── One big info call gets price + all fundamentals ──
        try:
            info = t.info
            meta["price"] = float(info.get("currentPrice", 0)
                                  or info.get("regularMarketPrice", 0)
                                  or info.get("previousClose", 0) or 0)
            meta["sector"] = info.get("sector", "")
            meta["market_cap"] = float(info.get("marketCap", 0) or 0)
            meta["avg_volume"] = int(info.get("averageVolume", 0) or 0)
            meta["beta"] = float(info.get("beta", 0) or 0)
            meta["dividend_yield"] = float(info.get("dividendYield", 0) or 0)
            meta["fifty_day_ma"] = float(info.get("fiftyDayAverage", 0) or 0)
            meta["two_hundred_day_ma"] = float(info.get("twoHundredDayAverage", 0) or 0)
            meta["fifty_two_week_high"] = float(info.get("fiftyTwoWeekHigh", 0) or 0)
            meta["fifty_two_week_low"] = float(info.get("fiftyTwoWeekLow", 0) or 0)
        except Exception:
            logger.warning("Failed to get info for %s", ticker)

        # ── Calendar (earnings + ex-div) — lightweight call ──
        try:
            cal = t.calendar
            if cal:
                earnings_dates = cal.get("Earnings Date", [])
                if earnings_dates:
                    meta["next_earnings_date"] = earnings_dates[0]
                ex_div = cal.get("Ex-Dividend Date")
                if ex_div:
                    meta["ex_dividend_date"] = ex_div
        except Exception:
            logger.debug("Failed to get calendar for %s", ticker)

        with self._lock:
            self._meta_cache[ticker] = (time.time(), meta)
        return meta

    # ─── Public interface ───

    def get_current_price(self, ticker: str) -> float:
        return self._get_meta(ticker).get("price", 0.0)

    def get_available_expiries(self, ticker: str) -> list[date]:
        t = self._get_ticker(ticker)
        try:
            expiry_strings = t.options
        except Exception:
            logger.warning("No options available for %s", ticker)
            return []
        return [datetime.strptime(e, "%Y-%m-%d").date() for e in expiry_strings]

    def get_option_chain(
        self,
        ticker: str,
        expiry: date | None = None,
        min_dte: int = 0,
        max_dte: int = 9999,
    ) -> list[OptionContract]:
        t = self._get_ticker(ticker)
        meta = self._get_meta(ticker)          # ONE call (cached 15 min)
        price = meta.get("price", 0.0)
        if price <= 0:
            logger.warning("Could not get price for %s", ticker)
            return []

        # ── Build underlying ONCE ──
        next_earnings = self._to_date(meta.get("next_earnings_date"))
        ex_div = self._to_date(meta.get("ex_dividend_date"))

        underlying = UnderlyingAsset(
            ticker=ticker,
            market=Market.US,
            current_price=price,
            sector=meta.get("sector", ""),
            market_cap=meta.get("market_cap", 0),
            avg_volume=meta.get("avg_volume", 0),
            beta=meta.get("beta", 0),
            fifty_day_ma=meta.get("fifty_day_ma", 0),
            two_hundred_day_ma=meta.get("two_hundred_day_ma", 0),
            fifty_two_week_high=meta.get("fifty_two_week_high", 0),
            fifty_two_week_low=meta.get("fifty_two_week_low", 0),
            next_earnings_date=next_earnings,
            ex_dividend_date=ex_div,
            dividend_yield=meta.get("dividend_yield", 0),
        )

        # ── Get relevant expiry dates ──
        expiries = self.get_available_expiries(ticker)
        if not expiries:
            return []

        if expiry:
            target_expiries = [expiry]
        else:
            today = date.today()
            target_expiries = [
                e for e in expiries
                if min_dte <= (e - today).days <= max_dte
            ]
            if not target_expiries:
                return []

        # ── IV rank data (uses cached historical prices) ──
        iv_data = self._get_iv_rank_data(ticker, price)

        # ── Pre-compute strike bounds for fast filtering ──
        # Only keep strikes roughly 1-20% OTM to avoid building
        # hundreds of useless OptionContract objects per expiry
        min_strike = price * 1.01
        max_strike = price * 1.22

        contracts = []
        for exp in target_expiries:
            exp_str = exp.strftime("%Y-%m-%d")
            try:
                chain = t.option_chain(exp_str)
            except Exception:
                logger.warning("Failed to get chain for %s exp %s", ticker, exp_str)
                continue

            calls = chain.calls

            # ── Fast filter: only OTM strikes in our range ──
            calls = calls[(calls["strike"] >= min_strike) & (calls["strike"] <= max_strike)]

            for _, row in calls.iterrows():
                try:
                    iv = self._safe_float(row.get("impliedVolatility", 0))
                    contract = OptionContract(
                        underlying=underlying,
                        strike=float(row["strike"]),
                        expiry=exp,
                        option_type=OptionType.CALL,
                        bid=self._safe_float(row.get("bid", 0)),
                        ask=self._safe_float(row.get("ask", 0)),
                        last_price=self._safe_float(row.get("lastPrice", 0)),
                        volume=self._safe_int(row.get("volume", 0)),
                        open_interest=self._safe_int(row.get("openInterest", 0)),
                        implied_volatility=iv * 100,
                        delta=self._estimate_delta(row, price, exp, ticker),
                        gamma=0.0,
                        theta=0.0,
                        vega=0.0,
                    )
                    contracts.append(contract)
                except Exception:
                    continue

        if iv_data and contracts:
            self._enrich_iv_rank(contracts, iv_data)

        return contracts

    def get_historical_prices(self, ticker: str, period: str = "1y") -> pd.DataFrame:
        cache_key = f"{ticker}_{period}"
        with self._lock:
            entry = self._hist_cache.get(cache_key)
            if entry and (time.time() - entry[0]) < self._HIST_TTL:
                return entry[1]
        t = self._get_ticker(ticker)
        df = t.history(period=period)
        with self._lock:
            self._hist_cache[cache_key] = (time.time(), df)
        return df

    def get_historical_volatility(self, ticker: str, window: int = 30) -> float:
        hist = self.get_historical_prices(ticker, period="1y")
        if hist.empty:
            return 0.0
        prices = hist["Close"].values
        return compute_historical_volatility(prices, window)

    # ─── Helpers ───

    @staticmethod
    def _to_date(val) -> date | None:
        """Convert various date-like values to a plain date object."""
        if val is None:
            return None
        if isinstance(val, date) and not isinstance(val, datetime):
            return val
        if isinstance(val, datetime):
            return val.date()
        if hasattr(val, "date"):
            return val.date()
        return None

    @staticmethod
    def _safe_float(val) -> float:
        try:
            v = float(val)
            return 0.0 if np.isnan(v) else v
        except (ValueError, TypeError):
            return 0.0

    @staticmethod
    def _safe_int(val) -> int:
        try:
            v = float(val)
            return 0 if np.isnan(v) else int(v)
        except (ValueError, TypeError):
            return 0

    def _get_iv_rank_data(self, ticker: str, current_price: float) -> dict | None:
        try:
            hist = self.get_historical_prices(ticker, period="1y")
            if hist.empty or len(hist) < 30:
                return None
            prices = hist["Close"].values
            returns = np.log(prices[1:] / prices[:-1])
            rolling_vol = pd.Series(returns).rolling(30).std() * np.sqrt(252) * 100
            rolling_vol = rolling_vol.dropna()
            if rolling_vol.empty:
                return None
            return {
                "high_52w": float(rolling_vol.max()),
                "low_52w": float(rolling_vol.min()),
                "current_hv": float(rolling_vol.iloc[-1]),
            }
        except Exception:
            logger.warning("Failed to compute IV rank data for %s", ticker)
            return None

    def _enrich_iv_rank(self, contracts: list[OptionContract], iv_data: dict) -> None:
        for contract in contracts:
            if contract.implied_volatility > 0:
                iv_rank = compute_iv_rank(
                    contract.implied_volatility,
                    iv_data["high_52w"],
                    iv_data["low_52w"],
                )
                contract.__dict__["_iv_rank"] = iv_rank

    def _get_fallback_vol(self, ticker: str) -> float:
        with self._lock:
            if ticker in self._hv_cache:
                return self._hv_cache[ticker]
        vol = self.get_historical_volatility(ticker)
        with self._lock:
            self._hv_cache[ticker] = vol
        return vol

    def _estimate_delta(self, row: pd.Series, spot: float, expiry: date, ticker: str = "") -> float:
        from src.data.utils import black_scholes_greeks

        strike = float(row["strike"])
        iv = self._safe_float(row.get("impliedVolatility", 0))

        dte = (expiry - date.today()).days
        if dte <= 0:
            return 0.0

        vol = iv * 100 if iv > 0.05 else self._get_fallback_vol(ticker)
        if vol <= 5.0:
            vol = 25.0

        t = dte / 365.0
        greeks = black_scholes_greeks(spot, strike, t, 0.05, vol)
        return greeks["delta"]
