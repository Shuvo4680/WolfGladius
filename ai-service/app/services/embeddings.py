"""Embedding providers. Default is a local TF-IDF model (no network, no data leaves the service).

NOTE: TF-IDF is lexical (shared vocabulary), not deep semantic similarity. For true semantic matching set
EMBEDDING_PROVIDER=http and configure an OpenAI-compatible embeddings API (text is PII-guarded first).
"""
from __future__ import annotations

from typing import Callable, Optional, Protocol

import numpy as np
import requests
from scipy.sparse import hstack
from sklearn.feature_extraction.text import TfidfVectorizer

from app.config import Settings, get_settings
from app.errors import LLMError
from app.services.privacy_guard import sanitize_for_external


class Embedder(Protocol):
    name: str

    def embed(self, texts: list[str]) -> np.ndarray: ...


class TfidfEmbedder:
    name = "local-tfidf"

    def embed(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, 0))
        blocks = []
        # word n-grams (shared vocabulary) + character n-grams (so "register"/"registration" still overlap)
        for vec in (TfidfVectorizer(stop_words="english", ngram_range=(1, 2), sublinear_tf=True),
                    TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True)):
            try:
                blocks.append(vec.fit_transform(texts))
            except ValueError:  # empty vocabulary (e.g. only stop words)
                continue
        if not blocks:
            return np.zeros((len(texts), 1))
        X = hstack(blocks).toarray()
        return X / np.maximum(np.linalg.norm(X, axis=1, keepdims=True), 1e-12)


Transport = Callable[[str, dict, dict, float], dict]


def _http_transport(url, headers, payload, timeout):
    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=timeout)
    except requests.RequestException as exc:
        raise LLMError(f"Embedding request failed: {type(exc).__name__}") from exc
    if resp.status_code != 200:
        raise LLMError(f"Embedding API returned HTTP {resp.status_code}")
    return resp.json()


class HttpEmbedder:
    name = "http"

    def __init__(self, settings: Optional[Settings] = None, transport: Optional[Transport] = None, batch: int = 64):
        self._settings, self._transport, self._batch = settings, transport or _http_transport, batch

    def embed(self, texts: list[str]) -> np.ndarray:
        s = self._settings or get_settings()
        if not s.embedding_api_key:
            raise LLMError("EMBEDDING_API_KEY is not configured")
        clean = [sanitize_for_external(t)[0] for t in texts]  # raises PIIBlockedError if PII remains
        out = []
        for i in range(0, len(clean), self._batch):
            chunk = clean[i:i + self._batch]
            data = self._transport(f"{s.embedding_base_url}/embeddings",
                                   {"Authorization": f"Bearer {s.embedding_api_key}"},
                                   {"model": s.embedding_model, "input": chunk}, s.llm_timeout)
            try:
                items = sorted(data["data"], key=lambda d: d["index"])
                out.extend(d["embedding"] for d in items)
            except (KeyError, TypeError) as exc:
                raise LLMError("Unexpected embedding response shape") from exc
        if len(out) != len(texts):
            raise LLMError("Embedding count mismatch")
        return np.array(out, dtype=float)


def get_embedder(settings: Optional[Settings] = None) -> Embedder:
    s = settings or get_settings()
    return HttpEmbedder(s) if s.embedding_provider == "http" else TfidfEmbedder()
