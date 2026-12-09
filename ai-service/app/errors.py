"""Domain errors. The API layer maps these to HTTP status codes."""


class WolfError(Exception):
    """Base class for service errors."""


class InputValidationError(WolfError, ValueError):
    """Caller supplied invalid input (HTTP 422)."""


class LLMError(WolfError):
    """LLM call failed or returned unusable output."""


class CircuitOpenError(WolfError):
    """The circuit breaker is open; the call was not attempted."""


class PIIBlockedError(WolfError):
    """Outbound text still contained PII; the call was blocked."""


class SQLParseError(WolfError, ValueError):
    """The SQL dump could not be parsed."""


class MaskingError(WolfError):
    """Masking failed or broke integrity; nothing was changed."""


class RepoError(WolfError, ValueError):
    """Git repository path invalid, forbidden or unreadable."""


class SSRFError(WolfError, ValueError):
    """URL rejected by SSRF protection."""
