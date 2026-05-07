from __future__ import annotations

from pathlib import Path

import yaml

from src.core.enums import StrategyType

CONFIG_DIR = Path(__file__).parent.parent.parent / "config"


def _deep_merge(base: dict, override: dict) -> dict:
    merged = base.copy()
    for key, value in override.items():
        if key in merged and isinstance(merged[key], dict) and isinstance(value, dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def load_config(strategy: StrategyType | None = None) -> dict:
    default_path = CONFIG_DIR / "default.yaml"
    with open(default_path) as f:
        config = yaml.safe_load(f)

    if strategy:
        strategy_path = CONFIG_DIR / f"{strategy.value}.yaml"
        if strategy_path.exists():
            with open(strategy_path) as f:
                overrides = yaml.safe_load(f) or {}
            config = _deep_merge(config, overrides)

    return config
