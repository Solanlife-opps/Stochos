# Trading Bot

Options trading bot for call selling strategies across US and Indian (NSE) markets.

## Strategies
- Covered Calls
- Naked Call Selling
- LEAPS / Poor Man's Covered Calls (PMCC)

## Project Structure
- `src/core/` — Data models, enums, config
- `src/data/` — Market data providers (US via yfinance, NSE)
- `src/screener/` — Screening engine with pluggable criteria
- `src/strategies/` — Strategy definitions
- `src/backtest/` — Backtesting framework
- `src/paper_trading/` — Paper trading simulator
- `src/alerts/` — Alert channels (console, email, telegram)
- `scripts/` — CLI entry points
- `config/` — YAML strategy configurations

## Running
```bash
python scripts/run_screener.py --market us --strategy covered_call
python scripts/run_backtest.py --market us --strategy covered_call --days 365
python scripts/run_paper_trading.py --market us --strategy covered_call
```

## Tech
- Python 3.11+
- yfinance for US options data
- NSE API for Indian options data
- Pydantic for data models
- Rich for console output
