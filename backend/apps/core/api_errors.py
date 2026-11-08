import ast
import re
from collections.abc import Iterable
from pathlib import Path

from ninja.errors import HttpError

# The code is also the frontend dictionary's key, so it stays one plain word: no dots to read as a path.
CODE_PATTERN = re.compile(r"[a-z][a-z0-9_]*")


class ApiError(HttpError):
    """A refused request named by a code; the screen words it in the user's language from its params.

    An `HttpError`, so code that lets those through (rate limits, failed login counts) treats it the same.
    Raise it directly, with the code as a literal and the same params wherever that code is raised, so the
    code list the frontend dictionary is checked against can be read from the source.
    """

    def __init__(self, status_code: int, code: str, *, field: str | None = None, **params: str | int | float):
        super().__init__(status_code, code)
        self.code = code
        # The request field it is about, whose input the screen marks; not part of the wording.
        self.field = field
        self.params = params


def _source_problem(where: str, node: ast.AST, problem: str) -> ValueError:
    return ValueError(f"{where}:{getattr(node, 'lineno', '?')}: {problem}")


def collect_api_error_codes(sources: Iterable[tuple[str, str]]) -> dict[str, list[str]]:
    """The codes raised in these (name, source) files with their param names; refuses a raise it could not read."""
    codes: dict[str, list[str]] = {}
    for where, source in sources:
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, ast.ImportFrom) and any(alias.name == "ApiError" and alias.asname for alias in node.names):
                raise _source_problem(where, node, "import ApiError under its own name")
            if isinstance(node, ast.ClassDef) and any(
                getattr(base, "id", None) == "ApiError" or getattr(base, "attr", None) == "ApiError" for base in node.bases
            ):
                raise _source_problem(where, node, "raise ApiError directly instead of a subclass")
            if not (isinstance(node, ast.Call) and "ApiError" in (getattr(node.func, "id", None), getattr(node.func, "attr", None))):
                continue
            code = node.args[1] if len(node.args) > 1 else None
            if not (isinstance(code, ast.Constant) and isinstance(code.value, str)):
                raise _source_problem(where, node, "ApiError needs its code as a literal")
            if not CODE_PATTERN.fullmatch(code.value):
                raise _source_problem(where, node, f"code {code.value!r} is not snake_case")
            if any(keyword.arg is None for keyword in node.keywords):
                raise _source_problem(where, node, "ApiError params are named one by one")
            params = sorted(keyword.arg for keyword in node.keywords if keyword.arg != "field")
            if codes.setdefault(code.value, params) != params:
                raise _source_problem(where, node, f"{code.value!r} is raised elsewhere with params {codes[code.value]}")
    return dict(sorted(codes.items()))


def api_error_codes() -> dict[str, list[str]]:
    """Every code the backend raises as `ApiError(status, "code", **params)`, with its param names."""
    root = Path(__file__).resolve().parents[2]
    paths = sorted((root / "apps").rglob("*.py")) + sorted((root / "plot").rglob("*.py"))
    return collect_api_error_codes(
        (str(path.relative_to(root)), path.read_text(encoding="utf-8"))
        for path in paths
        if not path.name.startswith("test") and path.name != "api_errors.py"
    )
