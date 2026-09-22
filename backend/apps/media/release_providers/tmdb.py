from __future__ import annotations

from typing import Any

import httpx
from django.utils import timezone

from apps.providers.http_client import client
from apps.providers.models import ProviderConfig

from ..models import MediaItem
from ..release_schedule.normalizers import iso_date, positive_int, tmdb_movie_snapshot, tmdb_tv_snapshot
from ..release_store import persist_release_snapshot
from ..release_types import TMDB_SOURCE, ReleaseScheduleError, ReleaseScheduleSnapshot, ReleaseSyncResult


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
    region = _locale_region(locale)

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
                snapshot = (
                    tmdb_movie_snapshot(item, detail, refreshed_at, region=region)
                    if item.media_type == MediaItem.MediaType.MOVIE
                    else _tmdb_tv_snapshot(http, item, detail, refreshed_at, locale, auth_params, headers)
                )
                saved, removed = persist_release_snapshot(item, snapshot)
                event_count += saved
                removed_event_count += removed
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("TMDB 공개 일정을 불러오지 못했습니다") from exc

    return ReleaseSyncResult(len(items), event_count, removed_event_count, refreshed_at)


def _tmdb_tv_snapshot(
    http: httpx.Client,
    item: MediaItem,
    detail: dict[str, Any],
    refreshed_at,
    locale: str,
    auth_params: dict[str, Any],
    headers: dict[str, str],
) -> ReleaseScheduleSnapshot:
    next_episode = detail.get("next_episode_to_air") if isinstance(detail.get("next_episode_to_air"), dict) else {}
    season_number = positive_int(next_episode.get("season_number"))
    if season_number is None:
        future_seasons = []
        today = timezone.localdate(refreshed_at)
        for season in detail.get("seasons", []):
            if not isinstance(season, dict):
                continue
            candidate_number = positive_int(season.get("season_number"))
            candidate_date = iso_date(season.get("air_date"))
            if candidate_number and candidate_date and candidate_date >= today:
                future_seasons.append((candidate_date, candidate_number))
        if future_seasons:
            season_number = min(future_seasons)[1]
    if season_number is None:
        return tmdb_tv_snapshot(item, detail, None, refreshed_at)

    response = http.get(
        f"https://api.themoviedb.org/3/tv/{item.primary_provider_id}/season/{season_number}",
        params={**auth_params, "language": locale},
        headers=headers,
    )
    response.raise_for_status()
    season_detail = response.json()
    if not isinstance(season_detail, dict):
        raise ValueError("Invalid TMDB season response")
    structure = {
        "selected_group": str(season_number),
        "items": season_detail.get("episodes") if isinstance(season_detail.get("episodes"), list) else [],
    }
    return tmdb_tv_snapshot(item, detail, structure, refreshed_at)


def _locale_region(locale: str) -> str:
    parts = locale.replace("_", "-").split("-")
    return parts[-1].upper() if len(parts) > 1 and len(parts[-1]) == 2 else "US"
