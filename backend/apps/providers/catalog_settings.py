"""The language and country works are fetched for: one choice for the whole server, since the catalog is shared.

Only TMDB and Open Library take a language. Kakao Books, YES24 and the National Library of Korea are
Korean only, and AniList and IGDB have no language to ask for. The country picks whose release dates and
showings TMDB gives.
"""

from .models import CatalogSettings, MetadataLanguage

LANGUAGE_PROVIDERS = frozenset({"tmdb", "open-library"})
TMDB_LOCALES = {
    MetadataLanguage.KOREAN: "ko-KR",
    MetadataLanguage.ENGLISH: "en-US",
    MetadataLanguage.JAPANESE: "ja-JP",
}
# Asked again when the chosen language has no overview or biography.
TMDB_FALLBACK_LOCALE = "en-US"
# Open Library names an edition's languages in MARC codes.
OPEN_LIBRARY_LANGUAGES = {
    MetadataLanguage.KOREAN: "kor",
    MetadataLanguage.ENGLISH: "eng",
    MetadataLanguage.JAPANESE: "jpn",
}


def metadata_language() -> str:
    return CatalogSettings.load().metadata_language


def metadata_country() -> str:
    return CatalogSettings.load().metadata_country


def tmdb_locale() -> str:
    return TMDB_LOCALES[metadata_language()]


def open_library_language() -> str:
    return OPEN_LIBRARY_LANGUAGES[metadata_language()]


def provider_language(provider_key: str) -> str:
    """The language this provider answers in now; empty for one that has no language to ask for."""
    return metadata_language() if provider_key in LANGUAGE_PROVIDERS else ""
