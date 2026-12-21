"""Tag pytest tests with the requirements they verify, as the feature files tag scenarios.

The marks let `./t.sh -m FR-31` select these tests together with the scenarios, and they name the ID for
the traceability check (tests/unit/test_requirements_traced.py). The markers are registered in
tests/conftest.py.

    @verifies("FR-31")                     # one test or class
    pytestmark = requirement_marks("QR-05")  # a whole module
"""

from collections.abc import Callable
from typing import TypeVar

import pytest

T = TypeVar("T")


def requirement_marks(*requirement_ids: str) -> list[pytest.MarkDecorator]:
    # The IDs contain a hyphen, so they cannot be written as `pytest.mark.FR-31`.
    return [getattr(pytest.mark, requirement_id) for requirement_id in requirement_ids]


def verifies(*requirement_ids: str) -> Callable[[T], T]:
    def apply(test: T) -> T:
        for mark in requirement_marks(*requirement_ids):
            test = mark(test)
        return test

    return apply
