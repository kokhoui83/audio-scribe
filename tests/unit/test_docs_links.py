"""Every relative link in the documentation leads somewhere.

A link to a file must find the file; a link with a `#heading` must also find that heading, spelled as
GitHub turns headings into anchors. Links to the web (`https:` and the like) are not followed.
Documents are moved and headings renamed in refactors (docs/plans/repository-refactor.md); this is what
notices the links they break.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
# The Markdown files of the repository that are mounted into the test container (compose.test.yaml).
DOCUMENTS = sorted(
    [ROOT / "README.md", ROOT / "AGENTS.md", *(ROOT / "docs").rglob("*.md")],
    key=lambda path: str(path),
)
LINK = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
FENCE = re.compile(r"^(```|~~~).*?^\1", re.S | re.M)
CODE = re.compile(r"`[^`\n]*`")


def anchor(heading: str) -> str:
    """GitHub's anchor for a heading: lower case, punctuation dropped, spaces as hyphens."""
    text = re.sub(r"[`*_]|\[([^\]]*)\]\([^)]*\)", r"\1", heading.strip()).lower()
    return re.sub(r"[^\w\- ]", "", text).replace(" ", "-")


def anchors(path: Path) -> set[str]:
    found: set[str] = set()
    seen: dict[str, int] = {}
    for line in FENCE.sub("", path.read_text(encoding="utf-8")).splitlines():
        if match := re.match(r"#{1,6}\s+(.*)", line):
            base = anchor(match.group(1))
            count = seen.get(base, 0)
            found.add(base if count == 0 else f"{base}-{count}")  # GitHub numbers repeated headings
            seen[base] = count + 1
    return found


def links(path: Path) -> list[str]:
    text = CODE.sub("", FENCE.sub("", path.read_text(encoding="utf-8")))
    return [target for target in LINK.findall(text) if not re.match(r"[a-z][a-z0-9+.-]*:", target)]


def test_the_anchor_follows_githubs_rules():
    assert anchor("The web page") == "the-web-page"
    assert anchor("Run on an AMD or Intel GPU (Vulkan)") == "run-on-an-amd-or-intel-gpu-vulkan"
    assert anchor("`./t.sh` and CI") == "tsh-and-ci"


def test_the_documents_are_there():
    # Guards the check below against passing because nothing was mounted.
    assert ROOT / "docs" / "README.md" in DOCUMENTS and len(DOCUMENTS) > 20


@pytest.mark.parametrize("document", DOCUMENTS, ids=lambda path: str(path.relative_to(ROOT)))
def test_every_relative_link_leads_somewhere(document):
    broken = []
    for target in links(document):
        file_part, _, heading = target.partition("#")
        destination = (document.parent / file_part).resolve() if file_part else document
        if not destination.exists():
            broken.append(f"{target} (no such file)")
        elif heading and destination.suffix == ".md" and heading not in anchors(destination):
            broken.append(f"{target} (no such heading)")
    assert broken == [], f"{document.relative_to(ROOT)} has broken links: {broken}"
