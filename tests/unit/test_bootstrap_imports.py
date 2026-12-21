"""Everything bootstrap.py imports exists, including what it imports only when a worker starts.

`load_engines` imports the speech adapters inside the function, because only the worker image has their
libraries. So no test imports them, and a moved or renamed adapter would only fail in a running worker.
This reads the imports from the source instead of running them, so no speech library is needed.
"""

import ast
from pathlib import Path

ROOT = Path(__file__).parents[2]
BOOTSTRAP = ROOT / "scribe" / "bootstrap.py"


def module_file(module: str) -> Path | None:
    base = ROOT.joinpath(*module.split("."))
    for candidate in (base.with_suffix(".py"), base / "__init__.py"):
        if candidate.is_file():
            return candidate
    return None


def defined_names(path: Path) -> set[str]:
    names = set()
    for node in ast.parse(path.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            names.add(node.name)
        elif isinstance(node, ast.Assign):
            names.update(target.id for target in node.targets if isinstance(target, ast.Name))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
        elif isinstance(node, ast.ImportFrom | ast.Import):
            names.update((alias.asname or alias.name).split(".")[0] for alias in node.names)
    return names


def scribe_imports() -> list[tuple[str, str]]:
    """(module, name) for every `from scribe… import name` anywhere in bootstrap.py, nested ones included."""
    found = []
    for node in ast.walk(ast.parse(BOOTSTRAP.read_text(encoding="utf-8"))):
        if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("scribe"):
            found.extend((node.module, alias.name) for alias in node.names)
    return found


def test_the_lazy_imports_are_found():
    # Guards the check below against passing because the nested imports were missed.
    assert ("scribe.adapters", "whisper") in scribe_imports()
    assert ("scribe.adapters.ffmpeg", "FfmpegDecoder") in scribe_imports()


def test_every_module_and_name_that_bootstrap_imports_exists():
    missing = []
    for module, name in scribe_imports():
        path = module_file(module)
        if path is None:
            missing.append(module)
        elif module_file(f"{module}.{name}") is None and name not in defined_names(path):
            missing.append(f"{module}.{name}")
    assert missing == [], f"bootstrap.py imports what does not exist: {missing}"
