import os

import pytest


def pytest_configure(config):
    # Feature scenarios are tagged with the requirement they verify
    # (docs/requirements.md), e.g. `pytest -m FR-34`.
    for number in range(1, 100):
        config.addinivalue_line("markers", f"FR-{number:02d}: verifies requirement FR-{number:02d}")
    for number in range(1, 100):
        config.addinivalue_line("markers", f"QR-{number:02d}: verifies requirement QR-{number:02d}")


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    """With REQUIRE_ALL_TESTS=1 (set in compose.test.yaml) a skipped test fails.

    Outside Docker, the PostgreSQL, ffmpeg and page-script tests skip when their dependency is missing.
    In the test image everything is there, so a skip there means that something broke, for example a
    moved package.json, and the run must not stay green.
    """
    report = yield
    if report.skipped and os.environ.get("REQUIRE_ALL_TESTS") == "1" and not hasattr(report, "wasxfail"):
        reason = report.longrepr[2] if isinstance(report.longrepr, tuple) else str(report.longrepr)
        report.outcome = "failed"
        report.longrepr = f"skipped, but REQUIRE_ALL_TESTS=1 forbids skips in the test image: {reason}"
    return report
