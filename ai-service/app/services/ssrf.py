"""Module 8: SSRF protection. Block localhost, private/internal/reserved IPs, unsafe schemes and bad redirects.

Known limitation (documented in README): validate-then-connect has a DNS-rebinding window because the HTTP
library resolves the name again. Mitigation is network egress filtering on the Runner (see PDF section 5.2).
"""
from __future__ import annotations

import ipaddress
import re
import socket
from dataclasses import dataclass
from typing import Callable, Optional
from urllib.parse import urljoin, urlsplit

from app.config import get_settings
from app.errors import SSRFError

MAX_URL_LEN = 2048
BLOCKED_HOSTS = {"localhost", "metadata.google.internal", "metadata", "instance-data"}
BLOCKED_SUFFIXES = (".localhost", ".local", ".internal", ".localdomain", ".lan", ".home", ".corp", ".intranet")
EXTRA_BLOCKED_NETS = [ipaddress.ip_network(n) for n in (
    "64:ff9b::/96", "2002::/16", "2001::/32", "100.64.0.0/10", "192.0.0.0/24", "198.18.0.0/15",
    "169.254.0.0/16", "0.0.0.0/8", "240.0.0.0/4")]
REDIRECT_CODES = {301, 302, 303, 307, 308}

Resolver = Callable[[str, int], list]


def default_resolver(host: str, port: int) -> list:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise SSRFError("Host could not be resolved") from exc
    return [i[4][0] for i in infos]


@dataclass
class ValidatedURL:
    url: str
    hostname: str
    port: int
    ips: list


def _ip_blocked(ip: ipaddress._BaseAddress) -> Optional[str]:
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return _ip_blocked(ip.ipv4_mapped)
        if ip.sixtofour is not None and _ip_blocked(ip.sixtofour):
            return "6to4 address embedding a blocked IPv4"
    if not ip.is_global or ip.is_multicast or ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_reserved \
            or ip.is_unspecified:
        return "non-public address"
    for net in EXTRA_BLOCKED_NETS:
        if ip.version == net.version and ip in net:
            return "reserved/internal network"
    return None


def _parse_ip_literal(host: str):
    """Understand normal and obfuscated IPv4 (decimal 2130706433, hex 0x7f.1, octal 0177.0.0.1, short 127.1)."""
    h = host.strip("[]")
    try:
        return ipaddress.ip_address(h)
    except ValueError:
        pass
    if re.fullmatch(r"[0-9a-fA-FxX.]+", h) and re.search(r"\d", h):
        try:
            return ipaddress.IPv4Address(socket.inet_aton(h))
        except OSError:
            pass
    return None


def validate_url(url: str, resolver: Optional[Resolver] = None, allowed_ports=None) -> ValidatedURL:
    if not isinstance(url, str) or not url.strip():
        raise SSRFError("URL is empty")
    url = url.strip(" ")  # only plain spaces are trimmed; tabs/newlines/control chars are rejected below
    if len(url) > MAX_URL_LEN:
        raise SSRFError("URL is too long")
    if re.search(r"[\x00-\x20\x7f\\]", url):
        raise SSRFError("URL contains whitespace, control characters or backslashes")
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        raise SSRFError("URL is malformed")
    if parts.scheme.lower() not in ("http", "https"):
        raise SSRFError("Only http and https URLs are allowed")
    if parts.username is not None or parts.password is not None or "@" in parts.netloc:
        raise SSRFError("Credentials in URL are not allowed")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise SSRFError("URL has no host")
    port = port or (443 if parts.scheme.lower() == "https" else 80)
    allowed = allowed_ports if allowed_ports is not None else get_settings().ssrf_allowed_ports
    if port not in allowed:
        raise SSRFError(f"Port {port} is not allowed")
    if host in BLOCKED_HOSTS or host.endswith(BLOCKED_SUFFIXES):
        raise SSRFError("Internal host names are not allowed")
    literal = _parse_ip_literal(host)
    if literal is not None:
        ips = [literal]
    else:
        try:
            host.encode("idna")
        except UnicodeError:
            raise SSRFError("Host name is invalid")
        ips = []
        for raw in (resolver or default_resolver)(host, port):
            try:
                ips.append(ipaddress.ip_address(raw.split("%")[0]))
            except ValueError:
                raise SSRFError("Resolver returned an invalid address")
        if not ips:
            raise SSRFError("Host did not resolve to any address")
    for ip in ips:  # EVERY resolved address must be public
        why = _ip_blocked(ip)
        if why:
            raise SSRFError(f"Target resolves to a blocked address ({why})")
    return ValidatedURL(url, host, port, [str(i) for i in ips])


def trace_redirects(url: str, session=None, resolver: Optional[Resolver] = None, max_redirects: int = 3,
                    timeout: float = 5.0) -> dict:
    """Follow redirects MANUALLY, validating every hop. No response body is returned."""
    if session is None:
        import requests
        session = requests.Session()
    chain, current = [], url
    for hop in range(max_redirects + 1):
        v = validate_url(current, resolver)
        resp = session.get(v.url, allow_redirects=False, timeout=timeout, stream=True,
                           headers={"User-Agent": "WolfGladius-SSRF-Check/1.0"})
        try:
            status = resp.status_code
            loc = resp.headers.get("Location")
        finally:
            resp.close()
        chain.append({"url": v.url, "status": status})
        if status in REDIRECT_CODES and loc:
            if hop == max_redirects:
                raise SSRFError("Too many redirects")
            current = urljoin(v.url, loc)
            continue
        return {"final_url": v.url, "status": status, "redirects": hop, "chain": chain}
    raise SSRFError("Too many redirects")  # pragma: no cover
