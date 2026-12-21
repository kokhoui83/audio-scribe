"""The watcher and the worker log to the console, where `docker compose logs` collects them (QR-07).

QR-07 says "standard output"; the lines go to standard error, Python's default for logging. Docker collects
both, so the operator sees them either way. Which stream it should be is an open question in
docs/plans/repository-refactor.md; this test pins what matters to the operator: a line with its time, level
and source reaches the console, and no log file is written.

Run in a child process, because pytest installs its own logging handlers and would hide the configuration.
"""

import re
import subprocess
import sys
from pathlib import Path

from tests.verifies import requirement_marks

pytestmark = requirement_marks("QR-07")

ROOT = Path(__file__).parents[2]
PROGRAM = (
    "import logging\n"
    "from scribe.entrypoints import logs\n"
    "logs.configure()\n"
    "logging.getLogger('scribe.worker').info('job %s is done', 'f1.mp3')\n"
    "logging.getLogger('scribe.worker').debug('not shown')\n"
)


def test_a_log_line_reaches_the_console_with_its_time_level_and_source(tmp_path):
    result = subprocess.run(
        [sys.executable, "-c", PROGRAM],
        cwd=tmp_path,
        env={"PYTHONPATH": str(ROOT)},
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    console = result.stdout + result.stderr
    assert re.search(
        r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d+ INFO +scribe\.worker: job f1\.mp3 is done$", console, re.M
    )
    assert "not shown" not in console
    assert list(tmp_path.iterdir()) == [], "logging wrote a file"
