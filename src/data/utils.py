from __future__ import annotations

import math

import numpy as np
from scipy.stats import norm


def compute_iv_rank(current_iv: float, high_iv_52w: float, low_iv_52w: float) -> float:
    if high_iv_52w <= low_iv_52w:
        return 0.0
    rank = ((current_iv - low_iv_52w) / (high_iv_52w - low_iv_52w)) * 100
    return max(0.0, min(100.0, rank))


def compute_historical_volatility(prices: np.ndarray, window: int = 30) -> float:
    if len(prices) < window + 1:
        return 0.0
    log_returns = np.log(prices[1:] / prices[:-1])
    recent = log_returns[-window:]
    return float(np.std(recent) * math.sqrt(252) * 100)


def black_scholes_greeks(
    spot: float,
    strike: float,
    time_to_expiry: float,
    risk_free_rate: float,
    volatility: float,
    option_type: str = "call",
) -> dict[str, float]:
    if time_to_expiry <= 0 or volatility <= 0 or spot <= 0:
        return {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}

    vol = volatility / 100 if volatility > 1 else volatility
    d1 = (math.log(spot / strike) + (risk_free_rate + 0.5 * vol**2) * time_to_expiry) / (
        vol * math.sqrt(time_to_expiry)
    )
    d2 = d1 - vol * math.sqrt(time_to_expiry)

    if option_type == "call":
        delta = float(norm.cdf(d1))
    else:
        delta = float(norm.cdf(d1) - 1)

    gamma = float(norm.pdf(d1) / (spot * vol * math.sqrt(time_to_expiry)))
    theta = float(
        -(spot * norm.pdf(d1) * vol) / (2 * math.sqrt(time_to_expiry))
        - risk_free_rate * strike * math.exp(-risk_free_rate * time_to_expiry) * norm.cdf(d2)
    ) / 365
    vega = float(spot * norm.pdf(d1) * math.sqrt(time_to_expiry)) / 100

    return {"delta": delta, "gamma": gamma, "theta": theta, "vega": vega}


def iv_percentile_from_history(iv_series: list[float], current_iv: float) -> float:
    if not iv_series:
        return 0.0
    below = sum(1 for iv in iv_series if iv < current_iv)
    return (below / len(iv_series)) * 100
