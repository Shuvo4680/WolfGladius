import unittest

from app.errors import CircuitOpenError
from app.services.circuit_breaker import CLOSED, HALF_OPEN, OPEN, CircuitBreaker


class Clock:
    def __init__(self): self.t = 0.0
    def __call__(self): return self.t


def boom():
    raise RuntimeError("x")


class BreakerTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.cb = CircuitBreaker(3, 30, clock=self.clock)

    def test_opens_after_threshold(self):
        for _ in range(3):
            with self.assertRaises(RuntimeError):
                self.cb.call(boom)
        self.assertEqual(self.cb.state, OPEN)
        with self.assertRaises(CircuitOpenError):
            self.cb.call(lambda: 1)

    def test_success_resets_failures(self):
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                self.cb.call(boom)
        self.cb.call(lambda: 1)
        with self.assertRaises(RuntimeError):
            self.cb.call(boom)
        self.assertEqual(self.cb.state, CLOSED)

    def test_half_open_then_close(self):
        for _ in range(3):
            with self.assertRaises(RuntimeError):
                self.cb.call(boom)
        self.clock.t = 31
        self.assertEqual(self.cb.state, HALF_OPEN)
        self.assertEqual(self.cb.call(lambda: "ok"), "ok")
        self.assertEqual(self.cb.state, CLOSED)

    def test_half_open_failure_reopens(self):
        for _ in range(3):
            with self.assertRaises(RuntimeError):
                self.cb.call(boom)
        self.clock.t = 31
        with self.assertRaises(RuntimeError):
            self.cb.call(boom)
        self.assertEqual(self.cb.state, OPEN)

    def test_half_open_allows_single_trial(self):
        for _ in range(3):
            self.cb.record_failure()
        self.clock.t = 31
        self.assertTrue(self.cb.allow_request())
        self.assertFalse(self.cb.allow_request())

    def test_ignored_exception_not_counted(self):
        for _ in range(5):
            with self.assertRaises(KeyError):
                self.cb.call(lambda: (_ for _ in ()).throw(KeyError()), ignore=(KeyError,))
        self.assertEqual(self.cb.state, CLOSED)


if __name__ == "__main__":
    unittest.main()
