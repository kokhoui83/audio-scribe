"""The web page, the API and the database are reachable from this machine only, unless the operator says
otherwise (QR-04).

Docker publishes a port on every network interface when its mapping names no address, so every published
port in every Compose file must name 127.0.0.1, directly or as the default of a variable that the operator
can override (`${BIND_ADDR:-127.0.0.1}`).
"""

import re
from pathlib import Path

import pytest

from tests.verifies import requirement_marks

pytestmark = requirement_marks("QR-04")

ROOT = Path(__file__).parents[2]
COMPOSE_FILES = ("compose.yaml", "compose.gpu.yaml", "compose.vulkan.yaml", "compose.host-worker.yaml")
LOCAL_ONLY = re.compile(r"^(127\.0\.0\.1|\$\{\w+:-127\.0\.0\.1\}):")


def published_ports(text: str) -> list[str]:
    """The entries of every `ports:` list, without quotes and comments."""
    found, indent = [], None
    for line in text.splitlines():
        stripped = line.strip()
        if stripped == "ports:":
            indent = len(line) - len(line.lstrip())
            continue
        if indent is not None:
            if stripped.startswith("- ") and len(line) - len(line.lstrip()) > indent:
                found.append(stripped[2:].split(" #")[0].strip().strip("\"'"))
            elif stripped and not stripped.startswith("#"):
                indent = None
    return found


def test_the_reader_finds_ports_in_both_styles():
    text = (
        "services:\n  a:\n    ports:\n"
        '      - "127.0.0.1:1:1"  # why\n      - 2:2\n'
        "    volumes:\n      - x:/y\n"
    )
    assert published_ports(text) == ["127.0.0.1:1:1", "2:2"]


@pytest.mark.parametrize("name", COMPOSE_FILES)
def test_every_published_port_is_bound_to_this_machine_by_default(name):
    path = ROOT / name
    assert path.is_file(), f"{name} is missing; is it mounted into the test container (compose.test.yaml)?"
    exposed = [
        port for port in published_ports(path.read_text(encoding="utf-8")) if not LOCAL_ONLY.match(port)
    ]
    assert exposed == [], f"{name} publishes {exposed} on every network interface; bind it to 127.0.0.1"


def test_the_page_and_the_api_are_published_at_all():
    # Guards the check above against passing because the files were not read.
    assert len(published_ports((ROOT / "compose.yaml").read_text(encoding="utf-8"))) >= 2
