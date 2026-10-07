"""Pages of a work's characters and performers for the full list; a work's response carries the first few."""

from typing import Any, Literal

import apps.providers.search as providers_search
from apps.media.image_sources import public_image_payload
from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE
from apps.providers.credits import credit_groups, credit_matches, provider_credits, ref_key

CreditCollection = Literal["characters", "performers"]
# Characters and performers per page of what the server holds. A provider page has the provider's size.
STORED_PAGE = 50
# No work has this many AniList pages (25 characters each); a later page is not asked for.
MAX_PROVIDER_PAGE = 40


class CreditPageError(ValueError):
    """A cursor or search the list cannot take."""


def _number(value: str) -> int:
    if not value.isascii() or not value.isdigit():
        raise CreditPageError("Invalid cursor")
    return int(value)


def credit_page(
    provider_key: str,
    provider_id: str,
    media_type: str,
    stored: dict | None,
    collection: CreditCollection,
    *,
    cursor: str = "",
    query: str = "",
) -> dict[str, Any]:
    """One page of a collection. Cursors are `o<offset>` within what the server holds and, for AniList
    characters past its first page, `p<page>` of AniList's own pages."""
    characters, performers = credit_groups(stored)
    held = characters if collection == "characters" else performers
    source = (stored or {}).get("character_participations" if collection == "characters" else "performances") or {}
    # AniList gives a work's characters a page at a time; only the first is stored.
    from_provider = provider_key == "anilist" and collection == "characters" and source.get("coverage") == "partial"
    query = query.strip()
    if query and from_provider:
        raise CreditPageError("AniList characters are searched among the ones already read")
    if cursor.startswith("p"):
        if not from_provider:
            raise CreditPageError("Invalid cursor")
        page = _number(cursor[1:])
        if not 1 <= page <= MAX_PROVIDER_PAGE:
            raise CreditPageError("Invalid cursor")
        connection = providers_search.fetch_provider_characters(provider_key, provider_id, media_type, page)
        value = provider_credits(provider_key, media_type, {"characters": connection}) if connection else None
        if not value:
            return {"items": [], "next": None}
        # The first page is held already. An older work holds fewer than a page, so its page 1 is read again.
        seen = {ref_key(item["character"]["ref"]) for item in characters if item["character"]["ref"]}
        items = [item for item in credit_groups(value)[0] if ref_key(item["character"]["ref"]) not in seen]
        more = value["character_participations"]["coverage"] == "partial"
        return {"items": public_image_payload(items), "next": f"p{page + 1}" if more else None}
    if cursor and not cursor.startswith("o"):
        raise CreditPageError("Invalid cursor")
    offset = _number(cursor[1:]) if cursor else 0
    groups = [item for item in held if credit_matches(item, query)] if query else held
    end = offset + STORED_PAGE
    if end < len(groups):
        next_cursor = f"o{end}"
    elif from_provider:
        next_cursor = f"p{len(characters) // ANILIST_CHARACTERS_PER_PAGE + 1}"
    else:
        next_cursor = None
    return {"items": public_image_payload(groups[offset:end]), "next": next_cursor}
