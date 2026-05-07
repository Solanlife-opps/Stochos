from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import date

import pandas as pd

from src.core.models import OptionContract


class DataProvider(ABC):
    @abstractmethod
    def get_current_price(self, ticker: str) -> float:
        ...

    @abstractmethod
    def get_option_chain(self, ticker: str, expiry: date | None = None) -> list[OptionContract]:
        ...

    @abstractmethod
    def get_available_expiries(self, ticker: str) -> list[date]:
        ...

    @abstractmethod
    def get_historical_prices(self, ticker: str, period: str = "1y") -> pd.DataFrame:
        ...

    @abstractmethod
    def get_historical_volatility(self, ticker: str, window: int = 30) -> float:
        ...
