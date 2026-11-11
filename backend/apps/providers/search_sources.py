"""Search categories map to provider-native types; saved media keeps its identity."""

from apps.core.api_errors import ApiError
from .classification import classify


SEARCH_SOURCES = {
    "movie": {"tmdb": ("movie",), "anilist": ("anime",)},
    "tv": {"tmdb": ("tv",)},
    "anime": {"anilist": ("anime",), "tmdb": ("movie", "tv")},
    "manga": {"yes24": ("book",), "anilist": ("manga",), "kakao-books": ("book",)},
    "game": {"igdb": ("game",)},
    "book": {
        "anilist": ("manga",),
        "yes24": ("book",),
        "open-library": ("book",),
        "kakao-books": ("book",),
        "national-library-korea": ("book",),
    },
}

DEFAULT_SEARCH_SOURCES = {
    "movie": ["tmdb"],
    "tv": ["tmdb"],
    "anime": ["anilist"],
    "manga": ["yes24", "anilist"],
    "game": ["igdb"],
    "book": ["yes24", "open-library"],
}


def validate_search_sources(value) -> dict[str, list[str]]:
    if not isinstance(value, dict):
        raise ApiError(400, "invalid_request")
    for category, sources in value.items():
        if category not in SEARCH_SOURCES or not isinstance(sources, list):
            raise ApiError(400, "invalid_request")
        if any(not isinstance(source, str) or source not in SEARCH_SOURCES[category] for source in sources):
            raise ApiError(400, "invalid_request")
        if len(sources) != len(set(sources)):
            raise ApiError(400, "invalid_request")
    return {category: list(sources) for category, sources in value.items()}


def resolved_search_sources(overrides) -> dict[str, list[str]]:
    return {**DEFAULT_SEARCH_SOURCES, **overrides}


def matches_search_category(category, result) -> bool:
    native_types = SEARCH_SOURCES.get(category, {}).get(result.provider_key, ())
    if result.media_type not in native_types:
        return False
    classified = classify(result.provider_key, result.media_type, result.raw)
    if result.provider_key == "yes24" and classified["classification_basis"] != "unknown":
        return classified["library_category"] == category
    if result.provider_key == "anilist" and category in {"book", "manga"}:
        return classified["library_category"] == category
    if category == "movie" and result.provider_key == "anilist":
        return result.raw.get("format") == "MOVIE"
    if category == "anime" and result.provider_key == "tmdb":
        return 16 in (result.raw.get("genre_ids") or [])
    return True
