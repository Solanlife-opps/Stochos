from __future__ import annotations

import numpy as np
import pandas as pd


def compute_bollinger_bands(prices: pd.Series, window: int = 20, num_std: float = 2.0) -> dict:
    sma = prices.rolling(window).mean()
    std = prices.rolling(window).std()
    upper = sma + num_std * std
    lower = sma - num_std * std

    result = []
    for i in range(len(prices)):
        if pd.isna(sma.iloc[i]):
            continue
        result.append({
            "date": prices.index[i].strftime("%Y-%m-%d") if hasattr(prices.index[i], "strftime") else str(prices.index[i]),
            "close": round(float(prices.iloc[i]), 2),
            "sma": round(float(sma.iloc[i]), 2),
            "upper": round(float(upper.iloc[i]), 2),
            "lower": round(float(lower.iloc[i]), 2),
        })
    return result


def compute_atr(high: pd.Series, low: pd.Series, close: pd.Series, window: int = 14) -> list[dict]:
    tr1 = high - low
    tr2 = (high - close.shift(1)).abs()
    tr3 = (low - close.shift(1)).abs()
    tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
    atr = tr.rolling(window).mean()

    result = []
    for i in range(len(close)):
        if pd.isna(atr.iloc[i]):
            continue
        result.append({
            "date": close.index[i].strftime("%Y-%m-%d") if hasattr(close.index[i], "strftime") else str(close.index[i]),
            "atr": round(float(atr.iloc[i]), 2),
            "atr_pct": round(float(atr.iloc[i]) / float(close.iloc[i]) * 100, 2),
        })
    return result


def detect_support_resistance(prices: pd.Series, window: int = 20, num_levels: int = 5) -> dict:
    values = prices.values.astype(float)
    levels = []

    for i in range(window, len(values) - window):
        if values[i] == max(values[i - window:i + window + 1]):
            levels.append({"price": round(float(values[i]), 2), "type": "resistance", "strength": 0})
        if values[i] == min(values[i - window:i + window + 1]):
            levels.append({"price": round(float(values[i]), 2), "type": "support", "strength": 0})

    if not levels:
        return {"support": [], "resistance": []}

    support_raw = [l for l in levels if l["type"] == "support"]
    resist_raw = [l for l in levels if l["type"] == "resistance"]
    clustered = _cluster_levels(support_raw, tolerance_pct=1.5) + _cluster_levels(resist_raw, tolerance_pct=1.5)

    for level in clustered:
        touches = sum(1 for v in values if abs(v - level["price"]) / level["price"] < 0.01)
        level["strength"] = touches

    clustered.sort(key=lambda x: x["strength"], reverse=True)

    support = [l for l in clustered if l["type"] == "support"][:num_levels]
    resistance = [l for l in clustered if l["type"] == "resistance"][:num_levels]

    current_price = float(values[-1])
    support = [l for l in support if l["price"] < current_price]
    resistance = [l for l in resistance if l["price"] > current_price]

    support.sort(key=lambda x: x["price"], reverse=True)
    resistance.sort(key=lambda x: x["price"])

    return {"support": support, "resistance": resistance, "current_price": round(current_price, 2)}


def _cluster_levels(levels: list[dict], tolerance_pct: float = 1.5) -> list[dict]:
    if not levels:
        return []

    levels.sort(key=lambda x: x["price"])
    clustered = [levels[0]]

    for level in levels[1:]:
        last = clustered[-1]
        if abs(level["price"] - last["price"]) / last["price"] * 100 < tolerance_pct:
            clustered[-1] = {
                "price": round((last["price"] + level["price"]) / 2, 2),
                "type": last["type"],
                "strength": last["strength"] + 1,
            }
        else:
            clustered.append(level)

    return clustered


def generate_signals(prices: pd.Series, bb_data: list[dict]) -> list[dict]:
    signals = []
    if len(bb_data) < 2:
        return signals

    for i in range(1, len(bb_data)):
        d = bb_data[i]
        prev = bb_data[i - 1]
        close = d["close"]
        prev_close = prev["close"]

        if prev_close >= prev["lower"] and close < d["lower"]:
            signals.append({"date": d["date"], "price": close, "type": "buy", "reason": "Price broke below lower BB"})
        elif prev_close <= prev["lower"] and close > d["lower"]:
            signals.append({"date": d["date"], "price": close, "type": "buy", "reason": "Price bounced off lower BB"})

        if prev_close <= prev["upper"] and close > d["upper"]:
            signals.append({"date": d["date"], "price": close, "type": "sell", "reason": "Price broke above upper BB — sell calls"})
        elif prev_close >= prev["upper"] and close < d["upper"]:
            signals.append({"date": d["date"], "price": close, "type": "sell", "reason": "Price rejected at upper BB — sell calls"})

    return signals[-20:]
