from __future__ import annotations

import logging

import numpy as np
import pandas as pd
import yfinance as yf

logger = logging.getLogger(__name__)


def scan_crypto(tickers: list[str], days: int = 90) -> list[dict]:
    results = []
    for ticker in tickers:
        try:
            signal = analyze_crypto(ticker, days)
            if signal:
                results.append(signal)
        except Exception as e:
            logger.exception(f"scan_crypto failed for {ticker}")
            continue

    results.sort(key=lambda x: abs(x["score"]), reverse=True)
    return results


def analyze_crypto(ticker: str, days: int = 90) -> dict | None:
    try:
        tkr = yf.Ticker(ticker)
        hist = tkr.history(period=f"{days}d")
    except Exception as e:
        logger.exception(f"yfinance fetch failed for {ticker}")
        return None

    if hist.empty or len(hist) < 30:
        return None

    close = hist["Close"]
    high = hist["High"]
    low = hist["Low"]
    volume = hist["Volume"]

    current_price = float(close.iloc[-1])
    name = ticker.replace("-USD", "")

    sma_20 = close.rolling(20).mean()
    sma_50 = close.rolling(50).mean() if len(close) >= 50 else sma_20
    std_20 = close.rolling(20).std()
    upper_bb = sma_20 + 2 * std_20
    lower_bb = sma_20 - 2 * std_20

    rsi = _compute_rsi(close, 14)

    macd_line, signal_line, macd_hist = _compute_macd(close)

    atr = _compute_atr_value(high, low, close, 14)
    atr_pct = (atr / current_price) * 100 if current_price > 0 else 0

    prev_price_24h = float(close.iloc[-2]) if len(close) >= 2 else 0
    price_change_24h = ((current_price - prev_price_24h) / prev_price_24h * 100) if len(close) >= 2 and prev_price_24h != 0 else 0

    prev_price_7d = float(close.iloc[-7]) if len(close) >= 7 else 0
    price_change_7d = ((current_price - prev_price_7d) / prev_price_7d * 100) if len(close) >= 7 and prev_price_7d != 0 else 0

    prev_price_30d = float(close.iloc[-30]) if len(close) >= 30 else 0
    price_change_30d = ((current_price - prev_price_30d) / prev_price_30d * 100) if len(close) >= 30 and prev_price_30d != 0 else 0

    avg_volume = float(volume.tail(20).mean())
    recent_volume = float(volume.iloc[-1])
    volume_surge = recent_volume / avg_volume if avg_volume > 0 else 1.0

    score, action, reasons = _generate_signal(
        current_price, sma_20, sma_50, upper_bb, lower_bb,
        rsi, macd_line, signal_line, macd_hist,
        price_change_7d, volume_surge, atr_pct,
    )

    if action == "buy":
        strength = "Strong Buy" if score >= 70 else "Buy" if score >= 50 else "Mild Buy"
    elif action == "sell":
        strength = "Strong Sell" if score >= 70 else "Sell" if score >= 50 else "Mild Sell"
    else:
        strength = "Hold"

    return {
        "ticker": ticker,
        "name": name,
        "price": round(current_price, 4 if current_price < 1 else 2),
        "change_24h": round(price_change_24h, 2),
        "change_7d": round(price_change_7d, 2),
        "change_30d": round(price_change_30d, 2),
        "rsi": round(float(rsi), 1),
        "atr_pct": round(atr_pct, 2),
        "volume_surge": round(volume_surge, 2),
        "bb_position": round(_bb_position(current_price, lower_bb, upper_bb), 1),
        "trend": "up" if float(sma_20.iloc[-1]) > float(sma_50.iloc[-1]) else "down",
        "action": action,
        "strength": strength,
        "score": score,
        "reasons": reasons,
    }


def _compute_rsi(prices: pd.Series, window: int = 14) -> float:
    delta = prices.diff()
    gain = delta.clip(lower=0).rolling(window).mean()
    loss = (-delta.clip(upper=0)).rolling(window).mean()
    rs = gain / loss
    rsi = 100 - (100 / (1 + rs))
    val = rsi.iloc[-1]
    return float(val) if not pd.isna(val) else 50.0


def _compute_macd(prices: pd.Series) -> tuple:
    ema12 = prices.ewm(span=12).mean()
    ema26 = prices.ewm(span=26).mean()
    macd_line = ema12 - ema26
    signal_line = macd_line.ewm(span=9).mean()
    histogram = macd_line - signal_line
    return macd_line, signal_line, histogram


def _compute_atr_value(high: pd.Series, low: pd.Series, close: pd.Series, window: int = 14) -> float:
    tr1 = high - low
    tr2 = (high - close.shift(1)).abs()
    tr3 = (low - close.shift(1)).abs()
    tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
    atr = tr.rolling(window).mean()
    val = atr.iloc[-1]
    return float(val) if not pd.isna(val) else 0.0


def _bb_position(price: float, lower_bb: pd.Series, upper_bb: pd.Series) -> float:
    lb = float(lower_bb.iloc[-1])
    ub = float(upper_bb.iloc[-1])
    if pd.isna(lb) or pd.isna(ub) or ub <= lb:
        return 50.0
    return ((price - lb) / (ub - lb)) * 100


def _generate_signal(
    price, sma_20, sma_50, upper_bb, lower_bb,
    rsi, macd_line, signal_line, macd_hist,
    change_7d, volume_surge, atr_pct,
) -> tuple[int, str, list[str]]:
    buy_points = 0
    sell_points = 0
    reasons = []

    current_sma20 = float(sma_20.iloc[-1]) if not pd.isna(sma_20.iloc[-1]) else price
    current_sma50 = float(sma_50.iloc[-1]) if not pd.isna(sma_50.iloc[-1]) else price
    current_upper = float(upper_bb.iloc[-1]) if not pd.isna(upper_bb.iloc[-1]) else price * 1.1
    current_lower = float(lower_bb.iloc[-1]) if not pd.isna(lower_bb.iloc[-1]) else price * 0.9
    current_macd = float(macd_line.iloc[-1]) if not pd.isna(macd_line.iloc[-1]) else 0
    current_signal = float(signal_line.iloc[-1]) if not pd.isna(signal_line.iloc[-1]) else 0
    current_hist = float(macd_hist.iloc[-1]) if not pd.isna(macd_hist.iloc[-1]) else 0
    prev_hist = float(macd_hist.iloc[-2]) if len(macd_hist) >= 2 and not pd.isna(macd_hist.iloc[-2]) else 0

    if rsi < 30:
        buy_points += 25
        reasons.append("RSI is oversold (below 30) — price may bounce up")
    elif rsi < 40:
        buy_points += 10
        reasons.append("RSI is getting low — approaching oversold territory")
    elif rsi > 70:
        sell_points += 25
        reasons.append("RSI is overbought (above 70) — price may pull back")
    elif rsi > 60:
        sell_points += 10
        reasons.append("RSI is getting high — approaching overbought territory")

    if price < current_lower:
        buy_points += 20
        reasons.append("Price dropped below lower Bollinger Band — potential bounce")
    elif price > current_upper:
        sell_points += 20
        reasons.append("Price is above upper Bollinger Band — may be overextended")

    if current_macd > current_signal and prev_hist <= 0 and current_hist > 0:
        buy_points += 20
        reasons.append("MACD just crossed above signal line — bullish momentum starting")
    elif current_macd < current_signal and prev_hist >= 0 and current_hist < 0:
        sell_points += 20
        reasons.append("MACD just crossed below signal line — bearish momentum starting")
    elif current_macd > current_signal:
        buy_points += 8
        reasons.append("MACD is above signal line — positive momentum")
    elif current_macd < current_signal:
        sell_points += 8
        reasons.append("MACD is below signal line — negative momentum")

    if price > current_sma20 and current_sma20 > current_sma50:
        buy_points += 15
        reasons.append("Price is above both moving averages — uptrend intact")
    elif price < current_sma20 and current_sma20 < current_sma50:
        sell_points += 15
        reasons.append("Price is below both moving averages — downtrend")
    elif price > current_sma20:
        buy_points += 5
        reasons.append("Price is above 20-day average")

    if volume_surge > 2.0:
        if change_7d > 0:
            buy_points += 10
            reasons.append(f"Volume surged {volume_surge:.1f}x with rising price — strong buying interest")
        else:
            sell_points += 10
            reasons.append(f"Volume surged {volume_surge:.1f}x with falling price — selling pressure")

    total = buy_points + sell_points
    if total == 0:
        return 0, "hold", ["No strong signals — wait for clearer direction"]

    if buy_points > sell_points:
        score = min(100, int((buy_points / max(total, 1)) * 100))
        return score, "buy", reasons
    elif sell_points > buy_points:
        score = min(100, int((sell_points / max(total, 1)) * 100))
        return score, "sell", reasons
    else:
        return 0, "hold", reasons
