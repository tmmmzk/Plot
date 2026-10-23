from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from django.db import transaction
from django.utils import timezone

from ..models import MediaItem, ReleaseEvent, ReleaseScheduleSync
from ..release_dates import date_only_fields
from ..release_store import schedule_refresh_cutoff
from ..release_types import ANILIST_SOURCE, TMDB_SOURCE, ReleaseDefinition
from .anilist import _positive_int
from .tmdb import _date_from_iso_value


def names_next_episode(provider_key: str, media_type: str) -> bool:
    """Whether this provider's details name a work's next episode."""
    return (provider_key, media_type) in {
        (ANILIST_SOURCE, MediaItem.MediaType.ANIME), (TMDB_SOURCE, MediaItem.MediaType.TV),
    }


def awaits_schedule(media: MediaItem) -> bool:
    """A stored work whose details could show its next episode before the worker syncs its schedule: never
    synced, or synced longer ago than the worker's refresh interval, as for a work nobody tracked for a while."""
    if not names_next_episode(media.primary_provider, media.media_type):
        return False
    return not ReleaseScheduleSync.objects.filter(
        media=media, source=media.primary_provider, refreshed_at__gte=schedule_refresh_cutoff(),
    ).exists()


def next_episode_definition(provider_key: str, media_type: str, detail: dict[str, Any]) -> ReleaseDefinition | None:
    """The next episode a provider's details name, keyed as the schedule sync keys it, or None once it has aired.

    Details are cached for hours, so an episode they name may already be out.
    """
    if provider_key == ANILIST_SOURCE and media_type == MediaItem.MediaType.ANIME:
        node = detail.get("nextAiringEpisode")
        if not isinstance(node, dict):
            return None
        event_id, episode, airing_at = (_positive_int(node.get(key)) for key in ("id", "episode", "airingAt"))
        if not event_id or not episode or not airing_at:
            return None
        airs_at = datetime.fromtimestamp(airing_at, tz=UTC)
        if airs_at < timezone.now():
            return None
        return {
            "source_event_id": str(event_id),
            "kind": ReleaseEvent.Kind.EPISODE,
            "season_number": None,
            "episode_number": episode,
            "label": "",
            "precision": ReleaseEvent.Precision.DATETIME,
            "airs_at": airs_at,
            "release_date": None,
        }
    if provider_key == TMDB_SOURCE and media_type == MediaItem.MediaType.TV:
        node = detail.get("next_episode_to_air")
        if not isinstance(node, dict):
            return None
        event_id, season, episode = (_positive_int(node.get(key)) for key in ("id", "season_number", "episode_number"))
        air_date = _date_from_iso_value(node.get("air_date"))
        if not event_id or not season or not episode or air_date is None or air_date < timezone.localdate():
            return None
        return {
            "source_event_id": f"tv-episode:{event_id}",
            "kind": ReleaseEvent.Kind.EPISODE,
            "season_number": season,
            "episode_number": episode,
            "label": str(node.get("name") or "").strip()[:160],
            **date_only_fields(air_date),
        }
    return None


def next_release_from_definition(definition: ReleaseDefinition) -> dict[str, Any]:
    return {
        "season_number": definition["season_number"],
        "episode_number": definition["episode_number"],
        "precision": definition["precision"],
        "airs_at": definition["airs_at"],
        "release_date": definition["release_date"],
    }


@transaction.atomic
def store_detail_next_episode(media: MediaItem, detail: dict[str, Any]) -> None:
    """Store the next episode from the details a new work was added with, until the worker syncs its schedule.

    A work whose schedule was synced recently keeps what the sync stored, which is newer than cached details.
    The work stays due, so the worker still fetches its whole schedule first.
    """
    definition = next_episode_definition(media.primary_provider, media.media_type, detail)
    if definition is None or not awaits_schedule(media):
        return
    source = media.primary_provider
    source_event_id = definition["source_event_id"]
    values = {key: value for key, value in definition.items() if key != "source_event_id"}
    ReleaseEvent.objects.update_or_create(
        source=source, source_event_id=source_event_id, defaults={"media": media, **values},
    )
