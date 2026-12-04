"""The unit tests of the web page's scripts (tests/js) run with node and jsdom. They are started from here
so that `./t.sh` and CI run them with everything else."""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]


@pytest.mark.node
@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
@pytest.mark.skipif(not (ROOT / "node_modules" / "jsdom").exists(), reason="run `npm ci` to install jsdom")
def test_the_scripts_of_the_web_page_pass_their_unit_tests():
    result = subprocess.run(
        ["node", "--test", "tests/js/*.test.mjs"], cwd=ROOT, capture_output=True, text=True, timeout=120
    )
    assert result.returncode == 0, result.stdout + result.stderr
