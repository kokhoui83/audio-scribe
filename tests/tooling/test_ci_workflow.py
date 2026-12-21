"""The web edition's tests must run in CI (review finding 5).

The suites under `web/` once ran only on a developer's machine, so a failure
there could be merged unseen. This keeps the job that runs them from being
dropped or hollowed out.
"""

import re
from pathlib import Path

CI = Path(__file__).parents[2] / ".github" / "workflows" / "ci.yml"


def job_text(name: str) -> str:
    """The text of one job of the workflow, up to the next job."""
    text = CI.read_text(encoding="utf-8")
    match = re.search(rf"^  {re.escape(name)}:\n(.*?)(?=^  [\w-]+:\n|\Z)", text, re.S | re.M)
    assert match is not None, f"the workflow has no {name} job"
    return match.group(1)


def test_the_web_edition_suites_run_in_ci():
    job = job_text("web-tests")
    for command in ("npm ci", "npm run typecheck", "npm test", "./web/e2e.sh"):
        assert command in job, f"the web-tests job does not run {command}"
