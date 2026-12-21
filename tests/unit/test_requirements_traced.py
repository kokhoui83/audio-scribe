"""Every requirement is verified by something that runs (QR-06).

Each ID in docs/requirements.md must be named by a scenario of a feature file or by a test, in either
edition. A few requirements can only be checked by review or by hand; they are listed below with the
reason, so that the exception is a decision and not an oversight. The check also refuses IDs that tests
name but the requirements do not define, so a renamed or withdrawn requirement leaves no stale tags.

Naming an ID is not proof that the test checks it; this only makes a requirement without any test visible.
"""

import re
from pathlib import Path

from tests.verifies import requirement_marks

pytestmark = requirement_marks("QR-06")

ROOT = Path(__file__).parents[2]
REQUIREMENTS = ROOT / "docs" / "requirements.md"
DEFINITION = re.compile(r"^\|\s*((?:FR|QR)-\d+)\s*\|", re.M)
REFERENCE = re.compile(r"\b(?:FR|QR)-\d+\b")
# Where scenarios and tests live: the server's and the web edition's.
SOURCES = {
    "tests": ("*.feature", "*.py", "*.mjs"),
    "web/tests": ("*.feature", "*.py", "*.ts"),
}

CHECKED_OUTSIDE_THE_TESTS = {
    "FR-13": "a rule about which models are used; checked by review of requirements/*.txt",
    "QR-01": "starting with `docker compose up` is what CI and getting-started.md do; no test starts Compose",
    "QR-03": "the server working offline is checked by hand; FR-80 covers the web edition",
}


def defined() -> set[str]:
    return set(DEFINITION.findall(REQUIREMENTS.read_text(encoding="utf-8")))


def referenced() -> dict[str, set[str]]:
    found: dict[str, set[str]] = {}
    for folder, patterns in SOURCES.items():
        base = ROOT / folder
        assert base.is_dir(), (
            f"{folder}/ is missing; is it mounted into the test container (compose.test.yaml)?"
        )
        for pattern in patterns:
            for path in base.rglob(pattern):
                if "node_modules" in path.parts or path.resolve() == Path(__file__).resolve():
                    continue
                for requirement_id in REFERENCE.findall(path.read_text(encoding="utf-8")):
                    found.setdefault(requirement_id, set()).add(str(path.relative_to(ROOT)))
    return found


def test_the_requirements_can_be_read():
    assert len(defined()) > 50, (
        "docs/requirements.md has fewer requirements than expected; did its table change?"
    )


def test_every_requirement_is_named_by_a_scenario_or_a_test():
    untested = sorted(defined() - referenced().keys() - CHECKED_OUTSIDE_THE_TESTS.keys())
    assert untested == [], (
        f"No scenario or test names {', '.join(untested)}. Tag the scenario (@FR-nn), mark the test "
        "(tests/verifies.py) or name the ID in its comment; if only a person can check it, add it to "
        "CHECKED_OUTSIDE_THE_TESTS with the reason."
    )


def test_tests_name_only_requirements_that_exist():
    unknown = {
        requirement_id: files
        for requirement_id, files in referenced().items()
        if requirement_id not in defined()
    }
    assert unknown == {}, f"These IDs are not in docs/requirements.md: {unknown}"


def test_the_exceptions_are_still_requirements_and_still_untested():
    for requirement_id in CHECKED_OUTSIDE_THE_TESTS:
        assert requirement_id in defined(), f"{requirement_id} is no longer a requirement; drop its exception"
        assert requirement_id not in referenced(), f"{requirement_id} now has a test; drop its exception"
