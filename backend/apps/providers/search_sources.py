"""Search categories map to provider-native types; saved media keeps its identity."""

from ninja.errors import HttpError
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
        raise HttpError(400, "검색 소스 설정이 올바르지 않습니다")
    for category, sources in value.items():
        if category not in SEARCH_SOURCES or not isinstance(sources, list):
            raise HttpError(400, "검색 카테고리가 올바르지 않습니다")
        if any(not isinstance(source, str) or source not in SEARCH_SOURCES[category] for source in sources):
            raise HttpError(400, "이 카테고리에서 사용할 수 없는 검색 소스입니다")
        if len(sources) != len(set(sources)):
            raise HttpError(400, "검색 소스가 중복되었습니다")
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
