import unittest

from app.errors import SSRFError
from app.services.ssrf import trace_redirects, validate_url

PUBLIC = lambda host, port: ["93.184.216.34"]  # pretend DNS


class FakeResp:
    def __init__(self, status, location=None):
        self.status_code, self.headers, self.closed = status, ({"Location": location} if location else {}), False

    def close(self):
        self.closed = True


class FakeSession:
    def __init__(self, routes):
        self.routes, self.calls = routes, []

    def get(self, url, **kw):
        assert kw.get("allow_redirects") is False, "redirects must be followed manually"
        self.calls.append(url)
        return self.routes[url]


class ValidateTests(unittest.TestCase):
    def blocked(self, url, resolver=PUBLIC):
        with self.assertRaises(SSRFError, msg=url):
            validate_url(url, resolver)

    def test_allows_public(self):
        v = validate_url("https://example.com/path?q=1", PUBLIC)
        self.assertEqual((v.hostname, v.port, v.ips), ("example.com", 443, ["93.184.216.34"]))
        self.assertEqual(validate_url("http://8.8.8.8/").port, 80)
        self.assertEqual(validate_url("https://shop.example.com:8443/", PUBLIC).port, 8443)

    def test_blocks_localhost_and_loopback(self):
        for u in ("http://localhost/", "http://LOCALHOST:80/", "http://localhost./", "http://app.localhost/",
                  "http://127.0.0.1/", "http://127.1/", "http://[::1]/", "http://0.0.0.0/",
                  "http://[::ffff:127.0.0.1]/", "http://[::]/"):
            self.blocked(u)

    def test_blocks_private_and_internal_ranges(self):
        for u in ("http://10.0.0.5/", "http://172.16.0.1/", "http://172.31.255.255/", "http://192.168.1.1/",
                  "http://169.254.169.254/latest/meta-data/", "http://100.64.0.1/", "http://[fd00::1]/",
                  "http://[fe80::1]/", "http://224.0.0.1/", "http://[::ffff:10.0.0.1]/", "http://240.0.0.1/"):
            self.blocked(u)

    def test_blocks_obfuscated_ip_forms(self):
        for u in ("http://2130706433/", "http://0x7f000001/", "http://0x7f.0.0.1/", "http://0177.0.0.1/",
                  "http://017700000001/", "http://167772161/"):
            self.blocked(u)

    def test_blocks_internal_hostnames(self):
        for u in ("http://metadata.google.internal/", "http://db.internal/", "http://printer.local/",
                  "http://router.lan/"):
            self.blocked(u)

    def test_blocks_hostname_resolving_to_private(self):
        self.blocked("http://evil.example.com/", lambda h, p: ["127.0.0.1"])
        self.blocked("http://evil.example.com/", lambda h, p: ["93.184.216.34", "10.0.0.1"])  # any bad IP fails
        self.blocked("http://evil.example.com/", lambda h, p: ["::ffff:192.168.0.1"])
        self.blocked("http://evil.example.com/", lambda h, p: [])

    def test_blocks_unsafe_schemes_and_shapes(self):
        for u in ("file:///etc/passwd", "ftp://example.com/", "gopher://example.com/", "javascript:alert(1)",
                  "//example.com/", "example.com", "", "   ", "http://", "http://user:pw@example.com/",
                  "http://example.com@127.0.0.1/", "http://exa mple.com/", "http://example.com\\@127.0.0.1/",
                  "http://example.com:22/", "http://example.com:99999/", "http://example.com/\n", "http://" + "a" * 3000):
            self.blocked(u)

    def test_non_string(self):
        with self.assertRaises(SSRFError):
            validate_url(None)  # type: ignore


class RedirectTests(unittest.TestCase):
    def test_safe_redirect_chain_followed(self):
        s = FakeSession({"https://a.example.com/": FakeResp(301, "/next"), "https://a.example.com/next": FakeResp(200)})
        r = trace_redirects("https://a.example.com/", s, PUBLIC)
        self.assertEqual((r["final_url"], r["redirects"], r["status"]), ("https://a.example.com/next", 1, 200))

    def test_redirect_to_internal_is_blocked_before_request(self):
        for target in ("http://127.0.0.1/admin", "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd",
                       "http://localhost:8080/", "http://[::1]/", "http://10.1.1.1/"):
            s = FakeSession({"https://a.example.com/": FakeResp(302, target)})
            with self.assertRaises(SSRFError, msg=target):
                trace_redirects("https://a.example.com/", s, PUBLIC)
            self.assertEqual(s.calls, ["https://a.example.com/"])  # the internal target was never contacted

    def test_redirect_loop_limited(self):
        s = FakeSession({"https://a.example.com/": FakeResp(302, "/")})
        with self.assertRaises(SSRFError):
            trace_redirects("https://a.example.com/", s, PUBLIC, max_redirects=3)
        self.assertEqual(len(s.calls), 4)

    def test_first_hop_validated(self):
        with self.assertRaises(SSRFError):
            trace_redirects("http://127.0.0.1/", FakeSession({}), PUBLIC)

    def test_redirect_to_host_resolving_internal_blocked(self):
        def resolver(host, port):
            return ["10.0.0.9"] if host == "intranet.example.com" else ["93.184.216.34"]
        s = FakeSession({"https://a.example.com/": FakeResp(307, "https://intranet.example.com/")})
        with self.assertRaises(SSRFError):
            trace_redirects("https://a.example.com/", s, resolver)


if __name__ == "__main__":
    unittest.main()
