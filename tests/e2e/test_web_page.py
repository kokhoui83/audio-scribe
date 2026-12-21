"""Step definitions for tests/features/e2e/web_page.feature.

What a person does is done with Playwright's locators, by role and accessible name where the page has
them (so the names the page gives its buttons are tested too). What the speech models do is faked."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from playwright.sync_api import expect
from pytest_bdd import given, parsers, scenarios, then, when

from tests.fakes import NOT_AUDIO, recording

scenarios("e2e/web_page.feature")

DEFAULT_SPEECH = recording(("anna", "Hello there."))


def _speech(datatable) -> str:
    header, *rows = datatable
    return recording(*(tuple(row) for row in rows if header == ["voice", "says"]))


def _row(ui, name: str):
    return ui.page.locator("tr[data-job-id]", has_text=name)


def _button(ui, label: str, name: str):
    return ui.page.get_by_role("button", name=f"{label} {name}", exact=True)


def _upload(ui, name: str, content: str) -> None:
    ui.page.locator("#file").set_input_files(
        files=[{"name": name, "mimeType": "audio/mpeg", "buffer": content.encode()}]
    )


def _status(row):
    return row.locator("span[class^='status-']").first


# ------------------------------------------------------------------ set-up


@given("a worker is running")
def _(world):
    world.worker.tick()  # takes no job; it makes itself known


@given("the user opens the web page")
def _(ui, server):
    ui.page.goto(server)
    expect(ui.page.locator("#workers .chip")).to_be_visible()


@given(parsers.parse('a second worker cannot load its models because "{reason}"'))
def _(world, notes, reason):
    # The first worker has loaded its models already (Background); a new one fails to.
    world.engines_error = reason
    notes["unloadable"] = world.make_worker("worker-2", world.recognizer)
    notes["unloadable"].tick()


@given(parsers.parse('the microphone talks on after saying "{text}"'))
def _(world, text):
    # A pass keeps only words that end well before the newest audio (FR-52): twenty more words put the
    # sentence about ten seconds back.
    world.decoder.says = recording(("anna", text), ("anna", " ".join(["on"] * 20)))


@given(parsers.parse('"{name}" has been uploaded'))
def _(ui, world, name):
    world.clock.advance(
        1
    )  # the fake clock stands still; jobs added at the same moment are queued in no set order
    _upload(ui, name, DEFAULT_SPEECH)
    expect(_row(ui, name)).to_be_visible()


@given(parsers.parse('"{name}" has been uploaded and transcribed'))
def _(ui, world, name):
    _upload(ui, name, DEFAULT_SPEECH)
    expect(_row(ui, name)).to_be_visible()
    world.work()
    expect(_status(_row(ui, name))).to_have_text("done")


# ---------------------------------------------------------------- the user


@when(parsers.parse('the user uploads "{name}" containing:'))
def _(ui, name, datatable):
    _upload(ui, name, _speech(datatable))


@when(parsers.parse('the user uploads an empty file "{name}"'))
def _(ui, name):
    _upload(ui, name, "")


@when(parsers.parse('the user uploads "{name}" that is not audio'))
def _(ui, name):
    _upload(ui, name, NOT_AUDIO)
    expect(_row(ui, name)).to_be_visible()


@when(parsers.parse('the user sets the language to "{language}"'))
def _(ui, language):
    ui.page.get_by_label("Language").fill(language)


@when("the user turns speaker identification off")
def _(ui):
    ui.page.get_by_label("Identify speakers").uncheck()


@when(parsers.parse('the user downloads the "{key}" transcript'))
def _(ui, notes, key):
    with ui.page.expect_download() as download:
        ui.page.locator("#downloads a", has_text=key).click()
    notes["download"] = download.value


@when(parsers.parse('the user views "{name}"'))
def _(ui, name):
    _button(ui, "View", name).click()
    expect(ui.page.locator("dialog[open] .turn").first).to_be_visible()


@when("the user views the recording")
def _(ui):
    row = ui.page.locator("tr[data-job-id]", has_text="Recording ")
    row.get_by_role("button", name="View").click()
    expect(ui.page.locator("dialog[open] .turn").first).to_be_visible()


@when(parsers.parse('the user names "{label}" as "{name}" and saves'))
def _(ui, label, name):
    ui.page.locator(f"#viewer-speakers input[placeholder='{label}']").fill(name)
    ui.page.get_by_role("button", name="Save names").click()


@when(parsers.parse('the user presses "{label}" for "{name}"'))
def _(ui, label, name):
    _button(ui, label, name).click()


@given(parsers.parse('the keyboard focus is on "{label}" for "{name}"'))
def _(ui, label, name):
    _button(ui, label, name).focus()
    expect(_button(ui, label, name)).to_be_focused()


@given(parsers.parse('"{name}" has been archived'))
def _(ui, name):
    _button(ui, "Archive", name).click()
    expect(_row(ui, name)).to_have_count(0)
    ui.page.get_by_role("tab", name=re.compile("^Archive")).click()
    expect(_row(ui, name)).to_be_visible()


@then(parsers.parse('"{label}" is not offered for "{name}"'))
def _(ui, label, name):
    expect(ui.page.get_by_role("button", name=f"{label} {name}", exact=True)).to_have_count(0)


@when(parsers.parse('the user asks to delete "{name}" permanently'))
def _(ui, name):
    ui.page.get_by_role("button", name=f"Delete {name} permanently", exact=True).click()


@then(parsers.parse('the question says "{text}"'))
def _(ui, text):
    expect(ui.page.locator("dialog#erase[open]")).to_contain_text(text)


@when(parsers.parse('the user answers "{answer}"'))
def _(ui, answer):
    ui.page.locator("dialog#erase[open]").get_by_role("button", name=answer, exact=True).click()
    expect(ui.page.locator("dialog#erase[open]")).to_have_count(0)


@then(parsers.parse('the audio and the transcripts of "{name}" are still there'))
def _(world, name):
    assert world.folder("archive") == [name] and world.folder("output") == [name.replace(".mp3", ".md")]


@then(parsers.parse('the audio and the transcripts of "{name}" are gone'))
def _(world, name):
    assert world.folder("archive") == [] and world.folder("output") == []


@when("the user dismisses the problem")
def _(ui):
    ui.page.locator("#problems").get_by_role("button", name="Dismiss").click()


@when(parsers.parse("the user records with the microphone for {seconds:d} seconds"))
def _(ui, seconds):
    record = ui.page.locator("#record")
    record.click()
    expect(record).to_have_text("Stop")
    ui.page.wait_for_timeout(seconds * 1000)
    record.click()
    expect(ui.page.locator("#record-note")).to_contain_text("is recorded")


# ------------------------------------------------------------ the system


def _recording_job(world):
    jobs = [job for job in world.jobs.list() if job.is_recording]
    assert jobs, "no recording on the server"
    return jobs[0]


@when("the server has received a piece of the recording")
def _(ui, world):
    for _ in range(150):
        if _recording_job(world).size_bytes > 0:
            return
        ui.page.wait_for_timeout(100)
    raise AssertionError("no piece of the recording reached the server")


@when("the user cancels the recording in the list")
def _(ui):
    row = ui.page.locator("tr[data-job-id]", has_text="Recording ")
    row.get_by_role("button", name=re.compile(r"^Cancel ")).click()


def _tab_to(ui, target) -> None:
    """Moves the keyboard focus with Tab only, as someone without a mouse does, until it reaches `target`."""
    for _ in range(120):
        if target.evaluate("element => element === document.activeElement"):
            return
        ui.page.keyboard.press("Tab")
    raise AssertionError(f"Tab never reached {target}")


@when(parsers.parse('the user chooses "{name}" with the keyboard'))
def _(ui, name):
    _tab_to(ui, ui.page.locator("#drop"))
    with ui.page.expect_file_chooser() as chooser:
        ui.page.keyboard.press("Enter")
    chooser.value.set_files(
        files=[{"name": name, "mimeType": "audio/mpeg", "buffer": DEFAULT_SPEECH.encode()}]
    )


@when(parsers.parse('the user tabs to "{label}" and presses Enter'))
def _(ui, notes, label):
    target = (
        ui.page.get_by_role("button", name=label, exact=True)
        .or_(ui.page.get_by_role("link", name=label, exact=True))
        .first
    )
    _tab_to(ui, target)
    ui.page.once("download", lambda download: notes.__setitem__("download", download))
    ui.page.keyboard.press("Enter")


@when("the user presses Escape")
def _(ui):
    ui.page.keyboard.press("Escape")


@when("the worker processes the queue")
def _(world):
    world.work()


@when("the worker that cannot load its models tries to take a job")
def _(notes):
    assert notes["unloadable"].tick() is False, "a worker without models took a job"


@when("the server cannot be reached")
def _(ui):
    ui.page.route("**/api/**", lambda route: route.abort())


@when("the server can be reached again")
def _(ui):
    ui.page.unroute("**/api/**")


# ------------------------------------------------------------ what is seen


@then(parsers.parse('the browser console has the {level} "{text}"'))
def _(ui, level, text):
    # QR-14: the page's lines start with "scribe:"; Playwright calls console.warn's type "warning".
    wanted = (level, f"scribe: {text}")

    def logged():
        return any(line[0] == wanted[0] and line[1].startswith(wanted[1]) for line in ui.console)

    for _ in range(50):
        if logged():
            return
        ui.page.wait_for_timeout(100)
    raise AssertionError(f"the browser console has no {level} starting {wanted[1]!r}: {ui.console}")


@then(parsers.parse('"{name}" is listed as "{status}"'))
def _(ui, name, status):
    expect(_status(_row(ui, name))).to_have_text(status)


@then(parsers.parse('a recording is listed as "{status}"'))
def _(ui, status):
    expect(_status(ui.page.locator("tr[data-job-id]", has_text="Recording "))).to_have_text(status)


@then(parsers.parse('"{name}" is no longer listed'))
def _(ui, name):
    expect(_row(ui, name)).to_have_count(0)


@then(parsers.parse('the transcript shows "{speaker}" saying "{words}"'))
def _(ui, speaker, words):
    turns = ui.page.locator("dialog[open] .turn").filter(has_text=speaker).filter(has_text=words)
    expect(turns).to_have_count(1)


@then(parsers.parse('the transcript says "{words}"'))
def _(ui, words):
    expect(ui.page.locator("dialog[open] .turn").filter(has_text=words)).to_have_count(1)


@then("the transcript names no speaker")
def _(ui):
    expect(ui.page.locator("dialog[open] .turn").first).to_be_visible()
    expect(ui.page.locator("dialog[open] .turn .who")).to_have_count(0)


def _saved(ui, notes):
    """The download the last step started; one started by a key press may arrive a moment later."""
    for _ in range(50):
        if "download" in notes:
            return notes["download"]
        ui.page.wait_for_timeout(100)
    raise AssertionError("no file was saved")


@then(parsers.parse('the saved file is named "{name}"'))
def _(ui, notes, name):
    assert _saved(ui, notes).suggested_filename == name


@then(parsers.parse('the saved file says "{text}"'))
def _(ui, notes, text):
    assert text in Path(_saved(ui, notes).path()).read_text(encoding="utf-8")


@then(parsers.parse('the text so far says "{text}"'))
def _(ui, text):
    expect(ui.page.locator("#so-far")).to_contain_text(text)


@then("the recording stops by itself")
def _(ui):
    # The next piece the page sends is refused; a piece is sent every 5 seconds.
    expect(ui.page.locator("#record")).to_have_text("Record", timeout=15_000)


@then("the recording on the server no longer grows")
def _(ui, world):
    size = _recording_job(world).size_bytes
    ui.page.wait_for_timeout(6_000)  # longer than the page takes to send a piece
    assert _recording_job(world).size_bytes == size


@then("the transcript is closed")
def _(ui):
    expect(ui.page.locator("dialog#viewer[open]")).to_have_count(0)


@then(parsers.parse('the keyboard focus is on "{label}" for "{name}"'))
def _(ui, label, name):
    expect(_button(ui, label, name)).to_be_focused()


@then(parsers.parse('the page shows a problem mentioning "{text}"'))
def _(ui, text):
    expect(ui.page.locator("#problems .problem").filter(has_text=text)).to_have_count(1)


@then("the page shows no problem")
def _(ui):
    expect(ui.page.locator("#problems .problem")).to_have_count(0)


@then("no pop-up was opened")
def _(ui):
    assert ui.opened == []


@then("the page says that it cannot reach the server")
def _(ui):
    expect(ui.page.locator("#banners .banner")).to_contain_text("cannot reach the server")


@then(parsers.parse('the page warns "{text}"'))
def _(ui, text):
    expect(ui.page.locator("#banners .banner").filter(has_text=text)).to_have_count(1)


@then("the page says that nothing is wrong")
def _(ui):
    expect(ui.page.locator("#banners .banner")).to_have_count(0)


@when("the user starts recording with the microphone")
def _(ui):
    ui.page.locator("#record").click()
    expect(ui.page.locator("#record")).to_have_text("Stop")


@when("the user stops recording")
def _(ui):
    ui.page.locator("#record").click()
    expect(ui.page.locator("#record-note")).to_contain_text("is recorded")


def _badge(ui, name: str):
    return ui.page.locator(".strip", has=ui.page.get_by_text(name, exact=True)).locator(".sig")


@then(parsers.parse('the "{name}" input says "{signal}"'))
def _(ui, name, signal):
    expect(_badge(ui, name)).to_have_text(signal)


@then(parsers.parse('the "{name}" input hears sound'))
def _(ui, name):
    # Chromium's fake microphone beeps at full scale, which the page rightly calls too loud; a real
    # microphone is heard as "receiving". Either way sound arrives.
    expect(_badge(ui, name)).to_have_text(re.compile("RECEIVING|TOO LOUD"))


@then(parsers.parse('the "{label}" tab is selected and holds {count:d} job'))
def _(ui, label, count):
    tab = ui.page.get_by_role("tab", name=re.compile(rf"^{label}"))
    expect(tab).to_have_attribute("aria-selected", "true")
    expect(tab.locator(".count")).to_have_text(str(count))


@when(parsers.parse('the user opens the "{label}" tab'))
def _(ui, label):
    ui.page.get_by_role("tab", name=re.compile(rf"^{label}")).click()


@when(parsers.parse('the user filters the jobs by "{label}"'))
def _(ui, label):
    ui.page.locator("#chips").get_by_role("button", name=re.compile(rf"^{label}")).click()


@then("the page says that nothing is there from today")
def _(ui):
    expect(ui.page.locator("#empty")).to_contain_text("today")


@then(parsers.parse('"{name}" says "{text}"'))
def _(ui, name, text):
    expect(_row(ui, name).locator(".info")).to_contain_text(text)


@then(parsers.parse('the tape of "{name}" shows "{text}"'))
def _(ui, name, text):
    expect(_row(ui, name).locator(".tape-specs")).to_contain_text(text)


@then(parsers.parse('the tape label of the transcript says "{text}"'))
def _(ui, text):
    expect(ui.page.locator("dialog[open] #viewer-specs")).to_contain_text(text)


SHARE_WITHOUT_AUDIO = """
navigator.mediaDevices.getDisplayMedia = async () => {
  const canvas = document.createElement("canvas");
  return canvas.captureStream();
};
"""


SHARE_WITH_AUDIO = """
navigator.mediaDevices.getDisplayMedia = async () => {
  const context = new AudioContext();
  const tone = context.createOscillator();
  const level = context.createGain();
  level.gain.value = 0.3;
  const out = context.createMediaStreamDestination();
  tone.connect(level).connect(out);
  tone.start();
  const stream = document.createElement("canvas").captureStream();
  out.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  return stream;
};
"""


@given("the browser shares tabs with their audio")
def _(ui, server):
    ui.page.add_init_script(SHARE_WITH_AUDIO)
    ui.page.goto(server)
    expect(ui.page.locator("#workers .chip")).to_be_visible()


@given("the browser shares tabs without their audio")
def _(ui, server):
    ui.page.add_init_script(SHARE_WITHOUT_AUDIO)
    ui.page.goto(server)
    expect(ui.page.locator("#workers .chip")).to_be_visible()


@when("the user tries to test the input")
def _(ui):
    ui.page.locator("#test").click()


@then(parsers.parse('the note next to the keys says "{text}"'))
def _(ui, text):
    expect(ui.page.locator("#record-note")).to_contain_text(text)


@then("the note next to the keys offers nothing to save")
def _(ui):
    note = ui.page.locator("#record-note")
    expect(note.get_by_role("link")).to_have_count(0)
    expect(note.locator(".error")).to_have_count(0)


@when("the user starts testing the input")
def _(ui):
    ui.page.locator("#test").click()
    expect(ui.page.locator("#test")).to_have_attribute("aria-pressed", "true")


@when("the user stops testing the input")
def _(ui):
    ui.page.locator("#test").click()
    expect(ui.page.locator("#test")).to_have_attribute("aria-pressed", "false")


@then("the input is no longer being tested")
def _(ui):
    expect(ui.page.locator("#test")).to_have_attribute("aria-pressed", "false")


@then("no job is listed")
def _(ui):
    expect(ui.page.locator("#jobs tr")).to_have_count(0)


def _with_microphone(ui):
    return ui.page.locator("#source-with-mic")


@then("the option to also record the microphone is shown, ticked and locked")
def _(ui):
    expect(_with_microphone(ui)).to_be_visible()
    expect(_with_microphone(ui)).to_be_checked()
    expect(_with_microphone(ui)).to_be_disabled()


@then("the option to also record the microphone can be changed")
def _(ui):
    expect(_with_microphone(ui)).to_be_enabled()


@then("the option to also record the microphone is shown unticked")
def _(ui):
    expect(_with_microphone(ui)).to_be_visible()
    expect(_with_microphone(ui)).not_to_be_checked()


@when("the user chooses to record a meeting")
def _(ui):
    ui.page.get_by_label("Meeting: shared audio").check(force=True)


@when("the user chooses to record the microphone")
def _(ui):
    ui.page.get_by_label("Microphone", exact=True).first.check(force=True)


@when("the user unticks the option to also record the microphone")
def _(ui):
    _with_microphone(ui).uncheck(force=True)


@pytest.fixture
def notes() -> dict:
    return {}


def _height(ui) -> float:
    return ui.page.locator(".transport.source").bounding_box()["height"]


@given("the height of the source controls is noted")
def _(ui, notes):
    notes["height"] = _height(ui)


@then("the source controls have kept their height")
def _(ui, notes):
    assert _height(ui) == notes["height"]
