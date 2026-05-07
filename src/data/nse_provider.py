from __future__ import annotations

import logging
import time
from datetime import date, datetime

import numpy as np
import pandas as pd
import requests

from src.core.enums import Market, OptionType
from src.core.models import OptionContract, UnderlyingAsset
from src.data.base import DataProvider
from src.data.cache import FileCache
from src.data.utils import black_scholes_greeks, compute_historical_volatility

logger = logging.getLogger(__name__)

NSE_BASE = "https://www.nseindia.com"
NSE_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    "Accept": "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nseindia.com/option-chain",
}

INDEX_SYMBOLS = {"NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"}
RISK_FREE_RATE_INDIA = 0.07


class NSEDataProvider(DataProvider):
    def __init__(self, cache_ttl: int = 300):
        self.cache = FileCache(ttl_seconds=cache_ttl)
        self._session: requests.Session | None = None
        self._last_request_time = 0.0

    def _get_session(self) -> requests.Session:
        if self._session is None:
            self._session = requests.Session()
            self._session.headers.update(NSE_HEADERS)
            self._session.get(NSE_BASE, timeout=10)
            time.sleep(1)
        return self._session

    def _rate_limited_get(self, url: str) -> dict:
        elapsed = time.time() - self._last_request_time
        if elapsed < 3:
            time.sleep(3 - elapsed)

        cached = self.cache.get("nse", url)
        if cached is not None:
            return cached

        session = self._get_session()
        try:
            resp = session.get(url, timeout=15)
            resp.raise_for_status()
            data = resp.json()
            self.cache.set("nse", url, data)
            self._last_request_time = time.time()
            return data
        except Exception as e:
            logger.warning("NSE request failed for %s: %s", url, e)
            self._session = None
            return {}

    def get_current_price(self, ticker: str) -> float:
        if ticker in INDEX_SYMBOLS:
            url = f"{NSE_BASE}/api/option-chain-indices?symbol={ticker}"
        else:
            url = f"{NSE_BASE}/api/option-chain-equities?symbol={ticker}"

        data = self._rate_limited_get(url)
        try:
            records = data.get("records", {})
            return float(records.get("underlyingValue", 0))
        except (KeyError, TypeError):
            return 0.0

    def get_available_expiries(self, ticker: str) -> list[date]:
        if ticker in INDEX_SYMBOLS:
            url = f"{NSE_BASE}/api/option-chain-indices?symbol={ticker}"
        else:
            url = f"{NSE_BASE}/api/option-chain-equities?symbol={ticker}"

        data = self._rate_limited_get(url)
        try:
            expiry_strings = data.get("records", {}).get("expiryDates", [])
            expiries = []
            for e in expiry_strings:
                try:
                    expiries.append(datetime.strptime(e, "%d-%b-%Y").date())
                except ValueError:
                    continue
            return sorted(expiries)
        except (KeyError, TypeError):
            return []

    def get_option_chain(self, ticker: str, expiry: date | None = None) -> list[OptionContract]:
        if ticker in INDEX_SYMBOLS:
            url = f"{NSE_BASE}/api/option-chain-indices?symbol={ticker}"
        else:
            url = f"{NSE_BASE}/api/option-chain-equities?symbol={ticker}"

        data = self._rate_limited_get(url)
        if not data:
            return []

        records = data.get("records", {})
        spot_price = float(records.get("underlyingValue", 0))
        if spot_price <= 0:
            return []

        underlying = UnderlyingAsset(ticker=ticker, market=Market.NSE, current_price=spot_price)
        all_data = data.get("filtered", {}).get("data", []) or records.get("data", [])

        contracts = []
        for row in all_data:
            ce = row.get("CE")
            if not ce:
                continue

            row_expiry_str = ce.get("expiryDate", "")
            try:
                row_expiry = datetime.strptime(row_expiry_str, "%d-%b-%Y").date()
            except ValueError:
                continue

            if expiry and row_expiry != expiry:
                continue

            strike = float(ce.get("strikePrice", 0))
            iv = float(ce.get("impliedVolatility", 0) or 0)
            dte = (row_expiry - date.today()).days

            greeks = {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
            if iv > 0 and dte > 0:
                greeks = black_scholes_greeks(
                    spot_price, strike, dte / 365.0, RISK_FREE_RATE_INDIA, iv
                )

            contract = OptionContract(
                underlying=underlying,
                strike=strike,
                expiry=row_expiry,
                option_type=OptionType.CALL,
                bid=float(ce.get("bidprice", 0) or 0),
                ask=float(ce.get("askPrice", 0) or 0),
                last_price=float(ce.get("lastPrice", 0) or 0),
                volume=int(ce.get("totalTradedVolume", 0) or 0),
                open_interest=int(ce.get("openInterest", 0) or 0),
                implied_volatility=iv,
                delta=greeks["delta"],
                gamma=greeks["gamma"],
                theta=greeks["theta"],
                vega=greeks["vega"],
            )
            contracts.append(contract)

        return contracts

    def get_historical_prices(self, ticker: str, period: str = "1y") -> pd.DataFrame:
        logger.info(
            "NSE historical prices not available via free API for %s, returning empty", ticker
        )
        return pd.DataFrame()

    def get_historical_volatility(self, ticker: str, window: int = 30) -> float:
        hist = self.get_historical_prices(ticker, period="1y")
        if hist.empty:
            return 0.0
        prices = hist["Close"].values
        return compute_historical_volatility(prices, window)
