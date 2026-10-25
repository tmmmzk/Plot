from dataclasses import dataclass


@dataclass(frozen=True)
class ProviderDefinition:
    key: str
    display_name: str
    media_types: tuple[str, ...]
    capabilities: tuple[str, ...]


BUILTIN_PROVIDERS = (
    ProviderDefinition(
        key="tmdb",
        display_name="TMDB",
        media_types=("movie", "tv"),
        capabilities=("search", "details", "images", "episodes"),
    ),
    ProviderDefinition(
        key="anilist",
        display_name="AniList",
        media_types=("anime", "manga"),
        capabilities=("search", "details", "progress_units"),
    ),
    ProviderDefinition(
        key="igdb",
        display_name="IGDB",
        media_types=("game",),
        capabilities=("search", "details", "covers"),
    ),
    ProviderDefinition(
        key="kakao-books",
        display_name="Kakao Books",
        media_types=("book",),
        capabilities=("search", "metadata", "details"),
    ),
    ProviderDefinition(
        key="yes24",
        display_name="YES24",
        media_types=("book",),
        capabilities=("search", "details", "covers"),
    ),
    ProviderDefinition(
        key="open-library",
        display_name="Open Library",
        media_types=("book",),
        capabilities=("search", "details", "covers"),
    ),
    ProviderDefinition(
        key="national-library-korea",
        display_name="국립중앙도서관",
        media_types=("book",),
        capabilities=("search", "metadata", "details"),
    ),
    # Only rates works for now; its search and details come later.
    ProviderDefinition(
        key="myanimelist",
        display_name="MyAnimeList",
        media_types=("anime", "manga"),
        capabilities=("rating",),
    ),
)


def provider_definition(provider_key: str) -> ProviderDefinition | None:
    return next((item for item in BUILTIN_PROVIDERS if item.key == provider_key), None)
