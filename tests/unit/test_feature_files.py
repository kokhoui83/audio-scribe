"""Every feature file says which edition it specifies and what runs it.

The server and the web edition each have feature files, some with the same title ("Managing jobs"). The
first line names the edition, so a reader of one file knows which system it describes and where its
steps are.
"""

from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
EDITIONS = {
    "tests/features": "# Server edition",
    "web/tests/features": "# Web edition",
}
FEATURES = sorted(
    (path, header) for folder, header in EDITIONS.items() for path in (ROOT / folder).rglob("*.feature")
)


def test_both_editions_have_feature_files():
    for folder in EDITIONS:
        assert any(path.is_relative_to(ROOT / folder) for path, _ in FEATURES), (
            f"no feature files in {folder}"
        )


@pytest.mark.parametrize("path, header", FEATURES, ids=lambda value: str(value).replace(str(ROOT) + "/", ""))
def test_the_first_line_names_the_edition(path, header):
    first = path.read_text(encoding="utf-8").splitlines()[0]
    assert first.startswith(header), f"{path.relative_to(ROOT)} should start with '{header}…', not {first!r}"
