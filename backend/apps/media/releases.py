from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Callable

import httpx
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.providers.adapters.igdb import fetch_igdb_token
from apps.providers.http_client import client
from apps.providers.models import ProviderConfig
from apps.providers.normalization import normalize_metadata
from apps.providers.types import ProviderSearchError

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry

ANILIST_SOURCE = "anilist"
TMDB_SOURCE = "tmdb"
IGDB_SOURCE = "igdb"
METADATA_SOURCE = "metadata"
CALENDAR_MEDIA_TYPES = {
    MediaItem.MediaType.MOVIE,
    MediaItem.MediaType.TV,
    MediaItem.MediaType.ANIME,
    MediaItem.MediaType.MANGA,
    MediaItem.MediaType.GAME,
    MediaItem.MediaType.BOOK,
}
ANILIST_BATCH_SIZE = 50
ANILIST_MAX_AIRING_PAGES = 20
INACTIVE_CALENDAR_STATUSES = {
    TrackingEntry.Status.PAUSED,
    TrackingEntry.Status.DROPPED,
}
DATE_ONLY_HOUR = 9
EXACT_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")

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


def _normalized_metadata(media: MediaItem) -> dict[str, Any]:
    metadata = media.metadata if isinstance(media.metadata, dict) else {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    return normalize_metadata(media.primary_provider, media.media_type, raw, normalized)


def _exact_release_date(media: MediaItem) -> date | None:
    value = str(_normalized_metadata(media).get("release_date") or "").strip()
    if not EXACT_DATE.fullmatch(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def schedule_source_for_media(media: MediaItem) -> str | None:
    if media.primary_provider == ANILIST_SOURCE and media.media_type == MediaItem.MediaType.ANIME:
        return ANILIST_SOURCE
    if media.primary_provider == TMDB_SOURCE and media.media_type in {
        MediaItem.MediaType.MOVIE,
        MediaItem.MediaType.TV,
    }:
        return TMDB_SOURCE
    if media.primary_provider == IGDB_SOURCE and media.media_type == MediaItem.MediaType.GAME:
        return IGDB_SOURCE
    if media.media_type in CALENDAR_MEDIA_TYPES and _exact_release_date(media) is not None:
        return media.primary_provider or METADATA_SOURCE
    return None


def _schedule_adapter_for_media(media: MediaItem) -> str | None:
    if media.primary_provider == ANILIST_SOURCE and media.media_type == MediaItem.MediaType.ANIME:
        return ANILIST_SOURCE
    if media.primary_provider == TMDB_SOURCE and media.media_type in {
        MediaItem.MediaType.MOVIE,
        MediaItem.MediaType.TV,
    }:
        return TMDB_SOURCE
    if media.primary_provider == IGDB_SOURCE and media.media_type == MediaItem.MediaType.GAME:
        return IGDB_SOURCE
    if media.media_type in CALENDAR_MEDIA_TYPES and _exact_release_date(media) is not None:
        return METADATA_SOURCE
    return None


def latest_calendar_entries(user) -> dict[int, TrackingEntry]:
    """Return the user's latest eligible tracking entry for each schedulable work."""
    entries = (
        TrackingEntry.objects.filter(user=user, season_number__isnull=True)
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
        and schedule_source_for_media(entry.media) is not None
    }


def release_schedule_freshness(entries: dict[int, TrackingEntry]) -> tuple[bool, datetime | None]:
    if not entries:
        return False, None
    refresh_seconds = max(int(getattr(settings, "PLOT_RELEASE_CALENDAR_REFRESH_SECONDS", 86_400)), 60)
    cutoff = timezone.now() - timedelta(seconds=refresh_seconds)
    expected = {
        (media_id, schedule_source_for_media(entry.media))
        for media_id, entry in entries.items()
    }
    syncs = ReleaseScheduleSync.objects.filter(media_id__in=entries)
    refreshed_by_source = {(sync.media_id, sync.source): sync.refreshed_at for sync in syncs}
    refreshed_values = [refreshed_by_source[key] for key in expected if key in refreshed_by_source]
    stale = any(
        source is None
        or refreshed_by_source.get((media_id, source), datetime.min.replace(tzinfo=UTC)) < cutoff
        for media_id, source in expected
    )
    return stale, max(refreshed_values) if refreshed_values else None


def refresh_release_events_for_user(user) -> ReleaseSyncResult:
    entries = latest_calendar_entries(user)
    media = [entry.media for entry in entries.values()]
    return sync_release_events(media)


def sync_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    unique_media = {item.id: item for item in media if item.id and _schedule_adapter_for_media(item)}
    grouped: dict[str, list[MediaItem]] = defaultdict(list)
    for item in unique_media.values():
        grouped[_schedule_adapter_for_media(item) or METADATA_SOURCE].append(item)

    refreshed_at = timezone.now()
    event_count = 0
    removed_event_count = 0
    errors: list[str] = []

    adapters: list[tuple[str, Callable[[list[MediaItem]], ReleaseSyncResult]]] = [
        (ANILIST_SOURCE, sync_anilist_release_events),
        (TMDB_SOURCE, sync_tmdb_release_events),
        (IGDB_SOURCE, sync_igdb_release_events),
    ]
    for source, adapter in adapters:
        items = grouped.get(source, [])
        if not items:
            continue
        try:
            result = adapter(items)
        except ReleaseScheduleError as exc:
            errors.append(str(exc))
            continue
        refreshed_at = max(refreshed_at, result.refreshed_at)
        event_count += result.event_count
        removed_event_count += result.removed_event_count

    metadata_items = grouped.get(METADATA_SOURCE, [])
    if metadata_items:
        result = sync_metadata_release_events(metadata_items)
        refreshed_at = max(refreshed_at, result.refreshed_at)
        event_count += result.event_count
        removed_event_count += result.removed_event_count

    if errors:
        raise ReleaseScheduleError(" · ".join(dict.fromkeys(errors)))
    return ReleaseSyncResult(
        media_count=len(unique_media),
        event_count=event_count,
        removed_event_count=removed_event_count,
        refreshed_at=refreshed_at,
    )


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
                    )
                else:
                    duplicate_ids = [candidate.id for candidate in candidates if candidate.id != event.id]
                    if duplicate_ids:
                        ReleaseEvent.objects.filter(id__in=duplicate_ids).delete()
                        removed_event_count += len(duplicate_ids)
                    event.source_event_id = source_event_id
                    event.label = ""
                    event.precision = ReleaseEvent.Precision.DATETIME
                    event.airs_at = datetime.fromtimestamp(node["airing_at"], tz=UTC)
                    event.save(update_fields=["source_event_id", "label", "precision", "airs_at", "updated_at"])
                event_count += 1
            _mark_schedule_refreshed(item, ANILIST_SOURCE, refreshed_at)

    return ReleaseSyncResult(
        media_count=len(unique_media),
        event_count=event_count,
        removed_event_count=removed_event_count,
        refreshed_at=refreshed_at,
    )


def sync_tmdb_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    items = [
        item
        for item in media
        if item.primary_provider == TMDB_SOURCE
        and item.media_type in {MediaItem.MediaType.MOVIE, MediaItem.MediaType.TV}
        and item.primary_provider_id.isdigit()
    ]
    refreshed_at = timezone.now()
    if not items:
        return ReleaseSyncResult(0, 0, 0, refreshed_at)

    provider = ProviderConfig.objects.filter(provider_key=TMDB_SOURCE, enabled=True).first()
    if provider is None:
        raise ReleaseScheduleError("TMDB 제공자가 비활성화되어 있습니다")
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key")
    access_token = credentials.get("access_token") or credentials.get("bearer_token")
    if not api_key and not access_token:
        raise ReleaseScheduleError("TMDB 인증 정보가 필요합니다")
    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    auth_params = {"api_key": api_key} if api_key else {}
    locale = str(provider.settings.get("locale", "ko-KR"))

    event_count = 0
    removed_event_count = 0
    try:
        with client(provider) as http:
            for item in items:
                params = {**auth_params, "language": locale}
                if item.media_type == MediaItem.MediaType.MOVIE:
                    params["append_to_response"] = "release_dates"
                response = http.get(
                    f"https://api.themoviedb.org/3/{item.media_type}/{item.primary_provider_id}",
                    params=params,
                    headers=headers,
                )
                response.raise_for_status()
                detail = response.json()
                if not isinstance(detail, dict):
                    raise ValueError("Invalid TMDB detail response")
                if item.media_type == MediaItem.MediaType.MOVIE:
                    definitions = _tmdb_movie_events(item, detail, locale)
                else:
                    definitions = _tmdb_tv_events(http, item, detail, locale, auth_params, headers)

                with transaction.atomic():
                    valid_source_ids = [str(definition["source_event_id"]) for definition in definitions]
                    for definition in definitions:
                        source_event_id = str(definition["source_event_id"])
                        ReleaseEvent.objects.update_or_create(
                            source=TMDB_SOURCE,
                            source_event_id=source_event_id,
                            defaults={
                                "media": item,
                                **{key: value for key, value in definition.items() if key != "source_event_id"},
                            },
                        )
                        event_count += 1
                    removed_event_count += _remove_stale_future_events(
                        item,
                        TMDB_SOURCE,
                        valid_source_ids,
                        refreshed_at,
                    )
                    _mark_schedule_refreshed(item, TMDB_SOURCE, refreshed_at)
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("TMDB 공개 일정을 불러오지 못했습니다") from exc

    return ReleaseSyncResult(len(items), event_count, removed_event_count, refreshed_at)


def _tmdb_movie_events(item: MediaItem, detail: dict[str, Any], locale: str) -> list[dict[str, Any]]:
    region = _locale_region(locale)
    release_results = (detail.get("release_dates") or {}).get("results")
    country_releases: list[dict[str, Any]] = []
    if isinstance(release_results, list):
        country = next(
            (
                result
                for result in release_results
                if isinstance(result, dict) and str(result.get("iso_3166_1") or "").upper() == region
            ),
            None,
        )
        if isinstance(country, dict) and isinstance(country.get("release_dates"), list):
            country_releases = [value for value in country["release_dates"] if isinstance(value, dict)]

    type_priority = (3, 2, 4, 5, 6, 1)
    parsed_candidates: list[tuple[int, date]] = []
    for release in country_releases:
        release_date = _date_from_iso_value(release.get("release_date"))
        release_type = _positive_int(release.get("type"))
        if release_date is not None and release_type is not None:
            parsed_candidates.append((release_type, release_date))

    today = timezone.localdate()
    selected: tuple[int, date] | None = None
    for release_type in type_priority:
        dates = sorted(value for kind, value in parsed_candidates if kind == release_type and value >= today)
        if dates:
            selected = (release_type, dates[0])
            break
    if selected is None:
        for release_type in type_priority:
            dates = sorted(value for kind, value in parsed_candidates if kind == release_type)
            if dates:
                selected = (release_type, dates[0])
                break

    if selected is None:
        fallback = _date_from_iso_value(detail.get("release_date"))
        if fallback is None:
            return []
        selected = (0, fallback)

    release_type, release_date = selected
    release_labels = {
        1: "프리미어",
        2: "제한 상영",
        3: "극장 개봉",
        4: "디지털 공개",
        5: "패키지 출시",
        6: "TV 공개",
    }
    label = release_labels.get(release_type, "개봉")
    if country_releases:
        label = f"{'한국' if region == 'KR' else region} {label}"
    return [
        {
            "source_event_id": f"movie:{item.primary_provider_id}:release",
            "kind": ReleaseEvent.Kind.RELEASE,
            "season_number": None,
            "episode_number": None,
            "label": label,
            "precision": ReleaseEvent.Precision.DATE,
            "airs_at": _date_only_datetime(release_date),
        }
    ]


def _tmdb_tv_events(
    http: httpx.Client,
    item: MediaItem,
    detail: dict[str, Any],
    locale: str,
    auth_params: dict[str, Any],
    headers: dict[str, str],
) -> list[dict[str, Any]]:
    next_episode = detail.get("next_episode_to_air") if isinstance(detail.get("next_episode_to_air"), dict) else {}
    season_number = _positive_int(next_episode.get("season_number"))
    if season_number is None:
        future_seasons = []
        today = timezone.localdate()
        for season in detail.get("seasons", []):
            if not isinstance(season, dict):
                continue
            candidate_number = _positive_int(season.get("season_number"))
            candidate_date = _date_from_iso_value(season.get("air_date"))
            if candidate_number and candidate_date and candidate_date >= today:
                future_seasons.append((candidate_date, candidate_number))
        if future_seasons:
            season_number = min(future_seasons)[1]
    if season_number is None:
        return []

    response = http.get(
        f"https://api.themoviedb.org/3/tv/{item.primary_provider_id}/season/{season_number}",
        params={**auth_params, "language": locale},
        headers=headers,
    )
    response.raise_for_status()
    season_detail = response.json()
    if not isinstance(season_detail, dict):
        raise ValueError("Invalid TMDB season response")
    definitions = []
    for episode in season_detail.get("episodes", []):
        if not isinstance(episode, dict):
            continue
        air_date = _date_from_iso_value(episode.get("air_date"))
        episode_number = _positive_int(episode.get("episode_number"))
        episode_season = _positive_int(episode.get("season_number")) or season_number
        if air_date is None or episode_number is None:
            continue
        episode_id = _positive_int(episode.get("id"))
        stable_id = str(episode_id or f"{item.primary_provider_id}:s{episode_season}:e{episode_number}")
        name = str(episode.get("name") or "").strip()
        definitions.append(
            {
                "source_event_id": f"tv-episode:{stable_id}",
                "kind": ReleaseEvent.Kind.EPISODE,
                "season_number": episode_season,
                "episode_number": episode_number,
                "label": name[:160],
                "precision": ReleaseEvent.Precision.DATE,
                "airs_at": _date_only_datetime(air_date),
            }
        )
    return definitions


def sync_igdb_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    items_by_provider_id = {
        int(item.primary_provider_id): item
        for item in media
        if item.primary_provider == IGDB_SOURCE
        and item.media_type == MediaItem.MediaType.GAME
        and item.primary_provider_id.isdigit()
    }
    refreshed_at = timezone.now()
    if not items_by_provider_id:
        return ReleaseSyncResult(0, 0, 0, refreshed_at)

    provider = ProviderConfig.objects.filter(provider_key=IGDB_SOURCE, enabled=True).first()
    if provider is None:
        raise ReleaseScheduleError("IGDB 제공자가 비활성화되어 있습니다")
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ReleaseScheduleError("IGDB Client ID가 필요합니다")
    if not access_token:
        client_secret = credentials.get("client_secret")
        if not client_secret:
            raise ReleaseScheduleError("IGDB 인증 정보가 필요합니다")
        try:
            access_token = fetch_igdb_token(provider, client_id, client_secret)
        except (ProviderSearchError, httpx.HTTPError) as exc:
            raise ReleaseScheduleError("IGDB 인증에 실패했습니다") from exc

    headers = {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    provider_ids = ",".join(str(value) for value in sorted(items_by_provider_id))
    cutoff = int((refreshed_at - timedelta(days=370)).timestamp())
    body = (
        "fields id,game,date,d,m,y,human,date_format,platform.name,release_region.region,status.name; "
        f"where game = ({provider_ids}) & date >= {cutoff}; "
        "sort date asc; limit 500;"
    )
    try:
        with client(provider) as http:
            response = http.post("https://api.igdb.com/v4/release_dates", content=body, headers=headers)
            response.raise_for_status()
            rows = response.json()
            if not isinstance(rows, list):
                raise ValueError("Invalid IGDB release date response")
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("IGDB 출시 일정을 불러오지 못했습니다") from exc

    grouped: dict[tuple[int, date], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        if not isinstance(row, dict) or not _is_exact_igdb_date(row):
            continue
        game_id = _reference_id(row.get("game"))
        timestamp = _positive_int(row.get("date"))
        status = row.get("status") if isinstance(row.get("status"), dict) else {}
        if str(status.get("name") or "").casefold() in {"cancelled", "canceled"}:
            continue
        if game_id not in items_by_provider_id or timestamp is None:
            continue
        release_date = datetime.fromtimestamp(timestamp, tz=UTC).date()
        grouped[(game_id, release_date)].append(row)

    event_count = 0
    removed_event_count = 0
    with transaction.atomic():
        for provider_id, item in items_by_provider_id.items():
            valid_source_ids = []
            for (game_id, release_date), release_rows in grouped.items():
                if game_id != provider_id:
                    continue
                source_event_id = f"game:{provider_id}:{release_date.isoformat()}"
                valid_source_ids.append(source_event_id)
                platforms = sorted(
                    {
                        str((row.get("platform") or {}).get("name") or "").strip()
                        for row in release_rows
                        if isinstance(row.get("platform"), dict)
                        and str((row.get("platform") or {}).get("name") or "").strip()
                    }
                )
                label = "출시"
                if platforms:
                    visible = ", ".join(platforms[:3])
                    label = f"출시 · {visible}{' 외' if len(platforms) > 3 else ''}"
                ReleaseEvent.objects.update_or_create(
                    source=IGDB_SOURCE,
                    source_event_id=source_event_id,
                    defaults={
                        "media": item,
                        "kind": ReleaseEvent.Kind.RELEASE,
                        "season_number": None,
                        "episode_number": None,
                        "label": label[:160],
                        "precision": ReleaseEvent.Precision.DATE,
                        "airs_at": _date_only_datetime(release_date),
                    },
                )
                event_count += 1
            removed_event_count += _remove_stale_future_events(
                item,
                IGDB_SOURCE,
                valid_source_ids,
                refreshed_at,
            )
            _mark_schedule_refreshed(item, IGDB_SOURCE, refreshed_at)

    return ReleaseSyncResult(len(items_by_provider_id), event_count, removed_event_count, refreshed_at)


def sync_metadata_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    refreshed_at = timezone.now()
    event_count = 0
    removed_event_count = 0
    label_by_type = {
        MediaItem.MediaType.MOVIE: "개봉",
        MediaItem.MediaType.TV: "공개",
        MediaItem.MediaType.ANIME: "방영 시작",
        MediaItem.MediaType.MANGA: "출간",
        MediaItem.MediaType.GAME: "출시",
        MediaItem.MediaType.BOOK: "출간",
    }
    unique_media = {
        item.id: item
        for item in media
        if item.id and item.media_type in CALENDAR_MEDIA_TYPES
    }
    with transaction.atomic():
        for item in unique_media.values():
            source = item.primary_provider or METADATA_SOURCE
            release_date = _exact_release_date(item)
            valid_source_ids = []
            if release_date is not None:
                source_event_id = f"release:{item.id}"
                valid_source_ids.append(source_event_id)
                ReleaseEvent.objects.update_or_create(
                    source=source,
                    source_event_id=source_event_id,
                    defaults={
                        "media": item,
                        "kind": ReleaseEvent.Kind.RELEASE,
                        "season_number": None,
                        "episode_number": None,
                        "label": label_by_type.get(item.media_type, "공개"),
                        "precision": ReleaseEvent.Precision.DATE,
                        "airs_at": _date_only_datetime(release_date),
                    },
                )
                event_count += 1
            removed_event_count += _remove_stale_future_events(
                item,
                source,
                valid_source_ids,
                refreshed_at,
            )
            _mark_schedule_refreshed(item, source, refreshed_at)
    return ReleaseSyncResult(len(unique_media), event_count, removed_event_count, refreshed_at)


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


def _remove_stale_future_events(
    media: MediaItem,
    source: str,
    valid_source_ids: list[str],
    refreshed_at: datetime,
) -> int:
    stale = ReleaseEvent.objects.filter(media=media, source=source, airs_at__gte=refreshed_at)
    if valid_source_ids:
        stale = stale.exclude(source_event_id__in=valid_source_ids)
    count = stale.count()
    if count:
        stale.delete()
    return count


def _mark_schedule_refreshed(media: MediaItem, source: str, refreshed_at: datetime) -> None:
    ReleaseScheduleSync.objects.update_or_create(
        media=media,
        source=source,
        defaults={"refreshed_at": refreshed_at},
    )


def _date_only_datetime(value: date) -> datetime:
    return timezone.make_aware(
        datetime.combine(value, time(hour=DATE_ONLY_HOUR)),
        timezone.get_default_timezone(),
    )


def _date_from_iso_value(value: Any) -> date | None:
    text = str(value or "").strip()
    match = re.match(r"^(\d{4}-\d{2}-\d{2})", text)
    if not match:
        return None
    try:
        return date.fromisoformat(match.group(1))
    except ValueError:
        return None


def _locale_region(locale: str) -> str:
    parts = locale.replace("_", "-").split("-")
    return parts[-1].upper() if len(parts) > 1 and len(parts[-1]) == 2 else "US"


def _positive_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _reference_id(value: Any) -> int | None:
    return _positive_int(value.get("id")) if isinstance(value, dict) else _positive_int(value)


def _is_exact_igdb_date(value: dict[str, Any]) -> bool:
    if _positive_int(value.get("d")) is not None:
        return True
    try:
        return int(value.get("date_format")) == 0
    except (TypeError, ValueError):
        return False
