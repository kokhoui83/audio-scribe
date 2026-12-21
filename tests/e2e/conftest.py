"""End-to-end tests: the real page in Chromium, served by the real API (uvicorn, in a thread) on top of the
use cases of the acceptance tests, with fake speech models. They need a browser, which only the `e2e`
image has (./e2e.sh); elsewhere they are not collected."""

try:
    import playwright  # noqa: F401
except ImportError:
    collect_ignore_glob = ["test_*.py"]

import os
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import pytest
import uvicorn

from scribe.entrypoints.api import create_app
from tests.acceptance.conftest import World
from tests.fakes import FakeDecoder, recording

RESULTS = Path(os.environ.get("E2E_RESULTS", "test-results"))  # what a failed scenario leaves behind
MICROPHONE_SAYS = "Hello from the microphone."
WAIT_MS = 10_000  # the page refreshes every 2 seconds; a state is awaited for a few rounds


class MicrophoneDecoder(FakeDecoder):
    """The fake microphone makes real audio, which is not text: whatever is recorded 'says' one sentence,
    or what a scenario sets in `says`."""

    says = recording(("anna", MICROPHONE_SAYS))

    def _whole(self, path):
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            content = self.says
        return self.parse(content, path.name)


@dataclass
class Ui:
    page: object
    opened: list[str] = field(default_factory=list)  # the pop-ups the page opened, as "type: message"
    errors: list[str] = field(default_factory=list)  # script errors the page raised
    console: list[tuple[str, str]] = field(default_factory=list)  # (type, text) of each browser console line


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


@pytest.fixture
def world(tmp_path) -> World:
    world = World(tmp_path)
    world.decoder = MicrophoneDecoder()
    return world


@pytest.fixture
def server(world):
    """The real API on a free port of this machine."""
    config = uvicorn.Config(create_app(world.service), host="127.0.0.1", port=0, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not server.started:
        assert time.monotonic() < deadline and thread.is_alive(), "the API did not start"
        time.sleep(0.02)
    port = server.servers[0].sockets[0].getsockname()[1]
    yield f"http://127.0.0.1:{port}/"
    server.should_exit = True
    thread.join(10)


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


@pytest.fixture
def ui(browser, server, request) -> Ui:
    context = browser.new_context(permissions=["microphone"])
    context.tracing.start(screenshots=True, snapshots=True)
    page = context.new_page()
    ui = Ui(page)

    def on_dialog(dialog):
        ui.opened.append(f"{dialog.type}: {dialog.message}")
        dialog.dismiss()

    page.on("dialog", on_dialog)
    page.on("pageerror", lambda error: ui.errors.append(str(error)))
    page.on("console", lambda message: ui.console.append((message.type, message.text)))
    yield ui
    call = getattr(request.node, "report_call", None)
    if call is None or call.failed or ui.errors:
        # A screenshot of what the user was looking at, and a trace to step through (`playwright show-trace`).
        name = re.sub(r"\W+", "-", request.node.name).strip("-")
        RESULTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=RESULTS / f"{name}.png", full_page=True)
        context.tracing.stop(path=RESULTS / f"{name}.zip")
    else:
        context.tracing.stop()
    context.close()
    assert ui.errors == [], "the page raised script errors"
