"""End-to-end tests for the web edition: the built page (web/dist) in a real
browser (Chromium), served statically, with the fake speech engine (QR-06 — no
speech model is loaded in an automated test).

The page is the server's, built from the same static/ folder with the transport
swapped for the local one over the engine worker (plan, decision 8). The fake
engine is what the worker runs when the page asks for it: the harness asks by
setting window.__SCRIBE_ENGINE_OPTIONS__ before the page loads, exactly as a
production page would choose its model (FR-72).

They need a browser, which only the `e2e` image has (./web/e2e.sh); elsewhere
they are not collected.
"""

try:
    import playwright  # noqa: F401
except ImportError:
    collect_ignore_glob = ["test_*.py"]

import os
import re
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

RESULTS = Path(os.environ.get("E2E_RESULTS", "test-results"))  # what a failed scenario leaves behind
WAIT_MS = 10_000  # the page refreshes every 2 seconds; a state is awaited for a few rounds


def recording(*lines: tuple[str, str]) -> str:
    """The fake "recording": one line per utterance, `voice: what is said`."""
    return "".join(f"{voice}: {text}\n" for voice, text in lines)


class _Handler(SimpleHTTPRequestHandler):
    # ES modules and module workers need a JavaScript MIME type; the map the
    # container ships may not have one for .js, and .wasm must be right too.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".map": "application/json",
    }

    def log_message(self, *args):  # keep the test output clean
        pass


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    """Keeps each phase's report on the test, so that a fixture can tell at teardown whether it failed."""
    report = yield
    setattr(item, f"report_{report.when}", report)
    return report


@pytest.hookimpl(trylast=True)
def pytest_sessionfinish():
    """The files were made by the container's user; let the person who ran it delete them."""
    for folder, _, names in os.walk(RESULTS):
        os.chmod(folder, 0o777)
        for name in names:
            os.chmod(Path(folder) / name, 0o666)


@pytest.fixture(scope="session")
def site():
    """The built page, served statically on a free port of this machine."""
    dist = Path(__file__).resolve().parents[2] / "dist"
    assert dist.is_dir(), "the page is not built; run `npm run build` in web/"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(_Handler, directory=str(dist)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


@pytest.fixture(scope="session")
def browser():
    from playwright.sync_api import expect, sync_playwright

    expect.set_options(timeout=WAIT_MS)
    with sync_playwright() as playwright:
        # A fake microphone that makes a test tone, and no question about allowing it.
        chromium = playwright.chromium.launch(
            args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
        )
        yield chromium
        chromium.close()


class Ui:
    def __init__(self, page, errors, console):
        self.page = page
        self.errors = errors
        self.console = console  # (type, text) of each browser console line, the engine worker's included


@pytest.fixture
def ui(browser, site, request):
    """The page in a browser, asking the engine for the fake mode before it loads."""
    context = browser.new_context(permissions=["microphone"])
    context.tracing.start(screenshots=True, snapshots=True)
    page = context.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    console: list[tuple[str, str]] = []
    page.on("console", lambda message: console.append((message.type, message.text)))
    # The fake engine: the worker uses it when the page asks for the fake model.
    page.add_init_script("window.__SCRIBE_ENGINE_OPTIONS__ = { model: 'fake' }")
    page.goto(site)
    yield Ui(page, errors, console)
    call = getattr(request.node, "report_call", None)
    if call is None or call.failed or errors:
        # A screenshot of what the user was looking at, and a trace to step through (`playwright show-trace`).
        name = re.sub(r"\W+", "-", request.node.name).strip("-")
        RESULTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=RESULTS / f"{name}.png", full_page=True)
        context.tracing.stop(path=RESULTS / f"{name}.zip")
    else:
        context.tracing.stop()
    context.close()
    assert errors == [], f"the page raised script errors: {errors}"
