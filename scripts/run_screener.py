#!/usr/bin/env python3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import click

from src.core.config import load_config
from src.core.enums import Market, StrategyType
from src.data.us_provider import USDataProvider
from src.data.nse_provider import NSEDataProvider
from src.screener.engine import ScreenerEngine
from src.alerts.console import ConsoleAlert
from src.utils.logging import setup_logging


@click.command()
@click.option("--market", type=click.Choice(["us", "nse"]), default="us", help="Market to screen")
@click.option(
    "--strategy",
    type=click.Choice(["covered_call", "naked_call", "leaps_pmcc"]),
    default="covered_call",
    help="Strategy type",
)
@click.option("--ticker", default=None, help="Screen a single ticker instead of the watchlist")
@click.option("--top", default=10, help="Number of top results to show")
def main(market: str, strategy: str, ticker: str | None, top: int):
    """Screen for call selling opportunities."""
    setup_logging()

    mkt = Market(market)
    strat = StrategyType(strategy)
    config = load_config(strat)
    config.setdefault("alerts", {})["top_n_results"] = top

    if mkt == Market.US:
        provider = USDataProvider()
    else:
        provider = NSEDataProvider()

    engine = ScreenerEngine(provider, config)
    alert = ConsoleAlert()

    if ticker:
        results = engine.screen_ticker(ticker, strat)
    else:
        results = engine.screen_watchlist(mkt, strat)

    alert.send(results, market, strategy)


if __name__ == "__main__":
    main()
