from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime

import numpy as np
import pandas as pd
import requests
import yfinance as yf

from src.core.enums import Market, OptionType
from src.core.models import OptionContract, UnderlyingAsset
from src.data.base import DataProvider
from src.data.cache import FileCache
from src.data.utils import black_scholes_greeks, compute_historical_volatility, compute_iv_rank

logger = logging.getLogger(__name__)

RISK_FREE_RATE_INDIA = 0.07

# ─── NSE India API config ───
NSE_BASE = "https://www.nseindia.com"
NSE_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    "Accept": "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nseindia.com/option-chain",
}
INDEX_SYMBOLS = {"NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"}


def _yf_ticker(symbol: str) -> str:
    """Convert plain NSE symbol to yfinance format: RELIANCE -> RELIANCE.NS"""
    if symbol.endswith(".NS"):
        return symbol
    INDEX_MAP = {
        "NIFTY": "^NSEI",
        "BANKNIFTY": "^NSEBANK",
        "FINNIFTY": "NIFTY_FIN_SERVICE.NS",
        "MIDCPNIFTY": "^NSEMDCP50",
    }
    return INDEX_MAP.get(symbol, f"{symbol}.NS")


def _clean_symbol(symbol: str) -> str:
    """Strip .NS suffix for display."""
    return symbol.replace(".NS", "")


class NSEDataProvider(DataProvider):
    """NSE market data provider.

    Uses a hybrid approach:
    - yfinance (.NS suffix) for: stock prices, fundamentals, historical prices
    - NSE India API for: options chains (yfinance has no NSE options data)
    """

    _OPTIONS_TTL = 300
    _META_TTL = 900
    _HIST_TTL = 900

    def __init__(self, cache_ttl: int = 300):
        self.cache = FileCache(ttl_seconds=cache_ttl)
        self._hv_cache: dict[str, float] = {}
        self._ticker_cache: dict[str, tuple[float, yf.Ticker]] = {}
        self._hist_cache: dict[str, tuple[float, pd.DataFrame]] = {}
        self._meta_cache: dict[str, tuple[float, dict]] = {}
        self._lock = threading.Lock()
        self._yf_info_lock = threading.Lock()  # Serialize yfinance .info calls
        # NSE session for options
        self._nse_session: requests.Session | None = None
        self._last_nse_request = 0.0

    # ═══════════════════════════════════════
    # yfinance helpers (metadata + history)
    # ═══════════════════════════════════════

    def _get_yf_ticker(self, symbol: str) -> yf.Ticker:
        yf_sym = _yf_ticker(symbol)
        with self._lock:
            entry = self._ticker_cache.get(yf_sym)
            if entry and (time.time() - entry[0]) < self._META_TTL:
                return entry[1]
        t = yf.Ticker(yf_sym)
        with self._lock:
            self._ticker_cache[yf_sym] = (time.time(), t)
        return t

    def _get_meta(self, ticker: str) -> dict:
        """Fetch price + fundamentals via yfinance .NS ticker.

        Uses a serial lock to avoid yfinance crumb conflicts when
        multiple threads call t.info simultaneously.
        Includes retry logic for transient HTTP 401/403 errors.
        """
        with self._lock:
            entry = self._meta_cache.get(ticker)
            if entry and (time.time() - entry[0]) < self._META_TTL:
                return entry[1]

        meta: dict = {"price": 0.0}

        # Serialize yfinance .info calls to prevent crumb conflicts
        with self._yf_info_lock:
            t = self._get_yf_ticker(ticker)
            for attempt in range(2):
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
                    break
                except Exception:
                    if attempt == 0:
                        time.sleep(1)
                    else:
                        logger.warning("Failed to get yfinance info for NSE:%s", ticker)

            # Calendar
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
                logger.debug("Failed to get calendar for NSE:%s", ticker)

        # Fallback: if t.info failed, try yf.download for price
        if meta["price"] <= 0:
            try:
                yf_sym = _yf_ticker(ticker)
                df = yf.download(yf_sym, period="5d", progress=False)
                if not df.empty:
                    meta["price"] = float(df["Close"].iloc[-1])
            except Exception:
                pass

        with self._lock:
            self._meta_cache[ticker] = (time.time(), meta)
        return meta

    # ═══════════════════════════════════════
    # NSE India API helpers (options chains)
    # ═══════════════════════════════════════

    def _get_nse_session(self) -> requests.Session:
        if self._nse_session is None:
            self._nse_session = requests.Session()
            self._nse_session.headers.update(NSE_HEADERS)
            try:
                self._nse_session.get(NSE_BASE, timeout=10)
                time.sleep(1)
            except Exception:
                logger.warning("Failed to initialize NSE session")
        return self._nse_session

    def _nse_api_get(self, url: str) -> dict:
        """Rate-limited GET to NSE India API with caching."""
        elapsed = time.time() - self._last_nse_request
        if elapsed < 2:
            time.sleep(2 - elapsed)

        cached = self.cache.get("nse", url)
        if cached is not None:
            return cached

        session = self._get_nse_session()
        try:
            resp = session.get(url, timeout=15)
            resp.raise_for_status()
            data = resp.json()
            self.cache.set("nse", url, data)
            self._last_nse_request = time.time()
            return data
        except Exception as e:
            logger.warning("NSE API request failed for %s: %s", url, e)
            self._nse_session = None
            return {}

    # ═══════════════════════════════════════
    # Public interface
    # ═══════════════════════════════════════

    def get_current_price(self, ticker: str) -> float:
        return self._get_meta(ticker).get("price", 0.0)

    def get_available_expiries(self, ticker: str) -> list[date]:
        """Get available expiry dates from NSE India API."""
        if ticker in INDEX_SYMBOLS:
            url = f"{NSE_BASE}/api/option-chain-indices?symbol={ticker}"
        else:
            url = f"{NSE_BASE}/api/option-chain-equities?symbol={ticker}"

        data = self._nse_api_get(url)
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

    def get_option_chain(
        self,
        ticker: str,
        expiry: date | None = None,
        min_dte: int = 0,
        max_dte: int = 9999,
    ) -> list[OptionContract]:
        """Fetch options chain from NSE India API with yfinance metadata."""
        meta = self._get_meta(ticker)
        price = meta.get("price", 0.0)
        if price <= 0:
            logger.warning("Could not get price for NSE:%s", ticker)
            return []

        # Build enriched underlying
        next_earnings = self._to_date(meta.get("next_earnings_date"))
        ex_div = self._to_date(meta.get("ex_dividend_date"))

        underlying = UnderlyingAsset(
            ticker=_clean_symbol(ticker),
            market=Market.NSE,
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

        # ── Fetch options from NSE India API ──
        if ticker in INDEX_SYMBOLS:
            url = f"{NSE_BASE}/api/option-chain-indices?symbol={ticker}"
        else:
            url = f"{NSE_BASE}/api/option-chain-equities?symbol={ticker}"

        data = self._nse_api_get(url)
        if not data:
            logger.info("No option chain data from NSE API for %s", ticker)
            return []

        records = data.get("records", {})
        spot_price = float(records.get("underlyingValue", 0) or price)
        if spot_price > 0:
            underlying.current_price = spot_price

        all_data = data.get("filtered", {}).get("data", []) or records.get("data", [])

        # Strike bounds: OTM calls 1-20% above spot
        min_strike = spot_price * 1.01
        max_strike = spot_price * 1.22

        # IV rank data from yfinance historical
        iv_data = self._get_iv_rank_data(ticker, spot_price)

        contracts = []
        today = date.today()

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

            dte = (row_expiry - today).days
            if dte < min_dte or dte > max_dte:
                continue

            strike = float(ce.get("strikePrice", 0))
            if strike < min_strike or strike > max_strike:
                continue

            iv = float(ce.get("impliedVolatility", 0) or 0)

            greeks = {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
            if iv > 0 and dte > 0:
                greeks = black_scholes_greeks(
                    spot_price, strike, dte / 365.0, RISK_FREE_RATE_INDIA, iv
                )

            bid = float(ce.get("bidprice", 0) or 0)
            ask = float(ce.get("askPrice", 0) or 0)
            last = float(ce.get("lastPrice", 0) or 0)

            # Skip contracts with no meaningful price
            if bid <= 0 and ask <= 0 and last <= 0:
                continue

            contract = OptionContract(
                underlying=underlying,
                strike=strike,
                expiry=row_expiry,
                option_type=OptionType.CALL,
                bid=bid,
                ask=ask,
                last_price=last,
                volume=int(ce.get("totalTradedVolume", 0) or 0),
                open_interest=int(ce.get("openInterest", 0) or 0),
                implied_volatility=iv,
                delta=greeks["delta"],
                gamma=greeks["gamma"],
                theta=greeks["theta"],
                vega=greeks["vega"],
            )
            contracts.append(contract)

        if iv_data and contracts:
            self._enrich_iv_rank(contracts, iv_data)

        logger.info("NSE option chain for %s: %d contracts", ticker, len(contracts))
        return contracts

    def get_historical_prices(self, ticker: str, period: str = "1y") -> pd.DataFrame:
        """Fetch historical prices via yfinance .NS ticker."""
        yf_sym = _yf_ticker(ticker)
        cache_key = f"{yf_sym}_{period}"
        with self._lock:
            entry = self._hist_cache.get(cache_key)
            if entry and (time.time() - entry[0]) < self._HIST_TTL:
                return entry[1]
        t = self._get_yf_ticker(ticker)
        try:
            df = t.history(period=period)
        except Exception:
            logger.warning("Failed to get historical prices for NSE:%s", ticker)
            df = pd.DataFrame()
        with self._lock:
            self._hist_cache[cache_key] = (time.time(), df)
        return df

    def get_historical_volatility(self, ticker: str, window: int = 30) -> float:
        hist = self.get_historical_prices(ticker, period="1y")
        if hist.empty:
            return 0.0
        prices = hist["Close"].values
        return compute_historical_volatility(prices, window)

    # ═══════════════════════════════════════
    # Helpers
    # ═══════════════════════════════════════

    @staticmethod
    def _to_date(val) -> date | None:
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
            logger.warning("Failed to compute IV rank data for NSE:%s", ticker)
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
