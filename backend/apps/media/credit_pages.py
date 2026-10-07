"""Pages of a work's characters and performers; details carry only a preview."""

from typing import Any, Literal

from django.core import signing

from apps.media.image_sources import public_image_payload
from apps.providers.cache import cache_key
from apps.providers.credits import credit_groups, credit_matches, ref_key

CreditCollection = Literal["characters", "performers"]
PAGE_SIZE = 50
CURSOR_SALT = "media.credit-page.v5"
MAX_CURSOR_LENGTH = 2048


class CreditPageError(ValueError):
    """The list must be restarted because its cursor is invalid or the list changed."""


def _identity(group: dict) -> Any:
    entity = group.get("character") or group["performer"]
    return ref_key(entity["ref"]) or entity["name"]


def _context(provider_key: str, provider_id: str, media_type: str, collection: str, groups: list[dict], query: str) -> str:
    """What a cursor goes on from: this list of this work, searched or not, as the server holds it now. A
    refresh that reorders or changes it makes it another list, so an old cursor cannot skip or repeat
    anyone in it."""
    snapshot = [_identity(item) for item in groups]
    return cache_key("credit-cursor", provider_key, provider_id, media_type, collection, snapshot, query)


def _read_offset(cursor: str, context: str) -> int:
    if len(cursor) > MAX_CURSOR_LENGTH:
        raise CreditPageError("Invalid cursor")
    try:
        value = signing.Signer(salt=CURSOR_SALT).unsign_object(cursor)
    except (signing.BadSignature, ValueError, TypeError) as exc:
        raise CreditPageError("Invalid cursor") from exc
    if not isinstance(value, list) or len(value) != 2 or value[0] != context:
        raise CreditPageError("The cursor belongs to another list; restart it")
    offset = value[1]
    if type(offset) is not int or offset < 0:
        raise CreditPageError("Invalid cursor")
    return offset


def _list_state(source: dict, collecting: bool) -> str:
    if source.get("coverage") == "complete":
        return "complete"
    return "collecting" if collecting else "limited"


def credit_page(
    provider_key: str,
    provider_id: str,
    media_type: str,
    stored: dict | None,
    collection: CreditCollection,
    *,
    cursor: str = "",
    query: str = "",
    collecting: bool = False,
) -> dict[str, Any]:
    """A page of at most 50 groups from the credits the server holds. Clients return `next` unchanged and
    keep the same query; a 400 means the list changed or the cursor is not one, and the list is read
    again from its start. `collecting` says the server is still reading the rest from the provider."""
    characters, performers = credit_groups(stored)
    groups = characters if collection == "characters" else performers
    source = (stored or {}).get("character_participations" if collection == "characters" else "performances") or {}
    query = query.strip()
    if query:
        groups = [item for item in groups if credit_matches(item, query)]
    context = _context(provider_key, provider_id, media_type, collection, groups, query)
    offset = _read_offset(cursor, context) if cursor else 0
    if offset > len(groups):
        raise CreditPageError("Invalid cursor")
    items = groups[offset:offset + PAGE_SIZE]
    end = offset + len(items)
    next_cursor = signing.Signer(salt=CURSOR_SALT).sign_object([context, end]) if end < len(groups) else None
    return {"items": public_image_payload(items), "next": next_cursor, "state": _list_state(source, collecting)}
