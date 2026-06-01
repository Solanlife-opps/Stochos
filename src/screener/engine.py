from __future__ import annotations

import logging
from datetime import date

from src.core.enums import Market, SignalStrength, StrategyType
from src.core.models import OptionContract, ScreeningResult
from src.data.base import DataProvider
from src.screener.criteria import ALL_CRITERIA, Criterion
from src.screener.filters import pre_filter
from src.screener.scorer import classify_signal, compute_composite_score

logger = logging.getLogger(__name__)


class ScreenerEngine:
    def __init__(
        self,
        provider: DataProvider,
        config: dict,
        criteria: list[Criterion] | None = None,
    ):
        self.provider = provider
        self.config = config
        self.criteria = criteria or ALL_CRITERIA

    def screen_ticker(
        self,
        ticker: str,
        strategy: StrategyType,
        expiry: date | None = None,
    ) -> list[ScreeningResult]:
        logger.info("Screening %s for %s", ticker, strategy.value)

        dte_cfg = self.config.get("screening", {}).get("dte", {})
        min_dte = dte_cfg.get("min", 0)
        max_dte = dte_cfg.get("max", 9999)
        try:
            options = self.provider.get_option_chain(ticker, expiry, min_dte=min_dte, max_dte=max_dte)
        except Exception as e:
            logger.warning("Failed to get option chain for %s: %s", ticker, e)
            return []

        if not options:
            logger.info("No options found for %s", ticker)
            return []

        filtered = pre_filter(options, self.config)
        logger.info("After filtering: %d options from %d", len(filtered), len(options))

        iv_rank = self._get_iv_rank(ticker, options)
        results = []

        for option in filtered:
            criteria_results = []
            all_passed = True

            for criterion in self.criteria:
                result = criterion.evaluate(option, self.config, iv_rank)
                criteria_results.append(result)
                if not result.passed:
                    all_passed = False

            if not all_passed:
                continue

            composite = compute_composite_score(criteria_results, self.config)
            signal = classify_signal(composite)

            results.append(
                ScreeningResult(
                    option=option,
                    strategy_type=strategy,
                    criteria_results=criteria_results,
                    composite_score=composite,
                    signal_strength=signal,
                    iv_rank=iv_rank,
                )
            )

        results.sort(key=lambda r: r.composite_score, reverse=True)
        top_n = self.config.get("alerts", {}).get("top_n_results", 10)
        return results[:top_n]

    def screen_watchlist(
        self,
        market: Market,
        strategy: StrategyType,
    ) -> list[ScreeningResult]:
        from concurrent.futures import ThreadPoolExecutor, as_completed

        watchlists = self.config.get("watchlists", {})
        tickers = watchlists.get(market.value, [])

        if not tickers:
            logger.warning("No tickers in watchlist for %s", market.value)
            return []

        all_results = []

        def _scan_one(t):
            return self.screen_ticker(t, strategy)

        with ThreadPoolExecutor(max_workers=10) as pool:
            futures = {pool.submit(_scan_one, t): t for t in tickers}
            for future in as_completed(futures):
                try:
                    all_results.extend(future.result())
                except Exception:
                    logger.exception("Ticker %s failed", futures[future])

        all_results.sort(key=lambda r: r.composite_score, reverse=True)
        top_n = self.config.get("alerts", {}).get("top_n_results", 10)
        return all_results[:top_n]

    def _get_iv_rank(self, ticker: str, options: list[OptionContract]) -> float:
        return self._compute_hv_rank(ticker)

    def _compute_hv_rank(self, ticker: str) -> float:
        try:
            hist = self.provider.get_historical_prices(ticker, period="1y")
            if hist.empty or len(hist) < 60:
                return 50.0

            import numpy as np
            import pandas as pd

            prices = hist["Close"].values
            returns = np.log(prices[1:] / prices[:-1])
            rolling = pd.Series(returns).rolling(20).std() * np.sqrt(252) * 100
            rolling = rolling.dropna()

            if len(rolling) < 20:
                return 50.0

            current = float(rolling.iloc[-1])
            high = float(rolling.max())
            low = float(rolling.min())

            if high <= low:
                return 50.0

            rank = ((current - low) / (high - low)) * 100
            return max(0, min(100, rank))
        except Exception:
            return 50.0
