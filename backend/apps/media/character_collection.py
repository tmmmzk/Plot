"""The worker reads the rest of a work's AniList characters once someone has opened the whole list.

A list request only leaves a mark and answers from what is stored; reading from AniList happens here,
one work at a time, so no request can make the server call AniList, and two readers never call it for
the same work. The whole list is read again from its first page and stored in one write, so a first page
read on another day is never joined to a later tail.
"""

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta

import httpx
from django.db import transaction
from django.utils import timezone
from pydantic import ValidationError

from apps.media.credits import set_credits, stored_credits
from apps.media.models import MediaItem, TrackingEntry
from apps.providers.adapters.anilist import fetch_anilist_character_pages
from apps.providers.credits import CreditsParseError, provider_credits
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchError, ProviderThrottledError, ProviderUnavailableError

logger = logging.getLogger(__name__)

PROVIDER = "anilist"
PAGES_PER_REQUEST = 5
# 20 pages, about 500 characters; longer lists stay limited to them.
MAX_REQUESTS_PER_WORK = 4
REQUEST_GAP_SECONDS = 3.0
RETRY_DELAY = timedelta(hours=1)
MAX_RETRY_DELAY = timedelta(days=1)


def holds_part(media: MediaItem) -> bool:
    """Whether AniList may have characters this work does not store yet."""
    if media.primary_provider != PROVIDER:
        return False
    source = (stored_credits(media.metadata or {}) or {}).get("character_participations") or {}
    return source.get("coverage") != "complete"


def request_collection(media: MediaItem) -> bool:
    """Leave the mark for the worker on the first opening of a work's partial list. Returns whether the
    rest is still to be read. Opening it again changes nothing."""
    if not holds_part(media):
        return False
    now = timezone.now()
    # A queryset update leaves updated_at alone, so a detail refresh in progress does not conflict.
    if MediaItem.objects.filter(pk=media.pk, characters_requested_at__isnull=True).update(
        characters_requested_at=now, characters_collect_due_at=now,
    ):
        return True
    return MediaItem.objects.filter(pk=media.pk, characters_collect_due_at__isnull=False).exists()


def queue_after_refresh(media: MediaItem, metadata: dict) -> list[str]:
    """A refresh stores only the first page again; read the rest once more for a list someone wanted.
    Returns the fields it set, for the caller's save."""
    if not media.characters_requested_at or media.primary_provider != PROVIDER:
        return []
    source = (stored_credits(metadata) or {}).get("character_participations") or {}
    if source.get("coverage") == "complete":
        return []
    media.characters_collect_due_at = timezone.now()
    media.characters_collect_failures = 0
    return ["characters_collect_due_at", "characters_collect_failures"]


def _read_characters(media: MediaItem, provider: ProviderConfig, sleep: Callable[[float], None]) -> dict:
    """The work's characters from the first page on, as one AniList page would carry them all."""
    edges: list[dict] = []
    seen: set[int] = set()
    has_next, first_page = True, 1
    for request in range(MAX_REQUESTS_PER_WORK):
        if request:
            sleep(REQUEST_GAP_SECONDS)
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


def _store(media: MediaItem, credits: dict) -> bool:
    with transaction.atomic():
        stored = MediaItem.objects.select_for_update().get(pk=media.pk)
        if stored.updated_at != media.updated_at:
            # A refresh wrote while the list was being read; read it again on the next pass.
            return False
        stored.metadata = set_credits(stored.metadata or {}, credits)
        stored.characters_collect_due_at = None
        stored.characters_collect_failures = 0
        stored.save(update_fields=["metadata", "characters_collect_due_at", "characters_collect_failures", "updated_at"])
    return True


def _postpone(media: MediaItem) -> None:
    delay = min(RETRY_DELAY * 2 ** min(media.characters_collect_failures, 16), MAX_RETRY_DELAY)
    MediaItem.objects.filter(pk=media.pk).update(
        characters_collect_due_at=timezone.now() + delay,
        characters_collect_failures=min(media.characters_collect_failures + 1, 32_767),
    )


@dataclass
class CollectionResult:
    collected: int = 0
    failed: int = 0
    deferred: int = 0
    # Unix time before which AniList must not be asked again; None when it did not ask to wait.
    throttled_until: float | None = None


def collect_due_characters(limit: int, sleep: Callable[[float], None] = time.sleep) -> CollectionResult:
    """Read the rest of the characters for up to `limit` works whose list someone opened, oldest mark first."""
    result = CollectionResult()
    provider = ProviderConfig.objects.filter(provider_key=PROVIDER, enabled=True, capabilities__contains=["details"]).first()
    if provider is None:
        # The marks wait until AniList is switched on again.
        return result
    library = TrackingEntry.objects.values("media_id")
    due = list(
        MediaItem.objects.filter(id__in=library, primary_provider=PROVIDER, characters_collect_due_at__lte=timezone.now())
        .order_by("characters_collect_due_at", "id")[:limit]
    )
    for index, media in enumerate(due):
        if not holds_part(media):
            MediaItem.objects.filter(pk=media.pk).update(characters_collect_due_at=None, characters_collect_failures=0)
            continue
        if index:
            sleep(REQUEST_GAP_SECONDS)
        try:
            credits = provider_credits(PROVIDER, media.media_type, {"characters": _read_characters(media, provider, sleep)})
        except ProviderThrottledError as exc:
            # The mark stays; nothing more is asked of AniList until it allows it.
            result.throttled_until = exc.retry_at
            return result
        except ProviderUnavailableError as exc:
            # An outage or a broken answer: stop this pass rather than ask again for each work.
            logger.warning("AniList character pages unavailable: media=%s error=%s", media.pk, exc)
            _postpone(media)
            result.failed += 1
            return result
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 403:
                # Turned away: stop this pass rather than ask again for each work.
                logger.warning("AniList refused character pages: media=%s", media.pk)
                _postpone(media)
                result.failed += 1
                return result
            logger.warning("AniList character pages failed: media=%s status=%s", media.pk, exc.response.status_code)
            _postpone(media)
            result.failed += 1
            continue
        except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError, ValueError, TypeError) as exc:
            logger.warning("AniList character pages failed: media=%s error=%s", media.pk, type(exc).__name__)
            _postpone(media)
            result.failed += 1
            continue
        if _store(media, credits):
            result.collected += 1
        else:
            result.deferred += 1
    return result
