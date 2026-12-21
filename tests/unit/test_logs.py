"""The API, the watcher and every worker log to standard output and to their own rotated file (QR-07).

The console lines are what `docker compose logs` shows; the files in the data folder's logs/ outlive the
containers and can be sent to someone. The logging set-up is run in a child process, because pytest
installs its own logging handlers and would hide what the set-up does to the root logger.
"""

import re
import subprocess
import sys
from pathlib import Path

import pytest

from scribe.entrypoints import api, logs, watcher, worker
from scribe.settings import Settings
from tests.verifies import requirement_marks

pytestmark = requirement_marks("QR-07")

ROOT = Path(__file__).parents[2]
LINE = r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d+ INFO +scribe\.worker: job f1\.mp3 is done"


def run(program: str, cwd: Path) -> subprocess.CompletedProcess[str]:
    preamble = "import logging\nfrom pathlib import Path\nfrom scribe.entrypoints import logs\n"
    result = subprocess.run(
        [sys.executable, "-c", preamble + program],
        cwd=cwd,
        env={"PYTHONPATH": str(ROOT)},
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    return result


def test_a_line_goes_to_standard_output_with_its_time_level_and_source(tmp_path):
    result = run(
        "logs.configure()\n"
        "logging.getLogger('scribe.worker').info('job %s is done', 'f1.mp3')\n"
        "logging.getLogger('scribe.worker').debug('not shown')\n",
        tmp_path,
    )
    assert re.fullmatch(LINE + "\n", result.stdout)
    assert result.stderr == ""
    assert list(tmp_path.iterdir()) == [], "nothing is written to a file before a file is named"


def test_a_line_is_also_written_to_the_components_file_whose_folder_is_made(tmp_path):
    result = run(
        "logs.configure()\n"
        "logs.write_to(Path('data/logs/worker-w1.log'))\n"
        "logging.getLogger('scribe.worker').info('job %s is done', 'f1.mp3')\n",
        tmp_path,
    )
    assert re.fullmatch(LINE + "\n", result.stdout)
    assert re.fullmatch(LINE + "\n", (tmp_path / "data" / "logs" / "worker-w1.log").read_text())


def test_the_file_is_rotated_at_10_mb_and_5_old_files_are_kept(tmp_path):
    result = run(
        "logs.configure()\n"
        "logs.write_to(Path('api.log'))\n"
        "[handler] = [h for h in logging.getLogger().handlers if hasattr(h, 'maxBytes')]\n"
        "print(type(handler).__name__, handler.maxBytes, handler.backupCount, handler.encoding)\n",
        tmp_path,
    )
    assert result.stdout.splitlines()[-1] == f"RotatingFileHandler {10 * 1024 * 1024} 5 utf-8"


def test_a_log_file_that_cannot_be_written_leaves_the_console_working(tmp_path):
    (tmp_path / "data").write_text("a file where the folder should be")
    result = run(
        "logs.configure()\n"
        "logs.write_to(Path('data/logs/watcher.log'))\n"
        "logging.getLogger('scribe.worker').info('job %s is done', 'f1.mp3')\n",
        tmp_path,
    )
    warning, line = result.stdout.splitlines()
    assert "WARNING" in warning and "data/logs/watcher.log" in warning
    assert "console only" in warning and "writable" in warning
    assert re.fullmatch(LINE, line)


def test_uvicorns_own_lines_reach_the_console_and_the_file_once(tmp_path):
    # uvicorn configures its loggers before it calls the API's factory, with handlers of its own that
    # write to standard error and do not pass lines on. The set-up takes them over.
    result = run(
        "import logging.config, uvicorn.config\n"
        "logging.config.dictConfig(uvicorn.config.LOGGING_CONFIG)\n"
        "logs.configure()\n"
        "logs.write_to(Path('api.log'))\n"
        "logging.getLogger('uvicorn.error').info('Application startup complete.')\n"
        "logging.getLogger('uvicorn.access').info('GET /api/health 200')\n",
        tmp_path,
    )
    in_file = (tmp_path / "api.log").read_text()
    for text in ("uvicorn.error: Application startup complete.", "uvicorn.access: GET /api/health 200"):
        assert result.stdout.count(text) == 1 and in_file.count(text) == 1
    assert result.stderr == ""


class Started(Exception):
    """Stops an entrypoint once it has named its log file."""


@pytest.fixture
def log_file(monkeypatch, tmp_path):
    """Run an entrypoint until it names its log file; return the file it named."""
    named: list[Path] = []

    def write_to(path: Path) -> None:
        named.append(path)
        raise Started

    monkeypatch.setattr(logs, "configure", lambda: None)
    monkeypatch.setattr(logs, "write_to", write_to)
    monkeypatch.setattr("scribe.bootstrap.settings", lambda: Settings.from_env({"DATA_DIR": str(tmp_path)}))
    monkeypatch.setattr("scribe.bootstrap.worker_id", lambda: "a1b2c3")

    def start(entrypoint) -> Path:
        with pytest.raises(Started):
            entrypoint()
        [path] = named
        return path

    return start


def test_the_watcher_writes_watcher_log(log_file, tmp_path):
    assert log_file(watcher.main) == tmp_path / "logs" / "watcher.log"


def test_each_worker_writes_a_file_named_after_its_id(log_file, tmp_path):
    # One file per process: two processes rotating one file would misplace lines.
    assert log_file(worker.main) == tmp_path / "logs" / "worker-a1b2c3.log"


def test_the_api_writes_api_log(log_file, tmp_path):
    assert log_file(api.build) == tmp_path / "logs" / "api.log"
