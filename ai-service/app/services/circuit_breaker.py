"""Small thread-safe circuit breaker: CLOSED -> OPEN -> HALF_OPEN -> CLOSED."""
from __future__ import annotations

import threading
import time
from typing import Callable

from app.errors import CircuitOpenError

CLOSED, OPEN, HALF_OPEN = "closed", "open", "half_open"


class CircuitBreaker:
    def __init__(self, failure_threshold: int = 3, recovery_seconds: float = 60.0,
                 clock: Callable[[], float] = time.monotonic):
        if failure_threshold < 1:
            raise ValueError("failure_threshold must be >= 1")
        self.failure_threshold = failure_threshold
        self.recovery_seconds = recovery_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._state = CLOSED
        self._failures = 0
        self._opened_at = 0.0
        self._half_open_in_flight = False

    @property
    def state(self) -> str:
        with self._lock:
            self._maybe_half_open()
            return self._state

    def _maybe_half_open(self) -> None:
        if self._state == OPEN and self._clock() - self._opened_at >= self.recovery_seconds:
            self._state = HALF_OPEN
            self._half_open_in_flight = False

    def allow_request(self) -> bool:
        with self._lock:
            self._maybe_half_open()
            if self._state == CLOSED:
                return True
            if self._state == HALF_OPEN and not self._half_open_in_flight:
                self._half_open_in_flight = True  # exactly one trial call
                return True
            return False

    def record_success(self) -> None:
        with self._lock:
            self._state, self._failures, self._half_open_in_flight = CLOSED, 0, False

    def record_failure(self) -> None:
        with self._lock:
            self._failures += 1
            if self._state == HALF_OPEN or self._failures >= self.failure_threshold:
                self._state = OPEN
                self._opened_at = self._clock()
                self._half_open_in_flight = False

    def call(self, fn: Callable, *args, ignore: tuple = (), **kwargs):
        """Run fn through the breaker. Exceptions listed in `ignore` are re-raised but not counted as failures."""
        if not self.allow_request():
            raise CircuitOpenError("Circuit breaker is open")
        try:
            result = fn(*args, **kwargs)
        except ignore:
            with self._lock:  # a blocked call is not a failure; free the half-open trial slot
                self._half_open_in_flight = False
            raise
        except Exception:
            self.record_failure()
            raise
        self.record_success()
        return result

    def status(self) -> dict:
        return {"state": self.state, "consecutive_failures": self._failures,
                "failure_threshold": self.failure_threshold, "recovery_seconds": self.recovery_seconds}
