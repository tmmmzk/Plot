"""List- and filter-facing media fields derived from stored provider metadata (no database access)."""

from typing import Any

from apps.providers.normalization import PROGRESS_UNITS, first_float, first_int, normalize_metadata

# Bump when derived_values() or the provider normalization it reads changes; the next start recomputes.
MEDIA_SUMMARY_VERSION = 1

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
)
MAX_FACET_LENGTH = 160

RELEASE_STATUS_GROUPS = {
    # AniList
    "RELEASING": "ongoing",
    "FINISHED": "finished",
    "NOT_YET_RELEASED": "upcoming",
    "CANCELLED": "cancelled",
    "HIATUS": "hiatus",
    # TMDB
    "RETURNING_SERIES": "ongoing",
    "ENDED": "finished",
    "RELEASED": "finished",
    "CANCELED": "cancelled",
    "IN_PRODUCTION": "upcoming",
    "POST_PRODUCTION": "upcoming",
    "PLANNED": "upcoming",
    "PILOT": "upcoming",
    "RUMORED": "upcoming",
    # IGDB
    "EARLY_ACCESS": "ongoing",
    "ALPHA": "upcoming",
    "BETA": "upcoming",
    "OFFLINE": "finished",
    "DELISTED": "finished",
}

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
    stored = stored if isinstance(stored, dict) else {}
    raw = stored.get("raw") if isinstance(stored.get("raw"), dict) else {}
    normalized = stored.get("normalized") if isinstance(stored.get("normalized"), dict) else {}
    return normalize_metadata(provider_key, media_type, raw, normalized)


def _release_status_group(status: Any) -> str:
    key = str(status or "").strip().upper().replace(" ", "_").replace("-", "_")
    return RELEASE_STATUS_GROUPS.get(key, "")


def _genres(provider_key: str, genres: Any) -> list[str]:
    if provider_key not in GENRE_PROVIDERS or not isinstance(genres, list):
        return []
    labels: list[str] = []
    for genre in genres:
        name = str(genre).strip()
        if provider_key == "igdb":
            name = IGDB_GENRE_LABELS_KO.get(name, name)
        labels.extend(GENRE_ALIASES.get(name, (name,)))
    return labels


def _labels(values: Any) -> list[str]:
    return [str(value).strip() for value in values] if isinstance(values, list) else []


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
        "media_format": str(metadata.get("media_format") or "").strip()[:80],
        "release_status": _release_status_group(metadata.get("media_status")),
        "source": str(metadata.get("source") or "").strip()[:40] if provider_key == "anilist" else "",
        "season": str(metadata.get("season") or "").strip().upper()[:10],
        "average_score": average if average is not None and 0 < average <= 10 else None,
    }


def _facets(provider_key: str, metadata: dict[str, Any]) -> set[tuple[str, str]]:
    values = {
        "genre": _genres(provider_key, metadata.get("genres")),
        "studio": _labels(metadata.get("studios")),
        "creator": _labels(metadata.get("creators")),
        "platform": _labels(metadata.get("platforms")),
    }
    return {
        (kind, label[:MAX_FACET_LENGTH])
        for kind, labels in values.items()
        for label in labels
        if label
    }


def derived_values(provider_key: str, media_type: str, stored: Any) -> tuple[dict[str, Any], set[tuple[str, str]]]:
    """Summary column values and (kind, key) facets for one media's stored metadata."""
    metadata = normalized_metadata(provider_key, media_type, stored)
    return _summary_values(provider_key, metadata), _facets(provider_key, metadata)


def media_summary(media) -> dict[str, Any]:
    """Read list metadata from summary columns so callers can defer the JSON payload."""
    return {
        "library_category": media.library_category or media.media_type,
        "media_status": media.media_status,
        "release_date": media.release_date,
        "duration_minutes": media.duration_minutes,
        "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
    }
