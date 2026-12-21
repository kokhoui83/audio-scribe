"""The page reaches the server only through js/transport.js, the seam the web edition swaps.

Both editions run the same page modules (docs/architecture.md, "The web edition"). The web edition's
build replaces transport.js with a local transport over the engine worker. A module that called the
server directly would work on the server and break in the web edition, and only a journey that happened
to use it would notice. So: only transport.js uses the `api()` helper or names `/api/` (dom.js defines
the helper), and the local transport exports every operation the server's does.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
PAGE_JS = ROOT / "scribe" / "entrypoints" / "static" / "js"
LOCAL_TRANSPORT = ROOT / "web" / "src" / "engine" / "transport-local.ts"
SEAM, HELPER = "transport.js", "dom.js"
SERVER_CALL = re.compile(r"\bapi\(|\bfetch\(|/api/")
EXPORT = re.compile(r"^export (?:async )?(?:function|const) (\w+)", re.M)


def modules() -> list[Path]:
    found = sorted(PAGE_JS.glob("*.js"))
    assert len(found) > 10, f"expected the page's modules in {PAGE_JS}"
    return found


@pytest.mark.parametrize("module", modules(), ids=lambda path: path.name)
def test_only_the_transport_calls_the_server(module):
    if module.name in (SEAM, HELPER):
        return
    calls = [
        line.strip() for line in module.read_text(encoding="utf-8").splitlines() if SERVER_CALL.search(line)
    ]
    assert calls == [], f"{module.name} calls the server directly; go through {SEAM}: {calls}"


def test_the_local_transport_offers_every_operation_of_the_servers():
    assert LOCAL_TRANSPORT.is_file(), f"{LOCAL_TRANSPORT} is missing; is it mounted (compose.test.yaml)?"
    server = set(EXPORT.findall((PAGE_JS / SEAM).read_text(encoding="utf-8")))
    local = set(EXPORT.findall(LOCAL_TRANSPORT.read_text(encoding="utf-8")))
    assert len(server) > 10, "the server's transport.js exports fewer operations than expected"
    assert server - local == set(), f"the web edition's transport lacks {sorted(server - local)}"
