"""The web profile's artifact download script (FR-81; review finding 9).

A download that arrives complete but corrupt fails its SHA-256 check. The
script must delete it and try again a bounded number of times instead of
leaving the operator to re-run it, and must never leave an unverified file
where the web server would serve it. `curl` is replaced by a stand-in that
answers from a list, so no network is used.
"""

import hashlib
import os
import subprocess
from pathlib import Path

from tests.verifies import requirement_marks

pytestmark = requirement_marks("FR-81")

SCRIPT = Path(__file__).parents[2] / "docker" / "init-web-artifacts.sh"
GOOD = b"the real artifact"
GOOD_SHA = hashlib.sha256(GOOD).hexdigest()


def run_download(tmp_path: Path, answers: list[bytes]) -> tuple[subprocess.CompletedProcess[str], Path]:
    """Run ensure_artifact once, with curl answering `answers` in turn."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for number, content in enumerate(answers):
        (tmp_path / f"answer-{number}").write_bytes(content)
    (bin_dir / "curl").write_text(
        """#!/bin/sh
out=""
while [ $# -gt 0 ]; do
    if [ "$1" = "--output" ]; then out=$2; fi
    shift
done
count=$(cat "$ANSWERS/count" 2>/dev/null || echo 0)
cp "$ANSWERS/answer-$count" "$out"
echo $((count + 1)) > "$ANSWERS/count"
""",
        encoding="utf-8",
    )
    (bin_dir / "curl").chmod(0o755)
    artifacts = tmp_path / "artifacts"
    # Everything before the first call is the function definition.
    definition = SCRIPT.read_text(encoding="utf-8").split("\nensure_artifact \\\n", 1)[0]
    result = subprocess.run(
        [
            "sh",
            "-c",
            f"{definition}\nensure_artifact thing.onnx https://example.invalid/thing.onnx {GOOD_SHA}\n",
        ],
        env={
            **os.environ,
            "PATH": f"{bin_dir}:{os.environ['PATH']}",
            "ARTIFACT_DIR": str(artifacts),
            "ANSWERS": str(tmp_path),
        },
        capture_output=True,
        text=True,
        check=False,
    )
    return result, artifacts / "thing.onnx"


def test_a_corrupt_download_is_fetched_again_and_then_accepted(tmp_path):
    result, artifact = run_download(tmp_path, [b"truncated", GOOD])
    assert result.returncode == 0, result.stderr
    assert artifact.read_bytes() == GOOD
    assert "Checksum mismatch" in result.stderr


def test_a_download_that_stays_corrupt_fails_and_leaves_nothing_to_serve(tmp_path):
    result, artifact = run_download(tmp_path, [b"bad"] * 4)
    assert result.returncode == 1
    assert "after 3 retries" in result.stderr
    assert not artifact.exists()
    assert not Path(f"{artifact}.part").exists()
