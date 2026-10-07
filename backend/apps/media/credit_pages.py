"""Pages of a work's characters and performers for the full list; a work's response carries the first few."""

import hashlib
import time
from collections.abc import Callable
from typing import Any, Literal

from django.conf import settings
from django.core.cache import cache

import apps.providers.search as providers_search
from apps.media.image_sources import public_image_payload
from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.credits import credit_groups, credit_matches, provider_credits, ref_key

CreditCollection = Literal["characters", "performers"]
# Characters or performers per page of the full list, whichever provider they come from.
PAGE_SIZE = 50
# How long one request reads AniList for a work while others wait for it.
READ_LOCK_SECONDS = 30
WAIT_STEPS, WAIT_STEP_SECONDS = 25, 0.2


class CreditPageError(ValueError):
    """A cursor the list cannot take."""


def _more_key(provider_key: str, provider_id: str, media_type: str, held: list[dict]) -> str:
    """The kept list goes on from this first page only: when a refresh changes it, the rest is read again."""
    first_page = "|".join(str((item["character"]["ref"] or {}).get("provider_id") or item["character"]["name"]) for item in held)
    fingerprint = hashlib.sha256(first_page.encode()).hexdigest()[:16]
    return cache_key("credit-characters", "v2", provider_key, provider_id, media_type, fingerprint)


def _read_lock(key: str) -> bool:
    try:
        return bool(cache.add(f"{key}:lock", 1, READ_LOCK_SECONDS))
    except Exception:
        # Without the cache the list is not kept either, so the page is read for this request alone.
        return True


def _release(key: str) -> None:
    try:
        cache.delete(f"{key}:lock")
    except Exception:
        pass


def _anilist_characters(
    provider_key: str,
    provider_id: str,
    media_type: str,
    held: list[dict],
    offset: int,
    wanted: int,
    before_fetch: Callable[[], None],
) -> tuple[list[dict], bool]:
    """The work's characters as far as the server has read them from AniList, reading on until `wanted` are
    known, and whether AniList has none left.

    AniList gives characters a page at a time and the work stores the first. The server alone decides which
    page comes next: what it read is kept for every viewer, and one request at a time reads a page while
    the others wait for it, so a page is fetched once however many people scroll.
    """
    key = _more_key(provider_key, provider_id, media_type, held)
    state = cache_get(key) or {"items": [], "next_page": len(held) // ANILIST_CHARACTERS_PER_PAGE + 1}
    # The list goes on from its end only. A position past it would make one request read page after page.
    if offset > len(held) + len(state["items"]):
        raise CreditPageError("Beyond the characters read so far")
    while len(held) + len(state["items"]) < wanted and state["next_page"]:
        if not _read_lock(key):
            # Another request is reading the next page; use it once it is there.
            for _ in range(WAIT_STEPS):
                time.sleep(WAIT_STEP_SECONDS)
                latest = cache_get(key)
                if latest and latest["next_page"] != state["next_page"]:
                    state = latest
                    break
            else:
                break
            continue
        try:
            state = cache_get(key) or state
            if len(held) + len(state["items"]) >= wanted or not state["next_page"]:
                break
            before_fetch()
            connection = providers_search.fetch_provider_characters(provider_key, provider_id, media_type, state["next_page"])
            value = provider_credits(provider_key, media_type, {"characters": connection}) if connection else None
            if not value:
                state = {**state, "next_page": None}
            else:
                # Pages read at different times can repeat a character, and an older work holds fewer than
                # a page, so its first page is read again.
                seen = {ref_key(item["character"]["ref"]) for item in held + state["items"] if item["character"]["ref"]}
                read = [item for item in credit_groups(value)[0] if ref_key(item["character"]["ref"]) not in seen]
                more = value["character_participations"]["coverage"] == "partial"
                state = {"items": state["items"] + read, "next_page": state["next_page"] + 1 if more else None}
            cache_set(key, state, max(3_600, int(getattr(settings, "PLOT_CHARACTER_DETAIL_CACHE_SECONDS", 2_592_000))))
        finally:
            _release(key)
    return held + state["items"], state["next_page"] is None


def credit_page(
    provider_key: str,
    provider_id: str,
    media_type: str,
    stored: dict | None,
    collection: CreditCollection,
    *,
    cursor: str = "",
    query: str = "",
    before_fetch: Callable[[], None] = lambda: None,
) -> dict[str, Any]:
    """One page of a collection. The cursor is the position in the list (`o<offset>`); where the list comes
    from is the server's concern. `before_fetch` runs before the provider is asked for more."""
    if cursor and (not cursor.startswith("o") or not cursor[1:].isascii() or not cursor[1:].isdigit()):
        raise CreditPageError("Invalid cursor")
    offset = int(cursor[1:]) if cursor else 0
    characters, performers = credit_groups(stored)
    groups = characters if collection == "characters" else performers
    source = (stored or {}).get("character_participations" if collection == "characters" else "performances") or {}
    query = query.strip()
    complete = True
    if provider_key == "anilist" and collection == "characters" and source.get("coverage") == "partial":
        # A search looks through the characters read so far and asks AniList for none.
        groups, complete = _anilist_characters(
            provider_key, provider_id, media_type, groups, 0 if query else offset, 0 if query else offset + PAGE_SIZE, before_fetch,
        )
    if query:
        groups = [item for item in groups if credit_matches(item, query)]
        complete = True
    items = groups[offset:offset + PAGE_SIZE]
    end = offset + len(items)
    # A page can come back short while another request reads AniList; the next one starts where it ended.
    more = end < len(groups) or not complete
    return {"items": public_image_payload(items), "next": f"o{end}" if more else None}
