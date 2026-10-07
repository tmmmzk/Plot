"""Pages of a work's characters and performers; details carry only a preview."""

from collections.abc import Callable
from typing import Any, Literal
from uuid import uuid4

from django.conf import settings
from django.core import signing
from django.core.cache import cache
from django.db import connection, transaction

import apps.providers.search as providers_search
from apps.media.image_sources import public_image_payload
from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE
from apps.providers.cache import cache_key
from apps.providers.credits import credit_groups, credit_matches, provider_credits, ref_key
from apps.providers.types import ProviderUnavailableError

CreditCollection = Literal["characters", "performers"]
PAGE_SIZE = 50
CURSOR_SALT = "media.credit-page.v4"
MAX_CURSOR_LENGTH = 2048


class CreditPageError(ValueError):
    """The list must be restarted because its cursor is invalid or expired."""


def _identity(group: dict) -> Any:
    entity = group.get("character") or group["performer"]
    return ref_key(entity["ref"]) or entity["name"]


def _context(provider_key: str, provider_id: str, media_type: str, collection: str, snapshot: Any, query: str) -> str:
    """What a cursor goes on from: this list of this work as it was when the cursor was given, and this
    search. A refresh that reorders or changes the list makes it another list, so an old cursor cannot
    skip or repeat anyone in it."""
    return cache_key("credit-cursor", provider_key, provider_id, media_type, collection, snapshot, query)


def _read_cursor(cursor: str, context: str) -> list:
    """The values a cursor carries after its context; every list's cursor is signed the same way."""
    if len(cursor) > MAX_CURSOR_LENGTH:
        raise CreditPageError("Invalid cursor")
    try:
        value = signing.Signer(salt=CURSOR_SALT).unsign_object(cursor)
    except (signing.BadSignature, ValueError, TypeError) as exc:
        raise CreditPageError("Invalid cursor") from exc
    if not isinstance(value, list) or not value or value[0] != context:
        raise CreditPageError("The cursor belongs to another list; restart it")
    return value[1:]


def _issue_cursor(context: str, *values: Any) -> str:
    return signing.Signer(salt=CURSOR_SALT).sign_object([context, *values])


def _offset(value: Any) -> int:
    if type(value) is not int or value < 0:
        raise CreditPageError("Invalid cursor")
    return value


def _anilist_page(
    provider_key: str, provider_id: str, media_type: str, held: list[dict],
    cursor: str, query: str, before_fetch: Callable[[], None],
) -> dict[str, Any]:
    # Include the full first page: refreshed names, roles and voices also invalidate the tail.
    key = cache_key("credit-characters", "v3", provider_key, provider_id, media_type, held)
    context = _context(provider_key, provider_id, media_type, "characters", key, query)
    offset, expected_page, generation = 0, None, None
    if cursor:
        try:
            generation, offset, expected_page = _read_cursor(cursor, context)
        except ValueError as exc:
            raise CreditPageError("Invalid cursor") from exc
        offset = _offset(offset)

    ttl = max(3_600, int(getattr(settings, "PLOT_CHARACTER_DETAIL_CACHE_SECONDS", 2_592_000)))
    try:
        state = cache.get(key)
        if state is None and not cursor:
            # Concurrent first readers must receive the same generation.
            cache.add(key, {"generation": uuid4().hex, "items": [],
                            "next_page": len(held) // ANILIST_CHARACTERS_PER_PAGE + 1}, timeout=ttl)
            state = cache.get(key)
    except Exception as exc:
        raise ProviderUnavailableError("Character cache is unavailable") from exc
    if state is None or (cursor and generation != state["generation"]):
        raise CreditPageError("Character list expired; restart it")
    groups = held + state["items"]
    if not query and offset > len(groups):
        raise CreditPageError("Beyond the characters read so far")
    # Serve known entries without a lock, even while another reader fetches the next page.
    # A replayed cursor cannot advance again after a duplicate-only page.
    if cursor and not query and offset == len(groups) and state["next_page"] == expected_page and expected_page:
        # This app already uses PostgreSQL transaction locks for shared writes. No rows change,
        # and there is no expiring cache lease to renew or release for another reader.
        with transaction.atomic():
            with connection.cursor() as db:
                db.execute("SELECT pg_try_advisory_xact_lock(%s)", [int(key.rsplit(":", 1)[1][:15], 16)])
                if not db.fetchone()[0]:
                    raise ProviderUnavailableError("Characters are being loaded; retry shortly")
            try:
                state = cache.get(key)
            except Exception as exc:
                raise ProviderUnavailableError("Character cache is unavailable") from exc
            if state is None or generation != state["generation"]:
                raise CreditPageError("Character list expired; restart it")
            groups = held + state["items"]
            # Recheck after acquiring the lock: a previous reader may already have fetched it.
            if state["next_page"] == expected_page:
                before_fetch()
                raw = providers_search.fetch_provider_characters(provider_key, provider_id, media_type, expected_page)
                value = provider_credits(provider_key, media_type, {"characters": raw})
                # Only an ID tells a character read twice; one without an ID is kept, since two characters
                # can share a name.
                seen = {ref_key(item["character"]["ref"]) for item in groups if item["character"]["ref"]}
                read = []
                for item in credit_groups(value)[0]:
                    identity = ref_key(item["character"]["ref"])
                    if identity is None or identity not in seen:
                        if identity is not None:
                            seen.add(identity)
                        read.append(item)
                state = {**state, "items": state["items"] + read,
                         "next_page": expected_page + 1 if raw["pageInfo"]["hasNextPage"] else None}
                groups += read
                try:
                    cache.set(key, state, timeout=ttl)
                except Exception as exc:
                    raise ProviderUnavailableError("Character cache is unavailable") from exc

    if query:
        groups = [item for item in groups if credit_matches(item, query)]
    items = groups[offset:offset + PAGE_SIZE]
    end = offset + len(items)
    more = end < len(groups) or (not query and state["next_page"] is not None)
    next_cursor = _issue_cursor(context, state["generation"], end, state["next_page"]) if more else None
    return {"items": public_image_payload(items), "next": next_cursor}


def credit_page(
    provider_key: str,
    provider_id: str,
    media_type: str,
    stored: dict | None,
    collection: CreditCollection,
    *,
    cursor: str = "",
    query: str = "",
    before_fetch: Callable[[], None],
) -> dict[str, Any]:
    """A page of at most 50 groups. Clients return `next` unchanged and keep the same query; a 400 means
    the list changed or the cursor is not one, and the list is read again from its start."""
    characters, performers = credit_groups(stored)
    groups = characters if collection == "characters" else performers
    source = (stored or {}).get("character_participations" if collection == "characters" else "performances") or {}
    query = query.strip()
    if provider_key == "anilist" and collection == "characters" and source.get("coverage") == "partial":
        return _anilist_page(provider_key, provider_id, media_type, groups, cursor, query, before_fetch)
    if query:
        groups = [item for item in groups if credit_matches(item, query)]
    # The list being paged, searched or not, as the server holds it now; a cursor given for another
    # version of it is refused.
    context = _context(provider_key, provider_id, media_type, collection, [_identity(item) for item in groups], query)
    offset = 0
    if cursor:
        values = _read_cursor(cursor, context)
        if len(values) != 1:
            raise CreditPageError("Invalid cursor")
        offset = _offset(values[0])
    if offset > len(groups):
        raise CreditPageError("Invalid cursor")
    items = groups[offset:offset + PAGE_SIZE]
    end = offset + len(items)
    return {"items": public_image_payload(items), "next": _issue_cursor(context, end) if end < len(groups) else None}
