"""The rest of a work's AniList characters, read when someone first opens its whole list.

The details store only the first page. Opening the list of a work that holds part of it reads every page
at once, from the first, and stores them in one write, so later readers only read what is stored and a
first page read on another day is never joined to a later tail. One request per work reads at a time,
and a failure waits before anyone asks AniList again.
"""

import logging
from dataclasses import dataclass
from datetime import timedelta

import httpx
from django.core.cache import cache
from django.db import connection, transaction
from django.utils import timezone
from ninja.errors import HttpError
from pydantic import ValidationError

from apps.media.credits import set_credits, stored_credits
from apps.media.models import MediaItem
from apps.media.rate_limits import enforce_search_rate_limit
from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE, fetch_anilist_character_pages
from apps.providers.credits import CreditsParseError, provider_credits
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchError, ProviderThrottledError

logger = logging.getLogger(__name__)

PROVIDER = "anilist"
PAGES_PER_REQUEST = 5
# 20 pages, about 500 characters; longer lists stay limited to them.
MAX_REQUESTS_PER_WORK = 4
RETRY_DELAY = timedelta(hours=1)
MAX_RETRY_DELAY = timedelta(days=1)
# Shared by every reader: after a 429 or a 403 nobody asks AniList for characters until it allows it.
THROTTLE_KEY = "anilist-characters-throttled-until"
# Keeps the lock key apart from other advisory locks the app may take.
LOCK_NAMESPACE = 0x43484152


def holds_first_page_only(media: MediaItem) -> bool:
    """Whether the work stores no more than the details' first page while AniList has more. A list read
    to the ceiling also stays partial, but holds more, so it is not read again on every opening."""
    if media.primary_provider != PROVIDER:
        return False
    source = (stored_credits(media.metadata or {}) or {}).get("character_participations") or {}
    return source.get("coverage") != "complete" and len(source.get("items") or []) <= ANILIST_CHARACTERS_PER_PAGE


def _read_characters(media: MediaItem, provider: ProviderConfig) -> dict:
    """The work's characters from the first page on, as one AniList page would carry them all."""
    edges: list[dict] = []
    seen: set[int] = set()
    has_next, first_page = True, 1
    for _ in range(MAX_REQUESTS_PER_WORK):
        pages = fetch_anilist_character_pages(provider, media.primary_provider_id, media.media_type, first_page, PAGES_PER_REQUEST)
        for page in pages:
            for edge in page["edges"]:
                node = edge.get("node") if isinstance(edge, dict) else None
                identity = node.get("id") if isinstance(node, dict) else None
                # Only an ID tells a character read twice; two characters can share a name.
                if identity is not None:
                    if identity in seen:
                        continue
                    seen.add(identity)
                edges.append(edge)
            has_next = page["pageInfo"]["hasNextPage"]
            if not has_next:
                break
        if not has_next:
            break
        first_page += PAGES_PER_REQUEST
    return {"pageInfo": {"hasNextPage": has_next}, "edges": edges}


def _store(media: MediaItem, credits: dict) -> MediaItem | None:
    """The work with the whole list stored, or None when a refresh wrote while it was being read."""
    # Lock the row and compare its revision only: when it is unchanged, `media` already holds what is stored.
    if MediaItem.objects.select_for_update().filter(pk=media.pk).values_list("updated_at", flat=True).get() != media.updated_at:
        return None
    media.metadata = set_credits(media.metadata or {}, credits)
    media.characters_retry_at = None
    media.characters_read_failures = 0
    media.save(update_fields=["metadata", "characters_retry_at", "characters_read_failures", "updated_at"])
    return media


def _postpone(media: MediaItem) -> None:
    delay = min(RETRY_DELAY * 2 ** min(media.characters_read_failures, 16), MAX_RETRY_DELAY)
    # A queryset update leaves updated_at alone, so a refresh in progress does not conflict.
    MediaItem.objects.filter(pk=media.pk).update(
        characters_retry_at=timezone.now() + delay,
        characters_read_failures=min(media.characters_read_failures + 1, 32_767),
    )


def _throttled() -> bool:
    try:
        until = cache.get(THROTTLE_KEY)
    except Exception:
        return False
    return isinstance(until, (int, float)) and until > timezone.now().timestamp()


@dataclass
class CharacterRead:
    media: MediaItem
    # Another request is reading this work's list now; read it again shortly.
    reading: bool = False


def read_whole_list(media: MediaItem, user_id: int) -> CharacterRead:
    """The work, with its whole AniList character list stored if it held only the first page."""
    if not holds_first_page_only(media):
        return CharacterRead(media)
    if (media.characters_retry_at and media.characters_retry_at > timezone.now()) or _throttled():
        return CharacterRead(media)
    provider = ProviderConfig.objects.filter(provider_key=PROVIDER, enabled=True, capabilities__contains=["details"]).first()
    if provider is None:
        return CharacterRead(media)
    with transaction.atomic():
        with connection.cursor() as db:
            db.execute("SELECT pg_try_advisory_xact_lock(%s, %s)", [LOCK_NAMESPACE, media.pk])
            if not db.fetchone()[0]:
                return CharacterRead(media, reading=True)
        # A request that held the lock just before may have stored the whole list already.
        media = MediaItem.objects.get(pk=media.pk)
        if not holds_first_page_only(media):
            return CharacterRead(media)
        try:
            # Only a read that goes to AniList counts toward the same limit as search.
            enforce_search_rate_limit(user_id)
        except HttpError:
            return CharacterRead(media)
        try:
            credits = provider_credits(PROVIDER, media.media_type, {"characters": _read_characters(media, provider)})
        except ProviderThrottledError as exc:
            # Not this work's failure: AniList is closed to everyone for a while.
            logger.warning("AniList asked to wait: media=%s seconds=%.0f", media.pk, exc.retry_at - timezone.now().timestamp())
            try:
                cache.set(THROTTLE_KEY, exc.retry_at, timeout=max(int(exc.retry_at - timezone.now().timestamp()), 1))
            except Exception:
                pass
            return CharacterRead(media)
        except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError, ValueError, TypeError) as exc:
            # A failure or a broken answer is never mistaken for the end of the list.
            logger.warning("AniList character pages failed: media=%s error=%s", media.pk, type(exc).__name__)
            _postpone(media)
            return CharacterRead(media)
        stored = _store(media, credits)
    # A refresh that wrote meanwhile is kept; the next opening reads the list again.
    return CharacterRead(stored or MediaItem.objects.get(pk=media.pk))
