from __future__ import annotations

from abc import ABC, abstractmethod

from src.core.enums import StrategyType
from src.core.models import Order, PortfolioState, ScreeningResult


class Strategy(ABC):
    @property
    @abstractmethod
    def strategy_type(self) -> StrategyType:
        ...

    @abstractmethod
    def get_screening_overrides(self) -> dict:
        ...

    @abstractmethod
    def construct_orders(self, signal: ScreeningResult, portfolio: PortfolioState) -> list[Order]:
        ...

    @abstractmethod
    def should_exit(self, current_price: float, entry_price: float, dte_remaining: int, config: dict) -> str | None:
        ...
