"""The web edition's journeys in a real browser: the built page in Chromium,
with the fake speech engine (QR-06). These prove the chain the node tests
cannot — the page assembly, the transport swap, the engine worker, the OPFS
file store and the IndexedDB queue all working together in a browser.

The journeys mirror the server's e2e where the behaviour is the same (plan,
decision 11); they are added as the web edition's steps land.
"""

try:
    import playwright  # noqa: F401
except ImportError:
    collect_ignore_glob = ["test_*.py"]

from playwright.sync_api import expect


def _row(ui, name: str):
    return ui.page.locator("tr[data-job-id]", has_text=name)


def _status(row):
    return row.locator("span[class^='status-']").first


def _upload(ui, name: str, content: str) -> None:
    ui.page.locator("#file").set_input_files(files=[{"name": name, "mimeType": "audio/mpeg", "buffer": content.encode()}])


def _speech(*lines: tuple[str, str]) -> str:
    """The fake "recording": one line per utterance, `voice: what is said`."""
    return "".join(f"{voice}: {text}\n" for voice, text in lines)


def test_a_file_is_uploaded_transcribed_and_read(ui):
    # FR-71, FR-72: the page takes a file and transcribes it on the device.
    _upload(ui, "interview.mp3", _speech(("anna", "Good morning Ben."), ("ben", "Morning. Shall we start?")))
    row = _row(ui, "interview.mp3")
    expect(row).to_be_visible()
    # The engine's own loop takes the job; nothing on the page ticks a worker (QR-13).
    expect(_status(row)).to_have_text("done", timeout=20_000)
    # FR-76: the job survives a reload of the page — the queue is the browser's.
    ui.page.reload()
    expect(_status(_row(ui, "interview.mp3"))).to_have_text("done", timeout=20_000)
