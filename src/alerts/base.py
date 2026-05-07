from __future__ import annotations

from abc import ABC, abstractmethod

from src.core.models import ScreeningResult


class AlertChannel(ABC):
    @abstractmethod
    def send(self, results: list[ScreeningResult], market: str, strategy: str) -> None:
        ...
