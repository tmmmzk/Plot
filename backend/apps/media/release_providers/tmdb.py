from __future__ import annotations

import re
from datetime import date
from typing import Any

import httpx
from django.utils import timezone

from apps.providers.http_client import client
from apps.providers.models import ProviderConfig
from ..models import MediaItem, ReleaseEvent
from ..release_dates import _date_only_datetime
from ..release_store import persist_release_definitions
from ..release_types import ReleaseDefinition, TMDB_SOURCE, ReleaseScheduleError, ReleaseSyncResult

class _RejectedCredentials(Exception):
    pass


def _raise_for_tmdb_status(response: httpx.Response) -> None:
    if response.status_code in {401, 403}:
        raise _RejectedCredentials
    response.raise_for_status()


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
        raise ReleaseScheduleError("TMDB 제공자가 비활성화되어 있습니다", blocked_sources={TMDB_SOURCE})
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key")
    access_token = credentials.get("access_token") or credentials.get("bearer_token")
    if not api_key and not access_token:
        raise ReleaseScheduleError("TMDB 인증 정보가 필요합니다", blocked_sources={TMDB_SOURCE})
    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    auth_params = {"api_key": api_key} if api_key else {}
    locale = str(provider.settings.get("locale", "ko-KR"))

    event_count = 0
    removed_event_count = 0
    last_error = None
    failed: list[int] = []
    try:
        with client(provider) as http:
            for item in items:
                try:
                    params = {**auth_params, "language": locale}
                    if item.media_type == MediaItem.MediaType.MOVIE:
                        params["append_to_response"] = "release_dates"
                    response = http.get(
                        f"https://api.themoviedb.org/3/{item.media_type}/{item.primary_provider_id}",
                        params=params,
                        headers=headers,
                    )
                    _raise_for_tmdb_status(response)
                    detail = response.json()
                    if not isinstance(detail, dict):
                        raise ValueError("Invalid TMDB detail response")
                    if item.media_type == MediaItem.MediaType.MOVIE:
                        definitions = _tmdb_movie_events(item, detail, locale)
                    else:
                        definitions = _tmdb_tv_events(http, item, detail, locale, auth_params, headers)

                    saved, removed = persist_release_definitions(item, TMDB_SOURCE, definitions, refreshed_at)
                    event_count += saved
                    removed_event_count += removed
                except _RejectedCredentials:
                    # Every remaining work would be rejected the same way, so stop asking.
                    raise ReleaseScheduleError(
                        "TMDB 인증 정보가 올바르지 않습니다", blocked_sources={TMDB_SOURCE}, failed_media_ids=failed,
                    ) from None
                except (httpx.HTTPError, ValueError, TypeError) as exc:
                    # Keep successful works fresh and leave failed works available for retry.
                    last_error = exc
                    failed.append(item.id)
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("TMDB 공개 일정을 불러오지 못했습니다") from exc

    if last_error is not None:
        raise ReleaseScheduleError("일부 TMDB 공개 일정을 불러오지 못했습니다", failed_media_ids=failed) from last_error

    return ReleaseSyncResult(len(items), event_count, removed_event_count, refreshed_at)


def _tmdb_movie_events(item: MediaItem, detail: dict[str, Any], locale: str) -> list[ReleaseDefinition]:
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
) -> list[ReleaseDefinition]:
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
    _raise_for_tmdb_status(response)
    season_detail = response.json()
    if not isinstance(season_detail, dict):
        raise ValueError("Invalid TMDB season response")
    definitions: list[ReleaseDefinition] = []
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
