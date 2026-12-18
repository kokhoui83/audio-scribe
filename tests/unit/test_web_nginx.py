"""The web edition's CSP must allow every origin its engine reaches.

The page downloads its models from the Hugging Face hub, and the hub answers a
resolve request with a redirect to its Xet/CDN storage; a redirect target the
CSP does not list is blocked before a byte arrives, and the worker then reports
a bare "Failed to fetch".
"""

import re
from pathlib import Path

CONF = Path(__file__).parents[2] / "docker" / "web-nginx.conf"


def csp() -> str:
    """The Content-Security-Policy the web nginx sends, as one string."""
    text = CONF.read_text(encoding="utf-8")
    match = re.search(r'Content-Security-Policy "([^"]+)"', text)
    assert match is not None, "the web nginx config must send a Content-Security-Policy header"
    return match.group(1)


def sources_of(directive_name: str) -> list[str]:
    """The source expressions of one CSP directive, as a list."""
    for part in csp().split(";"):
        tokens = part.split()
        if tokens and tokens[0] == directive_name:
            return tokens[1:]
    raise AssertionError(f"the CSP has no {directive_name} directive")


def test_the_connect_src_allows_the_model_hub_and_its_cdns():
    # The engine fetches its models from the hub, and the hub answers a resolve
    # request with a redirect to its Xet/CDN storage; both the hub and the
    # redirect target must be listed or the download is blocked before a byte
    # arrives and the worker reports "Failed to fetch".
    sources = sources_of("connect-src")
    assert "'self'" in sources
    assert "https://huggingface.co" in sources
    assert "https://*.huggingface.co" in sources
    assert "https://*.hf.co" in sources


def headers() -> dict[str, str]:
    """Every add_header of the web nginx config, by header name."""
    text = CONF.read_text(encoding="utf-8")
    return dict(re.findall(r'add_header (\S+) "([^"]+)"', text))


def test_the_page_is_served_with_security_headers():
    # Review finding 17: the page runs untrusted audio through WebAssembly in the
    # visitor's browser, so it must not be framed, sniffed or allowed to load
    # code from anywhere but itself.
    sent = headers()
    assert sent["X-Content-Type-Options"] == "nosniff"
    assert sent["X-Frame-Options"] == "DENY"
    assert "Referrer-Policy" in sent
    assert "'self'" in sources_of("script-src")
    assert sources_of("frame-ancestors") == ["'none'"]
