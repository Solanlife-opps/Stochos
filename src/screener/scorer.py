from __future__ import annotations

from src.core.enums import SignalStrength
from src.core.models import CriterionResult


def compute_composite_score(results: list[CriterionResult], config: dict) -> float:
    cfg = config.get("screening", {})
    weights = {
        "IV Rank": cfg.get("iv_rank", {}).get("weight", 0.20),
        "Delta": cfg.get("delta", {}).get("weight", 0.12),
        "Premium Yield": cfg.get("premium_yield_pct", {}).get("weight", 0.18),
        "DTE": cfg.get("dte", {}).get("weight", 0.08),
        "Liquidity": cfg.get("liquidity", {}).get("weight", 0.10),
        "Earnings Safety": cfg.get("earnings", {}).get("weight", 0.12),
        "Dividend Safety": cfg.get("dividend", {}).get("weight", 0.05),
        "Trend": cfg.get("trend", {}).get("weight", 0.08),
        "OTM Buffer": cfg.get("otm_buffer", {}).get("weight", 0.07),
    }

    total_weight = 0.0
    weighted_sum = 0.0

    for result in results:
        w = weights.get(result.name, 0.10)
        weighted_sum += result.score * w
        total_weight += w

    if total_weight <= 0:
        return 0.0

    return weighted_sum / total_weight


def classify_signal(score: float) -> SignalStrength:
    if score >= 75:
        return SignalStrength.STRONG
    if score >= 55:
        return SignalStrength.MODERATE
    return SignalStrength.WEAK
