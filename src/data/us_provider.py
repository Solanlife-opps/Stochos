from __future__ import annotations

import logging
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
    def __init__(self, cache_ttl: int = 300):
        self.cache = FileCache(ttl_seconds=cache_ttl)
        self._hv_cache: dict[str, float] = {}

    def _get_ticker(self, symbol: str) -> yf.Ticker:
        return yf.Ticker(symbol)

    def get_current_price(self, ticker: str) -> float:
        t = self._get_ticker(ticker)
        info = t.fast_info
        return float(info.get("lastPrice", 0) or info.get("previousClose", 0))

    def get_available_expiries(self, ticker: str) -> list[date]:
        t = self._get_ticker(ticker)
        try:
            expiry_strings = t.options
        except Exception:
            logger.warning("No options available for %s", ticker)
            return []
        return [datetime.strptime(e, "%Y-%m-%d").date() for e in expiry_strings]

    def get_option_chain(self, ticker: str, expiry: date | None = None) -> list[OptionContract]:
        t = self._get_ticker(ticker)
        price = self.get_current_price(ticker)
        if price <= 0:
            logger.warning("Could not get price for %s", ticker)
            return []

        underlying = UnderlyingAsset(ticker=ticker, market=Market.US, current_price=price)

        expiries = self.get_available_expiries(ticker)
        if not expiries:
            return []

        if expiry:
            target_expiries = [expiry]
        else:
            target_expiries = expiries

        iv_data = self._get_iv_rank_data(ticker, price)
        contracts = []

        for exp in target_expiries:
            exp_str = exp.strftime("%Y-%m-%d")
            try:
                chain = t.option_chain(exp_str)
            except Exception:
                logger.warning("Failed to get chain for %s exp %s", ticker, exp_str)
                continue

            calls = chain.calls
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
        t = self._get_ticker(ticker)
        return t.history(period=period)

    def get_historical_volatility(self, ticker: str, window: int = 30) -> float:
        hist = self.get_historical_prices(ticker, period="1y")
        if hist.empty:
            return 0.0
        prices = hist["Close"].values
        return compute_historical_volatility(prices, window)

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
        if ticker not in self._hv_cache:
            self._hv_cache[ticker] = self.get_historical_volatility(ticker)
        return self._hv_cache[ticker]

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
