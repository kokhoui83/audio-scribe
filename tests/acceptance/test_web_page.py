"""Step definitions for tests/features/web_page.feature.

No browser runs here: the steps read what the page is served with. Markup is
parsed; the style sheet is parsed for colours; behaviour in the script can
only be checked for the presence of the mechanism that provides it, and was
tried in a real browser by hand (see docs/plans/web-page-usability.md).
"""

from __future__ import annotations

import re
from html.parser import HTMLParser

import pytest
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then

from scribe.entrypoints.api import create_app
from tests import webpage

scenarios("web_page.feature")

MINIMUM_CONTRAST = 4.5

# Text colour -> the backgrounds it is drawn on in the page.
TEXT_ON = {
    "text": ("bg", "panel"),
    "muted": ("bg", "panel"),
    "ok": ("panel",),
    "bad": ("panel",),
    "accent": ("panel",),
    "on-accent": ("accent",),  # text of a primary button
    "on-bad": ("bad",),  # text of the Stop button
    **{f"speaker-{n}": ("panel",) for n in range(1, 9)},  # names in the transcript
}


class Page(HTMLParser):
    """The elements of the page, with their attributes and the text inside them."""

    def __init__(self, html: str) -> None:
        super().__init__()
        self.elements: list[dict] = []
        self._open: list[dict] = []
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        element = {"tag": tag, "attrs": dict(attrs), "text": ""}
        self.elements.append(element)
        if tag not in {"meta", "input", "br", "link"}:
            self._open.append(element)

    def handle_endtag(self, tag):
        while self._open:
            if self._open.pop()["tag"] == tag:
                return

    def handle_data(self, data):
        for element in self._open:
            element["text"] += data

    def by_id(self, element_id: str) -> dict:
        return next(e for e in self.elements if e["attrs"].get("id") == element_id)

    def all(self, tag: str) -> list[dict]:
        return [e for e in self.elements if e["tag"] == tag]


@pytest.fixture
def served(world) -> webpage.WebPage:
    return webpage.load(TestClient(create_app(world.service)))


@given("the web page is served")
def _(served):
    assert "Audio Scribe" in served.html


# ------------------------------------------------------------- announcing


@then("the banners are announced as alerts")
def _(served):
    assert Page(served.html).by_id("banners")["attrs"].get("role") == "alert"


@then("the state of the recording is announced politely")
def _(served):
    assert Page(served.html).by_id("record-note")["attrs"].get("role") == "status"


@then("every button in the job list is named after its file")
def _(served):
    assert re.search(r"aria-label[^\n]*job\.filename", served.source), (
        "job buttons need an aria-label with the file name"
    )


@then("no column header of the job list is empty")
def _(served):
    headers = Page(served.html).all("th")
    assert headers
    assert [h for h in headers if not h["text"].strip()] == []


# ----------------------------------------------------------------- colours


def _declarations(block: str) -> dict[str, str]:
    def full(colour: str) -> str:
        return "#" + "".join(c * 2 for c in colour[1:]) if len(colour) == 4 else colour

    return {name: full(colour) for name, colour in re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{3,6})\b", block)}


def _themes(css: str) -> dict[str, dict[str, str]]:
    light = _declarations(re.search(r":root\s*{([^}]*)}", css).group(1))
    dark_block = re.search(r"@media \(prefers-color-scheme: dark\)\s*{\s*:root\s*{([^}]*)}", css).group(1)
    return {"light": light, "dark": {**light, **_declarations(dark_block)}}


def _luminance(colour: str) -> float:
    def channel(hex_pair: str) -> float:
        value = int(hex_pair, 16) / 255
        return value / 12.92 if value <= 0.03928 else ((value + 0.055) / 1.055) ** 2.4

    r, g, b = (channel(colour[i : i + 2]) for i in (1, 3, 5))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(first: str, second: str) -> float:
    light, dark = sorted((_luminance(first), _luminance(second)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


@then(
    parsers.parse(
        "the colours of the {theme} theme have a contrast of at least 4.5 where they are used together"
    )
)
def _(served, theme):
    colours = _themes(served.source)[theme]
    too_low = {}
    for text, backgrounds in TEXT_ON.items():
        assert text in colours, f"--{text} is not defined"
        for background in backgrounds:
            ratio = contrast(colours[text], colours[background])
            if ratio < MINIMUM_CONTRAST:
                too_low[f"{text} on {background}"] = round(ratio, 2)
    assert too_low == {}


# --------------------------------------------------------------- refreshing


@then("the job list keeps one row per job and replaces only the rows that changed")
def _(served):
    assert "dataset.jobId" in served.source


@then("the job list gives focus back to the button that had it")
def _(served):
    assert "dataset.action" in served.source
    assert ".focus()" in served.source


@then("the page stops refreshing while it is hidden")
def _(served):
    assert "document.hidden" in served.source and "visibilitychange" in served.source


# ---------------------------------------------------------------- problems


@then("problems are reported in a region that is announced as an alert")
def _(served):
    assert Page(served.html).by_id("problems")["attrs"].get("role") == "alert"


@then("the page opens no pop-up to report a problem")
def _(served):
    assert re.search(r"\balert\(", served.source) is None


@then("the page tells the user when it cannot reach the server")
def _(served):
    assert "The page cannot reach the server" in served.source
