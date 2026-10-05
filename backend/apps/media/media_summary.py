"""List- and filter-facing media fields derived from stored provider metadata (no database access)."""

from datetime import datetime, timedelta
from datetime import timezone as dt_timezone
from typing import Any

from django.conf import settings
from django.utils import timezone

from apps.media.contributors import contributors_payload
from apps.media.credits import credits_payload
from apps.media.details import details_payload
from apps.media.publication import stored_publication
from apps.providers.publication import PUBLICATION_TYPES, publication_projection
from apps.providers.cache_policy import metadata_refresh_ttl, release_state
from apps.providers.classification import classify
from apps.providers.contributors import COMPANY_SOURCES, PEOPLE_SOURCES, contributor_names
from apps.providers.identity import supports_details
from apps.providers.normalization import ANILIST_GENRE_LABELS_KO, PROGRESS_UNITS, SCORE_SCALES, first_float, first_int, normalize_metadata

SUMMARY_FIELDS = (
    "library_category",
    "media_status",
    "release_date",
    "duration_minutes",
    "media_format",
    "release_status",
    "source",
    "season",
    "average_score",
    "language",
    "episode_count",
    "page_count",
    "detail_refresh_due_at",
)
MAX_FACET_LENGTH = 160
# Episode and page counts above this come from bad provider data, not a real work.
MAX_COUNT = 100_000
NEVER_REFRESHED = datetime(1970, 1, 1, tzinfo=dt_timezone.utc)
# Consecutive failures double the retry delay up to this, so a work removed from its provider is not
# requested every few minutes forever.
MAX_RETRY_DELAY = timedelta(days=1)

# Book formats are free text (Open Library) or page dimensions (YES24), which make no usable filter.
FORMAT_PROVIDERS = {"anilist", "tmdb", "igdb"}

# TMDB TV genres arrive untranslated and combine two genres.
GENRE_ALIASES = {
    "Action & Adventure": ("액션", "모험"),
    "액션 & 어드벤처": ("액션", "모험"),
    "Sci-Fi & Fantasy": ("SF", "판타지"),
    "SF & 판타지": ("SF", "판타지"),
    "War & Politics": ("전쟁", "정치"),
    "전쟁 & 정치": ("전쟁", "정치"),
    "어드벤처": ("모험",),
    "Kids": ("키즈",),
    "News": ("뉴스",),
    "Reality": ("리얼리티",),
    "Soap": ("연속극",),
    "Talk": ("토크",),
    "Documentary": ("다큐멘터리",),
}
IGDB_GENRE_LABELS_KO = {
    "Adventure": "모험",
    "Arcade": "아케이드",
    "Card & Board Game": "카드·보드",
    "Fighting": "격투",
    "Hack and slash/Beat 'em up": "핵 앤 슬래시",
    "Indie": "인디",
    "MOBA": "MOBA",
    "Music": "음악",
    "Pinball": "핀볼",
    "Platform": "플랫포머",
    "Point-and-click": "포인트 앤 클릭",
    "Puzzle": "퍼즐",
    "Quiz/Trivia": "퀴즈",
    "Racing": "레이싱",
    "Real Time Strategy (RTS)": "실시간 전략",
    "Role-playing (RPG)": "RPG",
    "Shooter": "슈팅",
    "Simulator": "시뮬레이션",
    "Sport": "스포츠",
    "Strategy": "전략",
    "Tactical": "전술",
    "Turn-based strategy (TBS)": "턴제 전략",
    "Visual Novel": "비주얼 노벨",
}
# Free-form subject headings are too noisy to offer as genres.
GENRE_PROVIDERS = {"anilist", "tmdb", "igdb"}


def normalized_metadata(provider_key: str, media_type: str, stored: Any) -> dict[str, Any]:
    """The flat fields responses, summaries and filters read, projected from the stored facts.

    Stored raw is not read again here, except for the classification. A field no contract represents
    (an AniList original language) keeps its old normalized value.
    """
    stored = stored if isinstance(stored, dict) else {}
    raw = stored.get("raw") if isinstance(stored.get("raw"), dict) else {}
    normalized = stored.get("normalized") if isinstance(stored.get("normalized"), dict) else {}
    result = normalize_metadata(provider_key, media_type, {}, normalized, include_credits=False, include_publication=False)
    result.update(classify(provider_key, media_type, raw))
    publication = stored_publication(stored)
    if media_type in PUBLICATION_TYPES:
        result.update(publication_projection(publication))
    details = details_payload(provider_key, media_type, stored)
    result.update(_fact_fields(provider_key, media_type, details, publication))
    result["catalog"] = {
        "credits": credits_payload(provider_key, media_type, stored),
        "contributors": contributors_payload(provider_key, media_type, stored),
        "publication": publication,
        **details,
    }
    return result


def _date_value(value: dict | None) -> str:
    return value["value"] if value else ""


def _fact_fields(provider_key: str, media_type: str, details: dict, publication: dict | None) -> dict[str, Any]:
    """Received facts replace the old fields; a field never received keeps the old normalized value,
    which conversion empties once it moves the field."""
    fields: dict[str, Any] = {}
    screen, game, overview = details["screen"], details["game"], details["overview"]
    if overview is not None:
        received = overview["received"]
        rating = overview["rating"]
        if "description" in received:
            fields["description"] = overview["description"] or ""
        if "backdrop_url" in received:
            fields["backdrop_url"] = overview["backdrop_url"] or ""
        if "genres" in received:
            genres = overview["genres"]
            fields["genres"] = [ANILIST_GENRE_LABELS_KO.get(genre, genre) for genre in genres] if provider_key == "anilist" else genres
        if "source_material" in received:
            fields["source"] = overview["source_material"] or ""
        if "rating" in received:
            fields["average_score"] = rating["value"] if rating else None
        fields["score_scale"] = rating["scale"] if rating else SCORE_SCALES.get(provider_key, 10)
    if screen is not None:
        received = screen["received"]
        season = screen["broadcast_season"] or {}
        projected = {
            "runtime": {"duration_minutes": (screen["runtime"] or {}).get("minutes")},
            "original_language": {"language": screen["original_language"] or ""},
            "format": {"media_format": screen["format"] or ""},
            "status": {"media_status": (screen["status"] or {}).get("source_text", "")},
            "broadcast_season": {"season": season.get("quarter", ""), "season_year": season.get("year")},
            "episode_count": {"episode_count": screen["episode_count"]},
            "released_at": {"release_date": _date_value(screen["released_at"])},
            "ended_at": {"end_date": _date_value(screen["ended_at"])},
        }
        for field in received:
            fields.update(projected[field])
        if provider_key == "tmdb":
            # TMDB has no format; its work type stood in for one and summary filters still group by it.
            fields["media_format"] = "MOVIE" if media_type == "movie" else "TV"
    if game is not None:
        received = game["received"]
        projected = {
            "platforms": {"platforms": game["platforms"]},
            "game_type": {"media_format": game["game_type"] or ""},
            "status": {"media_status": (game["status"] or {}).get("source_text", "")},
            "released_at": {"release_date": _date_value(game["released_at"])},
        }
        for field in received:
            fields.update(projected.get(field, {}))
    if publication is not None and (publication.get("status") or publication.get("work_format")):
        fields.update(media_status=(publication["status"] or {}).get("source_text", ""), media_format=publication["work_format"] or "")
    return fields


def _game_release_code(metadata: dict[str, Any]) -> str:
    """A released or cancelled game's code, for how often its details change."""
    status = ((metadata.get("catalog") or {}).get("game") or {}).get("status")
    code = status.get("code") if isinstance(status, dict) else None
    return code if code in {"finished", "cancelled"} else ""


def _release_status(metadata: dict[str, Any]) -> str:
    """The airing or serialization code of series, films and serialized publications. IGDB usually gives
    released games no status, so games have none."""
    catalog = metadata.get("catalog") or {}
    status = (catalog.get("screen") or {}).get("status") or (catalog.get("publication") or {}).get("status") or {}
    return status.get("code") or ""


def genre_names(provider_key: str, genres: list) -> list[str]:
    """The names the library shows and filters genres by: AniList's and IGDB's in Korean, TMDB's
    combined genres apart."""
    labels: list[str] = []
    for genre in genres:
        name = str(genre).strip()
        if provider_key == "anilist":
            name = ANILIST_GENRE_LABELS_KO.get(name, name)
        elif provider_key == "igdb":
            name = IGDB_GENRE_LABELS_KO.get(name, name)
        labels.extend(GENRE_ALIASES.get(name, (name,)))
    return list(dict.fromkeys(labels))


def _genres(provider_key: str, genres: Any) -> list[str]:
    if provider_key not in GENRE_PROVIDERS or not isinstance(genres, list):
        return []
    return genre_names(provider_key, genres)


def _labels(values: Any) -> list[str]:
    return [str(value).strip() for value in values] if isinstance(values, list) else []


def _count(value: Any) -> int | None:
    """An episode or page count, dropping values no real work has."""
    number = first_int(value)
    return number if number and 0 < number <= MAX_COUNT else None


def _summary_values(provider_key: str, metadata: dict[str, Any]) -> dict[str, Any]:
    duration = first_int(metadata.get("duration_minutes"))
    average = first_float(metadata.get("average_score"))
    if average is not None:
        average = round(average / 10 if metadata.get("score_scale") == 100 else average, 2)
    return {
        "library_category": str(metadata.get("library_category") or "")[:20],
        "media_status": str(metadata.get("media_status") or "")[:80],
        "release_date": str(metadata.get("release_date") or "")[:80],
        "duration_minutes": duration if duration and duration > 0 else None,
        "media_format": str(metadata.get("media_format") or "").strip()[:80] if provider_key in FORMAT_PROVIDERS else "",
        "release_status": _release_status(metadata),
        "source": str(metadata.get("source") or "").strip()[:40] if provider_key == "anilist" else "",
        "season": str(metadata.get("season") or "").strip().upper()[:10],
        "average_score": average if average is not None and 0 < average <= 10 else None,
        "language": str(metadata.get("language") or "")[:3],
        "episode_count": _count(metadata.get("episode_count")),
        "page_count": _count(metadata.get("page_count")),
    }


def _facets(provider_key: str, media_type: str, metadata: dict[str, Any], stored: Any) -> set[tuple[str, str]]:
    catalog = metadata.get("catalog", {})
    contributors = catalog.get("contributors") or {}
    people = (contributors.get("people") or {}).get("items", [])
    companies = (contributors.get("companies") or {}).get("items", [])
    edition = (catalog.get("publication") or {}).get("edition") or {}
    names = contributor_names(people, companies)
    if (provider_key, media_type) not in PEOPLE_SOURCES and (provider_key, media_type) not in COMPANY_SOURCES:
        # No contributor contract (legacy jikan, manual entries): their old name lists stay the source.
        normalized = stored.get("normalized") if isinstance(stored, dict) and isinstance(stored.get("normalized"), dict) else {}
        names = {key: _labels(normalized.get(key)) for key in names}
    values = {
        "genre": _genres(provider_key, metadata.get("genres")),
        "studio": names["studios"],
        "creator": names["creators"],
        "platform": _labels(metadata.get("platforms")),
        # Book publishers are edition facts; game publishers are company roles.
        "publisher": _labels(edition.get("publishers")) + names["publishers"],
        "language": _labels(edition.get("languages")) or ([metadata["language"]] if metadata.get("language") else []),
    }
    return {
        (kind, label[:MAX_FACET_LENGTH])
        for kind, labels in values.items()
        for label in labels
        if label
    }


def _timestamp(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return timezone.make_aware(parsed) if timezone.is_naive(parsed) else parsed


def _refresh_due_at(provider_key: str, provider_id: str, media_type: str, stored: Any, metadata: dict[str, Any]) -> datetime | None:
    if not supports_details(provider_key, provider_id):
        return None
    stored = stored if isinstance(stored, dict) else {}
    due = NEVER_REFRESHED
    refreshed = _timestamp(stored.get("detail_refreshed_at"))
    if refreshed and not (stored.get("original_title_pending") or stored.get("publication_pending")):
        state = release_state(
            provider_key, media_type, code=_release_status(metadata) or _game_release_code(metadata),
            released=str(metadata.get("release_date") or ""), ended=str(metadata.get("end_date") or ""),
        )
        due = refreshed + timedelta(seconds=metadata_refresh_ttl(state))
    failed = _timestamp(stored.get("detail_refresh_failed_at"))
    if failed:
        failures = max(first_int(stored.get("detail_refresh_failures")) or 1, 1)
        retry = timedelta(seconds=int(getattr(settings, "PLOT_METADATA_RETRY_SECONDS", 300)))
        due = max(due, failed + min(retry * 2 ** min(failures - 1, 16), MAX_RETRY_DELAY))
    return due


def detail_refresh_due_at(provider_key: str, provider_id: str, media_type: str, stored: Any) -> datetime | None:
    """When the provider details should be fetched again; None when they cannot be."""
    return _refresh_due_at(provider_key, provider_id, media_type, stored, normalized_metadata(provider_key, media_type, stored))


def derived_values(provider_key: str, provider_id: str, media_type: str, stored: Any) -> tuple[dict[str, Any], set[tuple[str, str]]]:
    """Summary column values and (kind, key) facets for one media's stored metadata."""
    metadata = normalized_metadata(provider_key, media_type, stored)
    values = _summary_values(provider_key, metadata)
    values["detail_refresh_due_at"] = _refresh_due_at(provider_key, provider_id, media_type, stored, metadata)
    return values, _facets(provider_key, media_type, metadata, stored)


def media_summary(media) -> dict[str, Any]:
    """Read list metadata from summary columns so callers can defer the JSON payload."""
    return {
        "library_category": media.library_category or media.media_type,
        "release_status": media.release_status,
        "duration_minutes": media.duration_minutes,
        "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
    }
