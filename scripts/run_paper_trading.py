#!/usr/bin/env python3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import click

from src.core.config import load_config
from src.core.enums import Market, StrategyType
from src.data.us_provider import USDataProvider
from src.data.nse_provider import NSEDataProvider
from src.paper_trading.simulator import PaperTradingSimulator
from src.utils.logging import setup_logging


@click.command()
@click.option("--market", type=click.Choice(["us", "nse"]), default="us", help="Market")
@click.option(
    "--strategy",
    type=click.Choice(["covered_call", "naked_call", "leaps_pmcc"]),
    default="covered_call",
    help="Strategy type",
)
@click.option("--capital", default=None, type=int, help="Initial capital (overrides config)")
def main(market: str, strategy: str, capital: int | None):
    """Run a paper trading scan — find opportunities and simulate trades."""
    setup_logging()

    mkt = Market(market)
    strat = StrategyType(strategy)
    config = load_config(strat)

    if mkt == Market.US:
        provider = USDataProvider()
    else:
        provider = NSEDataProvider()

    sim = PaperTradingSimulator(
        provider=provider,
        config=config,
        strategy_type=strat,
        market=mkt,
        initial_capital=capital,
    )
    sim.run_scan()


if __name__ == "__main__":
    main()
