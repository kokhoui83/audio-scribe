"""Logging for the server's processes: standard output, and a rotated file per process (QR-07).

Each process first calls `configure()`, so that even a configuration error is logged, and then
`write_to()` with its own file once the settings say where the data folder is. One file per process,
because a rotating file shared by two processes misplaces lines when one of them rotates it.
"""

import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"
MAX_BYTES = 10 * 1024 * 1024
OLD_FILES_KEPT = 5
# uvicorn configures these before it calls the API's factory, with handlers that write to standard error
# and keep the lines from the root logger. Their lines should go where every other line goes.
TAKEN_OVER = ("uvicorn", "uvicorn.error", "uvicorn.access")

log = logging.getLogger(__name__)


def configure() -> None:
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    console = logging.StreamHandler(sys.stdout)
    console.setFormatter(logging.Formatter(FORMAT))
    root.handlers = [console]
    for name in TAKEN_OVER:
        taken = logging.getLogger(name)
        taken.handlers = []
        taken.propagate = True


def write_to(path: Path) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(path, maxBytes=MAX_BYTES, backupCount=OLD_FILES_KEPT, encoding="utf-8")
    except OSError as exc:
        # The work matters more than the record of it: go on with the console.
        log.warning(
            "cannot write the log file %s (%s); logging to the console only. "
            "Make the data folder writable for the user this runs as.",
            path,
            exc,
        )
        return
    handler.setFormatter(logging.Formatter(FORMAT))
    logging.getLogger().addHandler(handler)
