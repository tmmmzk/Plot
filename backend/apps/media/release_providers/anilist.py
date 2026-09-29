from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

import httpx
from django.db import transaction
from django.utils import timezone

from apps.providers.http_client import client
from apps.providers.models import ProviderConfig
from ..models import MediaItem, ReleaseEvent
from ..release_store import _mark_schedule_refreshed
from ..release_types import ANILIST_SOURCE, ReleaseScheduleError, ReleaseSyncResult

ANILIST_BATCH_SIZE = 50
ANILIST_MAX_AIRING_PAGES = 20
ANILIST_AIRING_QUERY = """
query ($ids: [Int], $airingPage: Int!) {
  Page(page: 1, perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id
      episodes
      airingSchedule(page: $airingPage, perPage: 50) {
        pageInfo { hasNextPage }
        nodes { id episode airingAt }
      }
    }
  }
}
"""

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

            existing_events = list(
                ReleaseEvent.objects.filter(
                    media=item,
                    source=ANILIST_SOURCE,
                    kind=ReleaseEvent.Kind.EPISODE,
                    season_number__isnull=True,
                ).order_by("-updated_at", "-id")
            )
            valid_episodes = set(schedule_by_episode)
            stale_ids = [
                event.id
                for event in existing_events
                if event.episode_number not in valid_episodes and event.airs_at >= refreshed_at
            ]
            if stale_ids:
                ReleaseEvent.objects.filter(id__in=stale_ids).delete()
                removed_event_count += len(stale_ids)

            events_by_episode: dict[int, list[ReleaseEvent]] = defaultdict(list)
            for existing_event in existing_events:
                if existing_event.id not in stale_ids:
                    events_by_episode[existing_event.episode_number].append(existing_event)

            for episode, node in schedule_by_episode.items():
                source_event_id = str(node["source_event_id"])
                candidates = events_by_episode.get(episode, [])
                event = next(
                    (candidate for candidate in candidates if candidate.source_event_id == source_event_id),
                    candidates[0] if candidates else None,
                )
                if event is None:
                    event = ReleaseEvent.objects.create(
                        media=item,
                        source=ANILIST_SOURCE,
                        source_event_id=source_event_id,
                        kind=ReleaseEvent.Kind.EPISODE,
                        season_number=None,
                        episode_number=episode,
                        label="",
                        precision=ReleaseEvent.Precision.DATETIME,
                        airs_at=datetime.fromtimestamp(node["airing_at"], tz=UTC),
                        release_date=None,
                    )
                else:
                    duplicate_ids = [candidate.id for candidate in candidates if candidate.id != event.id]
                    if duplicate_ids:
                        ReleaseEvent.objects.filter(id__in=duplicate_ids).delete()
                        removed_event_count += len(duplicate_ids)
                    new_airtime = datetime.fromtimestamp(node["airing_at"], tz=UTC)
                    if (event.source_event_id, event.label, event.precision, event.airs_at, event.release_date) != (
                        source_event_id, "", ReleaseEvent.Precision.DATETIME, new_airtime, None,
                    ):
                        event.source_event_id = source_event_id
                        event.label = ""
                        event.precision = ReleaseEvent.Precision.DATETIME
                        event.airs_at = new_airtime
                        event.release_date = None
                        event.save(update_fields=[
                            "source_event_id", "label", "precision", "airs_at", "release_date", "updated_at",
                        ])
                event_count += 1
            _mark_schedule_refreshed(item, ANILIST_SOURCE, refreshed_at)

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
        raise ReleaseScheduleError("AniList 제공자가 비활성화되어 있습니다", blocked_sources={ANILIST_SOURCE})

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
