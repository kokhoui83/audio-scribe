"""The web page as a browser receives it: the HTML, and every style sheet and
script it loads, followed through `<link>`, `<script src>` and `import`."""

from __future__ import annotations

import re
from collections import deque
from dataclasses import dataclass
from urllib.parse import urljoin

from fastapi.testclient import TestClient

HTML_REFERENCE = re.compile(r"""(?:src|href)="([^"#]+\.(?:js|css))\"""")
IMPORT_REFERENCE = re.compile(r"""\bfrom\s+"(\.{1,2}/[^"]+\.js)\"""")


@dataclass(frozen=True)
class WebPage:
    files: dict[str, str]  # URL path -> content, the HTML being "/"

    @property
    def html(self) -> str:
        return self.files["/"]

    @property
    def source(self) -> str:
        """All of it in one string, for checks that look for a name anywhere in the page."""
        return "\n".join(self.files.values())


def load(client: TestClient) -> WebPage:
    files: dict[str, str] = {}
    pending = deque(["/"])
    while pending:
        path = pending.popleft()
        if path in files:
            continue
        response = client.get(path)
        assert response.status_code == 200, (
            f"{path} is referenced by the page but answers {response.status_code}"
        )
        files[path] = response.text
        pattern = HTML_REFERENCE if path == "/" else IMPORT_REFERENCE
        pending.extend(urljoin(path, reference) for reference in pattern.findall(response.text))
    return WebPage(files)
