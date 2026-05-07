#!/usr/bin/env python3
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import click

from src.core.config import load_config
from src.core.enums import Market, StrategyType
from src.data.us_provider import USDataProvider
from src.data.nse_provider import NSEDataProvider
from src.backtest.engine import BacktestEngine
from src.backtest.report import print_backtest_report
from src.utils.logging import setup_logging


@click.command()
@click.option("--market", type=click.Choice(["us", "nse"]), default="us", help="Market to backtest")
@click.option(
    "--strategy",
    type=click.Choice(["covered_call", "naked_call", "leaps_pmcc"]),
    default="covered_call",
    help="Strategy type",
)
@click.option("--days", default=365, help="Number of days to backtest")
@click.option("--capital", default=100000, help="Initial capital")
@click.option("--ticker", default=None, help="Backtest a single ticker (default: use watchlist)")
def main(market: str, strategy: str, days: int, capital: int, ticker: str | None):
    """Backtest a call selling strategy against historical data."""
    setup_logging()

    mkt = Market(market)
    strat = StrategyType(strategy)
    config = load_config(strat)

    if mkt == Market.US:
        provider = USDataProvider(cache_ttl=86400)
    else:
        provider = NSEDataProvider(cache_ttl=86400)

    end_date = date.today()
    start_date = end_date - timedelta(days=days)

    if ticker:
        tickers = [ticker]
    else:
        tickers = config.get("watchlists", {}).get(market, [])[:5]

    engine = BacktestEngine(provider, config, strat, mkt)
    results = engine.run(tickers, start_date, end_date, initial_capital=capital)
    print_backtest_report(results)


if __name__ == "__main__":
    main()
