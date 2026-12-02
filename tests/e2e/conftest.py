"""End-to-end tests: the real page in Chromium, served by the real API (uvicorn, in a thread) on top of the
use cases of the acceptance tests, with fake speech models. They need a browser, which only the `e2e`
image has (./e2e.sh); elsewhere they are not collected."""

try:
    import playwright  # noqa: F401
except ImportError:
    collect_ignore_glob = ["test_*.py"]

import threading
import time
from dataclasses import dataclass, field

import pytest
import uvicorn

from scribe.entrypoints.api import create_app
from tests.acceptance.conftest import World
from tests.fakes import FakeDecoder, recording

MICROPHONE_SAYS = "Hello from the microphone."
WAIT_MS = 10_000  # the page refreshes every 2 seconds; a state is awaited for a few rounds


class MicrophoneDecoder(FakeDecoder):
    """The fake microphone makes real audio, which is not text: whatever is recorded 'says' one sentence."""

    def _whole(self, path):
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            content = recording(("anna", MICROPHONE_SAYS))
        return self.parse(content, path.name)


@dataclass
class Ui:
    page: object
    opened: list[str] = field(default_factory=list)  # the pop-ups the page opened, as "type: message"
    errors: list[str] = field(default_factory=list)  # script errors the page raised
    answer: str = "no"  # what to say to a confirmation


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
def ui(browser, server) -> Ui:
    context = browser.new_context(permissions=["microphone"])
    page = context.new_page()
    ui = Ui(page)

    def on_dialog(dialog):
        ui.opened.append(f"{dialog.type}: {dialog.message}")
        dialog.accept() if ui.answer == "yes" else dialog.dismiss()

    page.on("dialog", on_dialog)
    page.on("pageerror", lambda error: ui.errors.append(str(error)))
    yield ui
    context.close()
    assert ui.errors == [], "the page raised script errors"
