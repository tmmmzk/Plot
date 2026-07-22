from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.providers.models import ProviderConfig
from apps.providers.search import client

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry

ANILIST_SOURCE = "anilist"
ANILIST_BATCH_SIZE = 50
ANILIST_MAX_AIRING_PAGES = 20
INACTIVE_CALENDAR_STATUSES = {
    TrackingEntry.Status.PAUSED,
    TrackingEntry.Status.DROPPED,
}

ANILIST_AIRING_QUERY = """
query ($ids: [Int], $airingPage: Int!) {
  Page(page: 1, perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id
      episodes
      airingSchedule(page: $airingPage, perPage: 50) {
        pageInfo {
          hasNextPage
        }
        nodes {
          id
          episode
          airingAt
        }
      }
    }
  }
}
"""


class ReleaseScheduleError(Exception):
    pass


@dataclass(frozen=True)
class ReleaseSyncResult:
    media_count: int
    event_count: int
    removed_event_count: int
    refreshed_at: datetime


def latest_calendar_entries(user) -> dict[int, TrackingEntry]:
    """Return the user's latest eligible AniList tracking for each anime."""
    entries = (
        TrackingEntry.objects.filter(
            user=user,
            season_number__isnull=True,
            media__media_type=MediaItem.MediaType.ANIME,
            media__primary_provider=ANILIST_SOURCE,
        )
        .select_related("media")
        .order_by("media_id", "-playthrough", "-id")
    )
    latest: dict[int, TrackingEntry] = {}
    for entry in entries:
        latest.setdefault(entry.media_id, entry)
    return {
        media_id: entry
        for media_id, entry in latest.items()
        if entry.status not in INACTIVE_CALENDAR_STATUSES
    }


def release_schedule_freshness(entries: dict[int, TrackingEntry]) -> tuple[bool, datetime | None]:
    if not entries:
        return False, None
    refresh_seconds = max(int(getattr(settings, "PLOT_RELEASE_CALENDAR_REFRESH_SECONDS", 86_400)), 60)
    cutoff = timezone.now() - timedelta(seconds=refresh_seconds)
    refreshed_by_media = {
        sync.media_id: sync.refreshed_at
        for sync in ReleaseScheduleSync.objects.filter(
            media_id__in=entries,
            source=ANILIST_SOURCE,
        )
    }
    refreshed_values = list(refreshed_by_media.values())
    stale = any(refreshed_by_media.get(media_id, datetime.min.replace(tzinfo=UTC)) < cutoff for media_id in entries)
    return stale, max(refreshed_values) if refreshed_values else None


def refresh_release_events_for_user(user) -> ReleaseSyncResult:
    entries = latest_calendar_entries(user)
    media = [entry.media for entry in entries.values()]
    return sync_anilist_release_events(media)


def sync_anilist_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    unique_media: dict[int, MediaItem] = {}
    provider_ids: dict[int, MediaItem] = {}
    for item in media:
        if item.media_type != MediaItem.MediaType.ANIME or item.primary_provider != ANILIST_SOURCE:
            continue
        try:
            provider_id = int(item.primary_provider_id)
        except (TypeError, ValueError):
            continue
        if provider_id < 1:
            continue
        unique_media[item.id] = item
        provider_ids[provider_id] = item

    refreshed_at = timezone.now()
    if not provider_ids:
        return ReleaseSyncResult(0, 0, 0, refreshed_at)

    schedules: dict[int, dict[str, Any]] = {}
    provider_id_list = list(provider_ids)
    for offset in range(0, len(provider_id_list), ANILIST_BATCH_SIZE):
        batch = provider_id_list[offset : offset + ANILIST_BATCH_SIZE]
        schedules.update(fetch_anilist_airing_schedules(batch))

    event_count = 0
    removed_event_count = 0
    with transaction.atomic():
        for provider_id, item in provider_ids.items():
            media_schedule = schedules.get(provider_id, {"episodes": None, "nodes": []})
            total_episodes = _positive_int(media_schedule.get("episodes"))
            schedule_by_episode: dict[int, dict[str, int]] = {}
            for node in media_schedule.get("nodes", []):
                if not isinstance(node, dict):
                    continue
                episode = _positive_int(node.get("episode"))
                airing_at = _positive_int(node.get("airingAt"))
                source_event_id = _positive_int(node.get("id"))
                if not episode or not airing_at or not source_event_id:
                    continue
                if total_episodes and episode > total_episodes:
                    continue
                schedule_by_episode[episode] = {
                    "airing_at": airing_at,
                    "source_event_id": source_event_id,
                }

            for episode, node in schedule_by_episode.items():
                ReleaseEvent.objects.update_or_create(
                    media=item,
                    source=ANILIST_SOURCE,
                    episode_number=episode,
                    defaults={
                        "source_event_id": str(node["source_event_id"]),
                        "airs_at": datetime.fromtimestamp(node["airing_at"], tz=UTC),
                    },
                )
                event_count += 1

            future_events = ReleaseEvent.objects.filter(
                media=item,
                source=ANILIST_SOURCE,
                airs_at__gte=refreshed_at,
            )
            valid_episodes = list(schedule_by_episode)
            if valid_episodes:
                future_events = future_events.exclude(episode_number__in=valid_episodes)
            removed_event_count += future_events.delete()[0]
            ReleaseScheduleSync.objects.update_or_create(
                media=item,
                source=ANILIST_SOURCE,
                defaults={"refreshed_at": refreshed_at},
            )

    return ReleaseSyncResult(
        media_count=len(unique_media),
        event_count=event_count,
        removed_event_count=removed_event_count,
        refreshed_at=refreshed_at,
    )


def fetch_anilist_airing_schedules(provider_ids: list[int]) -> dict[int, dict[str, Any]]:
    if not provider_ids:
        return {}
    provider = ProviderConfig.objects.filter(provider_key=ANILIST_SOURCE, enabled=True).first()
    if provider is None:
        raise ReleaseScheduleError("AniList 제공자가 비활성화되어 있습니다")

    schedules = {provider_id: {"episodes": None, "nodes": []} for provider_id in provider_ids}
    airing_page = 1
    try:
        with client(provider) as http:
            while airing_page <= ANILIST_MAX_AIRING_PAGES:
                response = http.post(
                    "https://graphql.anilist.co",
                    json={
                        "query": ANILIST_AIRING_QUERY,
                        "variables": {"ids": provider_ids, "airingPage": airing_page},
                    },
                )
                response.raise_for_status()
                payload = response.json()
                errors = payload.get("errors") if isinstance(payload, dict) else None
                if errors:
                    first_error = errors[0] if isinstance(errors, list) and errors else {}
                    message = first_error.get("message") if isinstance(first_error, dict) else ""
                    raise ReleaseScheduleError(str(message or "AniList 방영 일정을 불러오지 못했습니다"))

                page = (payload.get("data") or {}).get("Page") if isinstance(payload, dict) else None
                media_nodes = page.get("media") if isinstance(page, dict) else None
                if not isinstance(media_nodes, list):
                    raise ReleaseScheduleError("AniList 방영 일정 응답이 올바르지 않습니다")

                has_next_page = False
                for media_node in media_nodes:
                    if not isinstance(media_node, dict):
                        continue
                    provider_id = _positive_int(media_node.get("id"))
                    if provider_id not in schedules:
                        continue
                    schedules[provider_id]["episodes"] = media_node.get("episodes")
                    airing_schedule = media_node.get("airingSchedule")
                    if not isinstance(airing_schedule, dict):
                        continue
                    nodes = airing_schedule.get("nodes")
                    if isinstance(nodes, list):
                        schedules[provider_id]["nodes"].extend(nodes)
                    page_info = airing_schedule.get("pageInfo")
                    has_next_page = has_next_page or bool(
                        isinstance(page_info, dict) and page_info.get("hasNextPage")
                    )

                if not has_next_page:
                    return schedules
                airing_page += 1
    except ReleaseScheduleError:
        raise
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("AniList 방영 일정을 불러오지 못했습니다") from exc

    raise ReleaseScheduleError("AniList 방영 일정 페이지가 너무 많습니다")


def _positive_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None
