"""The web edition's journeys in a real browser: the built page in Chromium,
with the fake speech engine (QR-06). These prove the chain the node tests
cannot — the page assembly, the transport swap, the engine worker, the OPFS
file store and the IndexedDB queue all working together in a browser.

The journeys mirror the server's e2e where the behaviour is the same (plan,
decision 11); they are added as the web edition's steps land.
"""

import re
from pathlib import Path

try:
    import playwright  # noqa: F401
except ImportError:
    collect_ignore_glob = ["test_*.py"]

from playwright.sync_api import expect


def _row(ui, name: str):
    return ui.page.locator("tr[data-job-id]", has_text=name)


def _button(ui, label: str, name: str):
    # The accessible name is "<label> <filename>" (jobs.js); match it exactly —
    # a substring would also match the other buttons when the filename contains
    # the label (e.g. "inVIEW" in "interview.mp3").
    return ui.page.get_by_role("button", name=f"{label} {name}", exact=True)


def _status(row):
    return row.locator("span[class^='status-']").first


def _upload(ui, name: str, content: str) -> None:
    ui.page.locator("#file").set_input_files(
        files=[{"name": name, "mimeType": "audio/mpeg", "buffer": content.encode()}]
    )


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
    # FR-73: speakers are identified — the viewer shows them, labelled as on the server.
    _button(ui, "View", "interview.mp3").click()
    viewer = ui.page.locator("#viewer-text")
    expect(viewer).to_contain_text("Speaker 1")
    expect(viewer).to_contain_text("Good morning Ben.")
    expect(viewer).to_contain_text("Speaker 2")
    expect(viewer).to_contain_text("Morning. Shall we start?")
    # FR-77: the download links are real links to the text, not a stringified
    # promise (review finding 2): each is a blob URL.
    links = ui.page.locator("#downloads a")
    expect(links.first).to_have_attribute("href", re.compile(r"^blob:"))
    assert ui.page.locator("#downloads a").count() == 5
    # Every link works, the first as well as the last (the viewer asks for them
    # in a row), and saves a file named after the recording, instead of opening
    # a tab with a "file not found" page.
    for index in (0, 4):
        with ui.page.expect_download() as download:
            links.nth(index).click()
        saved = Path(download.value.path()).read_text(encoding="utf-8")
        assert "Good morning Ben." in saved
        assert download.value.suggested_filename.startswith("interview.")


def test_a_recording_is_made_and_transcribed(ui):
    # FR-74: a recording is made in the page and transcribed. The fake
    # microphone makes a real tone, which is not text: the fake decoder stands
    # in for one known sentence. (The text-so-far preview is covered by the
    # recording.feature scenarios, where the fake audio is controlled.)
    ui.page.locator("#record").click()
    row = ui.page.locator("tr[data-job-id]", has_text="Recording ")
    expect(row).to_be_visible()
    # A piece every few seconds goes to the engine's OPFS file at its offset.
    ui.page.wait_for_timeout(6_000)  # let one piece arrive
    ui.page.locator("#record").click()  # Stop
    expect(_status(row)).to_have_text("done", timeout=20_000)
    ui.page.locator("tr[data-job-id]", has_text="Recording ").get_by_role("button", name="View").click()
    expect(ui.page.locator("#viewer-text")).to_contain_text("Hello from the microphone.")


def test_a_cancelled_recording_stops_and_accepts_no_more_audio(ui):
    # FR-58 (as on the server): the engine refuses the next piece of a
    # cancelled recording, and the page stops recording by itself.
    record = ui.page.locator("#record")
    record.click()
    expect(record).to_have_text("Stop")
    row = ui.page.locator("tr[data-job-id]", has_text="Recording ")
    expect(row).to_be_visible()
    ui.page.wait_for_timeout(6_000)  # let one piece arrive
    row.get_by_role("button", name=re.compile(r"^Cancel ")).click()
    expect(_status(row)).to_have_text("cancelled", timeout=20_000)
    # A piece is sent every 5 seconds; the refusal of the next one stops it.
    expect(record).to_have_text("Record", timeout=20_000)
    expect(_status(row)).to_have_text("cancelled")
    # FR-82: the page says it was cancelled, not that something failed.
    note = ui.page.locator("#record-note")
    expect(note).to_contain_text("was cancelled")
    expect(note.get_by_role("link")).to_have_count(0)
    expect(note.locator(".error")).to_have_count(0)


def test_the_precision_choice_is_remembered(ui):
    # FR-72: the precision is the user's choice, remembered per device.
    select = ui.page.locator("#precision")
    expect(select).to_be_visible()
    # Every choice shows its download size.
    expect(select.locator("option").first).to_contain_text("MB")
    # Choosing a precision restarts the engine with it; the choice survives a
    # reload — it is remembered per device.
    values = select.locator("option").evaluate_all("els => els.map(e => e.value)")
    other = next(v for v in values if v != select.input_value())
    select.select_option(other)
    expect(ui.page.locator("#precision")).to_have_value(other)
    ui.page.reload()
    expect(ui.page.locator("#precision")).to_have_value(other)


def test_the_download_progress_line_renders(ui):
    # Step 15: the engine's progress events reach the page as window events;
    # the line shows the share of bytes and goes away when the download is
    # done. (The real events come from the model download, verified with the
    # real models — plan, step 19; here the page-side contract is pinned with
    # synthetic events, and no speech model is loaded, QR-06.)
    ui.page.evaluate(
        "window.dispatchEvent(new CustomEvent('scribe-engine-event', "
        "{detail: {event: 'progress', status: 'progress_total', progress: 42}}))"
    )
    expect(ui.page.locator("#model-progress")).to_contain_text("42%")
    ui.page.evaluate(
        "window.dispatchEvent(new CustomEvent('scribe-engine-event', "
        "{detail: {event: 'progress', status: 'done'}}))"
    )
    expect(ui.page.locator("#model-progress")).to_be_hidden()


def test_the_page_works_offline_after_its_first_run(ui):
    # FR-80: the first online run caches the page's files in the service
    # worker; with the network off the page still loads and works end to end
    # (the fake engine needs no network; the real models' offline path is
    # transformers.js's own Cache API cache, verified with the real models —
    # plan, step 19). No speech model is loaded here (QR-06).
    ui.page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=10_000)
    ui.page.context.set_offline(True)
    try:
        ui.page.reload()
        _upload(ui, "offline.mp3", _speech(("anna", "Hello from offline.")))
        expect(_status(_row(ui, "offline.mp3"))).to_have_text("done", timeout=20_000)
    finally:
        ui.page.context.set_offline(False)


def test_a_job_is_cancelled_retried_archived_restored_and_deleted(ui):
    # The management journey, as on the server: a queued job is cancelled and
    # run again; a finished job is archived, put back, and only deleted for
    # good after the user has agreed (FR-78). The fake speech engine makes the
    # job finish on its own; no speech model is loaded (QR-06).
    _upload(ui, "memo.mp3", _speech(("anna", "Hello there.")))
    row = _row(ui, "memo.mp3")
    expect(row).to_be_visible()
    # A queued job can be cancelled, and a cancelled job run again.
    _button(ui, "Cancel", "memo.mp3").click()
    expect(_status(row)).to_have_text("cancelled", timeout=20_000)
    _button(ui, "Retry", "memo.mp3").click()
    expect(_status(row)).to_have_text("done", timeout=20_000)
    # A finished job is archived without being asked, and put back.
    _button(ui, "Archive", "memo.mp3").click()
    expect(row).to_have_count(0)
    ui.page.locator("#tab-archive").click()
    expect(_row(ui, "memo.mp3")).to_be_visible()
    _button(ui, "Restore", "memo.mp3").click()
    expect(row).to_have_count(0)
    ui.page.locator("#tab-today").click()
    expect(_row(ui, "memo.mp3")).to_be_visible()
    # An archived job is only deleted for good after the user has agreed — and
    # a cancelled answer leaves it be. The question is the page's own dialog.
    _button(ui, "Archive", "memo.mp3").click()
    ui.page.locator("#tab-archive").click()
    question = ui.page.locator("dialog#erase[open]")
    delete_button = ui.page.get_by_role("button", name="Delete memo.mp3 permanently", exact=True)
    delete_button.click()
    expect(question).to_contain_text("memo.mp3")
    expect(question).to_contain_text("cannot be undone")
    question.get_by_role("button", name="Cancel", exact=True).click()
    expect(row).to_be_visible()
    delete_button.click()
    question.get_by_role("button", name="Delete permanently", exact=True).click()
    expect(row).to_have_count(0, timeout=20_000)


def test_the_options_chosen_for_an_upload_reach_the_job(ui):
    # FR-71, FR-73: the language and "Identify speakers" off, set on the page,
    # reach the engine's job: the tape says the language, the transcript has
    # no speaker labels.
    ui.page.get_by_label("Language").fill("de")
    ui.page.get_by_label("Identify speakers").uncheck()
    _upload(ui, "interview.mp3", _speech(("anna", "Good morning Ben."), ("ben", "Morning. Shall we start?")))
    row = _row(ui, "interview.mp3")
    expect(_status(row)).to_have_text("done", timeout=20_000)
    expect(row.locator(".tape-specs")).to_contain_text("DE")
    _button(ui, "View", "interview.mp3").click()
    turns = ui.page.locator("dialog[open] .turn")
    expect(turns.filter(has_text="Good morning Ben.")).to_have_count(1)
    expect(ui.page.locator("dialog[open] .turn .who")).to_have_count(0)


def test_a_file_that_is_not_audio_fails_says_why_and_is_tried_again(ui):
    # FR-78 (as FR-33 and FR-40 on the server): the engine fails a file it
    # cannot decode, the row says why, and Retry queues it again. A finished
    # job is offered Re-run and is transcribed again.
    _upload(ui, "notes.mp3", "this is not audio")
    row = _row(ui, "notes.mp3")
    expect(_status(row)).to_have_text("failed", timeout=20_000)
    expect(row.locator(".info")).to_contain_text("does not contain audio")
    _button(ui, "Retry", "notes.mp3").click()
    expect(_status(row)).not_to_have_text("failed", timeout=5_000)
    _upload(ui, "memo.mp3", _speech(("anna", "Hello there.")))
    done = _row(ui, "memo.mp3")
    expect(_status(done)).to_have_text("done", timeout=20_000)
    _button(ui, "Re-run", "memo.mp3").click()
    expect(_status(done)).not_to_have_text("done", timeout=5_000)
    expect(_status(done)).to_have_text("done", timeout=20_000)


def test_speaker_names_survive_a_reload(ui):
    # FR-75: the names are kept in the browser's own store, not in the page.
    _upload(ui, "call.mp3", _speech(("anna", "Hello there.")))
    expect(_status(_row(ui, "call.mp3"))).to_have_text("done", timeout=20_000)
    _button(ui, "View", "call.mp3").click()
    ui.page.locator("#viewer-speakers input[placeholder='Speaker 1']").fill("Anna")
    ui.page.get_by_role("button", name="Save names").click()
    named = ui.page.locator("dialog[open] .turn").filter(has_text="Anna").filter(has_text="Hello there.")
    expect(named).to_have_count(1)
    ui.page.reload()
    _button(ui, "View", "call.mp3").click()
    expect(named).to_have_count(1)


def test_models_that_cannot_be_loaded_are_reported_and_take_no_jobs(ui):
    # FR-79: the fake engine's failing mode stands in for a model that cannot
    # be loaded. The page says why, and an uploaded job waits instead of failing.
    ui.page.add_init_script("window.__SCRIBE_ENGINE_OPTIONS__ = { model: 'fake-unloadable' }")
    ui.page.reload()
    expect(ui.page.locator("#banners .banner")).to_contain_text(
        "Worker cannot start: the fake speech models cannot be loaded", timeout=20_000
    )
    _upload(ui, "call.mp3", _speech(("anna", "Hello there.")))
    row = _row(ui, "call.mp3")
    expect(_status(row)).to_have_text("queued")
    ui.page.wait_for_timeout(5_000)  # more than two of the engine's ticks
    expect(_status(row)).to_have_text("queued")


def test_the_compute_mode_is_shown(ui):
    # QR-11: the page says which backend the engine computes on, from the
    # engine's own state, not from how fast it is. The fake engine reports the
    # CPU; the real one reports the backend it loaded (WebGPU or CPU), checked
    # with the real models (web/verify).
    expect(ui.page.locator("#workers")).to_contain_text("cpu · fake")


def test_nothing_leaves_the_device_while_a_file_is_transcribed(ui, site):
    # QR-12: the audio, the text and the results stay in the browser. The page
    # may fetch its own files from where it is served, and nothing else: no
    # request to another origin, and no request that sends anything (only
    # GET). The real models' one-time download from the model hub is the one
    # exception (CSP connect-src, tests/tooling/test_web_nginx.py); the fake
    # engine downloads nothing.
    requests = []
    ui.page.context.on("request", lambda request: requests.append((request.method, request.url)))
    _upload(ui, "private.mp3", _speech(("anna", "This stays on my machine.")))
    expect(_status(_row(ui, "private.mp3"))).to_have_text("done", timeout=20_000)
    _button(ui, "View", "private.mp3").click()
    expect(ui.page.locator("#viewer-text")).to_contain_text("This stays on my machine.")
    # A control: the listener sees what the page sends, so an empty list below
    # means nothing was sent, not that nothing was watched.
    ui.page.evaluate("fetch('control-probe', {method: 'POST', body: 'x'}).catch(() => {})")
    ui.page.wait_for_timeout(500)
    probe = ("POST", f"{site}control-probe")
    assert probe in requests, "the request listener saw nothing; the check below would prove nothing"
    sent = [
        (method, url)
        for method, url in requests
        if (method, url) != probe and (method != "GET" or not url.startswith((site, "blob:", "data:")))
    ]
    assert sent == [], f"the page sent requests while it worked: {sent}"


def test_what_happens_is_written_to_the_browser_console(ui):
    # QR-14: the page's lines and the engine worker's, each starting with
    # "scribe:". The engine says what it loads and on which device it is
    # ready; the page says what was submitted and when it is done.
    _upload(ui, "memo.mp3", _speech(("anna", "Hello there.")))
    expect(_status(_row(ui, "memo.mp3"))).to_have_text("done", timeout=20_000)
    wanted = [
        ("info", "scribe: engine loading fake"),
        ("info", "scribe: engine ready on cpu: fake"),
        ("info", "scribe: worker engine ready: cpu · fake"),
        ("info", "scribe: submitted: memo.mp3"),
        ("info", "scribe: done: memo.mp3"),
    ]

    def missing():
        return [(level, start) for level, start in wanted if not _logged(ui, level, start)]

    for _ in range(50):
        if not missing():
            break
        ui.page.wait_for_timeout(100)
    assert missing() == [], f"not in the browser console: {missing()}; it has {ui.console}"


def _logged(ui, level: str, start: str) -> bool:
    return any(kind == level and text.startswith(start) for kind, text in ui.console)
