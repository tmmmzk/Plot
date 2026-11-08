import ast
from pathlib import Path

from ninja.errors import HttpError


class ApiError(HttpError):
    """A refused request named by a code; the screen words it in the user's language from its params.

    An `HttpError`, so code that lets those through (rate limits, failed login counts) treats it the same.
    Raise it with the code as a literal, so the code list the frontend dictionary is checked against
    can be read from the source.
    """

    def __init__(self, status_code: int, code: str, **params: str | int | float):
        super().__init__(status_code, code)
        self.code = code
        self.params = params


def api_error_codes() -> dict[str, list[str]]:
    """Every code raised as `ApiError(status, "code", **params)` in the backend, with its param names."""
    codes: dict[str, set[str]] = {}
    root = Path(__file__).resolve().parents[2]
    for path in sorted((root / "apps").rglob("*.py")) + sorted((root / "plot").rglob("*.py")):
        if path.name.startswith("tests") or path.name == "api_errors.py":
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "ApiError"):
                continue
            code = node.args[1] if len(node.args) > 1 else None
            if not (isinstance(code, ast.Constant) and isinstance(code.value, str)):
                raise ValueError(f"{path.relative_to(root)}:{node.lineno}: ApiError needs its code as a literal")
            codes.setdefault(code.value, set()).update(keyword.arg for keyword in node.keywords if keyword.arg)
    return {code: sorted(params) for code, params in sorted(codes.items())}
