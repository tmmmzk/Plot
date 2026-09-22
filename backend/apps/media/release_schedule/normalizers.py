from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
from typing import Any

from django.utils import timezone

from apps.media.models import MediaItem, ReleaseEvent
from apps.media.release_dates import _date_only_datetime, _exact_release_date
from apps.media.release_types import ReleaseDefinition, ReleaseScheduleSnapshot


def positive_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def iso_date(value: Any) -> date | None:
    text = str(value or "").strip()[:10]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def anilist_snapshot(
    media: MediaItem,
    raw: dict[str, Any],
    fetched_at: datetime,
    *,
    authoritative: bool = False,
) -> ReleaseScheduleSnapshot:
    schedule_present = isinstance(raw.get("airingSchedule"), dict)
    schedule = raw.get("airingSchedule") if schedule_present else {}
    nodes = schedule.get("nodes") if isinstance(schedule.get("nodes"), list) else []
    if not nodes and isinstance(raw.get("nextAiringEpisode"), dict):
        nodes = [raw["nextAiringEpisode"]]
    total_episodes = positive_int(raw.get("episodes"))
    definitions: list[ReleaseDefinition] = []
    seen_episodes: set[int] = set()
    for node in nodes:
        if not isinstance(node, dict):
            continue
        episode = positive_int(node.get("episode"))
        timestamp = positive_int(node.get("airingAt"))
        source_id = positive_int(node.get("id"))
        if not episode or not timestamp or not source_id or episode in seen_episodes:
            continue
        if total_episodes and episode > total_episodes:
            continue
        seen_episodes.add(episode)
        instant = datetime.fromtimestamp(timestamp, tz=UTC)
        definitions.append({
            "source_event_id": str(source_id),
            "event_key": f"episode:0:{episode}",
            "kind": ReleaseEvent.Kind.EPISODE,
            "season_number": None,
            "episode_number": episode,
            "label": "",
            "precision": ReleaseEvent.Precision.DATETIME,
            "scheduled_on": timezone.localtime(instant).date(),
            "scheduled_at": instant,
            "airs_at": instant,
        })
    page_info = schedule.get("pageInfo") if isinstance(schedule.get("pageInfo"), dict) else {}
    complete = authoritative or (schedule_present and not page_info.get("hasNextPage"))
    return ReleaseScheduleSnapshot(
        source="anilist",
        definitions=definitions,
        fetched_at=fetched_at,
        scope="full_future" if complete else "next_only",
    )


def tmdb_movie_snapshot(
    media: MediaItem,
    raw: dict[str, Any],
    fetched_at: datetime,
    *,
    region: str,
) -> ReleaseScheduleSnapshot:
    results = (raw.get("release_dates") or {}).get("results")
    country_releases: list[dict[str, Any]] = []
    if isinstance(results, list):
        country = next(
            (
                item for item in results
                if isinstance(item, dict) and str(item.get("iso_3166_1") or "").upper() == region
            ),
            None,
        )
        if isinstance(country, dict) and isinstance(country.get("release_dates"), list):
            country_releases = [item for item in country["release_dates"] if isinstance(item, dict)]

    priority = (3, 2, 4, 5, 6, 1)
    candidates = [
        (positive_int(item.get("type")), iso_date(item.get("release_date")))
        for item in country_releases
    ]
    candidates = [(kind, value) for kind, value in candidates if kind is not None and value is not None]
    today = timezone.localdate(fetched_at)
    selected: tuple[int, date] | None = None
    for future_only in (True, False):
        for release_type in priority:
            dates = sorted(
                value
                for kind, value in candidates
                if kind == release_type and (not future_only or value >= today)
            )
            if dates:
                selected = (release_type, dates[0])
                break
        if selected is not None:
            break
    if selected is None:
        fallback = iso_date(raw.get("release_date"))
        if fallback is not None:
            selected = (0, fallback)

    definitions: list[ReleaseDefinition] = []
    if selected is not None:
        release_type, release_date = selected
        labels = {1: "프리미어", 2: "제한 상영", 3: "극장 개봉", 4: "디지털 공개", 5: "패키지 출시", 6: "TV 공개"}
        label = labels.get(release_type, "개봉")
        if country_releases:
            label = f"{'한국' if region == 'KR' else region} {label}"
        definitions.append({
            "source_event_id": f"movie:{media.primary_provider_id}:release",
            "event_key": "release:primary",
            "kind": ReleaseEvent.Kind.RELEASE,
            "season_number": None,
            "episode_number": None,
            "label": label,
            "precision": ReleaseEvent.Precision.DATE,
            "scheduled_on": release_date,
            "airs_at": _date_only_datetime(release_date),
        })
    return ReleaseScheduleSnapshot("tmdb", definitions, fetched_at, scope="full_future")


def tmdb_tv_snapshot(
    media: MediaItem,
    raw: dict[str, Any],
    structure: dict[str, Any] | None,
    fetched_at: datetime,
) -> ReleaseScheduleSnapshot:
    next_episode = raw.get("next_episode_to_air") if isinstance(raw.get("next_episode_to_air"), dict) else {}
    next_season = positive_int(next_episode.get("season_number"))
    definitions: list[ReleaseDefinition] = []
    if structure and isinstance(structure.get("items"), list) and structure["items"]:
        selected = positive_int(structure.get("selected_group"))
        resolved_season = selected or next_season
        if next_season is None or selected == next_season:
            for item in structure["items"]:
                if not isinstance(item, dict):
                    continue
                episode = positive_int(item.get("number") or item.get("episode_number"))
                release_date = iso_date(item.get("release_date") or item.get("air_date"))
                episode_season = positive_int(item.get("season_number")) or resolved_season
                if not episode or release_date is None:
                    continue
                stable_id = str(item.get("id") or f"{media.primary_provider_id}:s{episode_season}:e{episode}")
                definitions.append({
                    "source_event_id": f"tv-episode:{stable_id}",
                    "event_key": f"episode:{episode_season or 0}:{episode}",
                    "kind": ReleaseEvent.Kind.EPISODE,
                    "season_number": episode_season,
                    "episode_number": episode,
                    "label": str(item.get("title") or item.get("name") or "")[:160],
                    "precision": ReleaseEvent.Precision.DATE,
                    "scheduled_on": release_date,
                    "airs_at": _date_only_datetime(release_date),
                })
            if resolved_season is not None:
                return ReleaseScheduleSnapshot(
                    "tmdb",
                    definitions,
                    fetched_at,
                    scope="season",
                    season_number=resolved_season,
                )

    episode = positive_int(next_episode.get("episode_number"))
    release_date = iso_date(next_episode.get("air_date"))
    if next_season and episode and release_date:
        stable_id = str(next_episode.get("id") or f"{media.primary_provider_id}:s{next_season}:e{episode}")
        definitions.append({
            "source_event_id": f"tv-episode:{stable_id}",
            "event_key": f"episode:{next_season}:{episode}",
            "kind": ReleaseEvent.Kind.EPISODE,
            "season_number": next_season,
            "episode_number": episode,
            "label": str(next_episode.get("name") or "")[:160],
            "precision": ReleaseEvent.Precision.DATE,
            "scheduled_on": release_date,
            "airs_at": _date_only_datetime(release_date),
        })
    return ReleaseScheduleSnapshot("tmdb", definitions, fetched_at, scope="next_only")


def igdb_snapshot(media: MediaItem, raw: dict[str, Any], fetched_at: datetime) -> ReleaseScheduleSnapshot:
    grouped: dict[date, list[dict[str, Any]]] = defaultdict(list)
    rows = raw.get("release_dates") if isinstance(raw.get("release_dates"), list) else []
    for row in rows:
        if not isinstance(row, dict):
            continue
        timestamp = positive_int(row.get("date"))
        exact = positive_int(row.get("d")) is not None or row.get("date_format") == 0
        status = row.get("status") if isinstance(row.get("status"), dict) else {}
        if timestamp and exact and str(status.get("name") or "").casefold() not in {"cancelled", "canceled"}:
            grouped[datetime.fromtimestamp(timestamp, tz=UTC).date()].append(row)
    if not grouped:
        timestamp = positive_int(raw.get("first_release_date"))
        if timestamp:
            grouped[datetime.fromtimestamp(timestamp, tz=UTC).date()] = []

    definitions: list[ReleaseDefinition] = []
    for release_date, release_rows in sorted(grouped.items()):
        platforms = sorted({
            str((row.get("platform") or {}).get("name") or "").strip()
            for row in release_rows
            if isinstance(row.get("platform"), dict) and str((row.get("platform") or {}).get("name") or "").strip()
        })
        label = "출시" if not platforms else f"출시 · {', '.join(platforms[:3])}{' 외' if len(platforms) > 3 else ''}"
        definitions.append({
            "source_event_id": f"game:{media.primary_provider_id}:{release_date.isoformat()}",
            "event_key": f"release:{release_date.isoformat()}",
            "kind": ReleaseEvent.Kind.RELEASE,
            "season_number": None,
            "episode_number": None,
            "label": label[:160],
            "precision": ReleaseEvent.Precision.DATE,
            "scheduled_on": release_date,
            "airs_at": _date_only_datetime(release_date),
        })
    return ReleaseScheduleSnapshot("igdb", definitions, fetched_at, scope="full_future")


def metadata_snapshot(media: MediaItem, source: str, fetched_at: datetime) -> ReleaseScheduleSnapshot:
    release_date = _exact_release_date(media)
    definitions: list[ReleaseDefinition] = []
    if release_date is not None:
        labels = {"movie": "개봉", "tv": "공개", "anime": "방영 시작", "manga": "출간", "game": "출시", "book": "출간"}
        definitions.append({
            "source_event_id": f"release:{media.id}",
            "event_key": "release:primary",
            "kind": ReleaseEvent.Kind.RELEASE,
            "season_number": None,
            "episode_number": None,
            "label": labels.get(media.media_type, "공개"),
            "precision": ReleaseEvent.Precision.DATE,
            "scheduled_on": release_date,
            "airs_at": _date_only_datetime(release_date),
        })
    return ReleaseScheduleSnapshot(source, definitions, fetched_at, scope="full_future")
