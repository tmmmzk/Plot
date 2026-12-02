"""Text PostgreSQL cannot store: a NUL, or half of a character, which a JSON escape can still spell. Requests are
refused when any of their values holds such text, before a route reads them, and so is an uploaded backup."""

from typing import Any

from ninja.parser import Parser

from .api_errors import ApiError


def holds_unstorable_text(value: Any) -> bool:
    """Whether any text or key in the value holds what PostgreSQL cannot store."""
    pending = [value]
    while pending:
        value = pending.pop()
        if isinstance(value, str):
            if "\x00" in value or not _encodable(value):
                return True
        elif isinstance(value, dict):
            pending.extend(value.keys())
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
    return False


def _encodable(text: str) -> bool:
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


class StorableTextParser(Parser):
    """Ninja's JSON body and query parser, refusing a request whose values hold text PostgreSQL cannot store."""

    def parse_body(self, request):
        data = super().parse_body(request)
        if holds_unstorable_text(data):
            raise ApiError(422, "invalid_request")
        return data

    def parse_querydict(self, data, list_fields, request):
        values = super().parse_querydict(data, list_fields, request)
        if holds_unstorable_text(values):
            raise ApiError(422, "invalid_request")
        return values
