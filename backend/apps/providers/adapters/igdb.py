from __future__ import annotations

from typing import Any
import httpx

from .. import search as search_core
from ..models import ProviderConfig
from ..search import ProviderSearchError, ProviderSearchResult

from datetime import datetime, timezone


IGDB_GAME_FIELDS = (
    "name,first_release_date,cover.image_id,url,platforms.name,"
    "game_type.type,parent_game,version_parent,hypes,total_rating_count"
)


def _igdb_headers(provider: ProviderConfig) -> dict[str, str]:
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    client_secret = credentials.get("client_secret")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ProviderSearchError("IGDB client_id is required")
    if not access_token:
        if not client_secret:
            raise ProviderSearchError("IGDB client_secret or access_token is required")
        access_token = fetch_igdb_token(provider, client_id, client_secret)
    return {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }


def _igdb_result(provider: ProviderConfig, item: dict[str, Any]) -> ProviderSearchResult:
    cover = item.get("cover") or {}
    image_id = cover.get("image_id")
    platforms = ", ".join(platform.get("name", "") for platform in item.get("platforms", [])[:3])
    return ProviderSearchResult(
        provider_key=provider.provider_key,
        provider_name=provider.display_name,
        provider_id=str(item.get("id")),
        media_type="game",
        title=item.get("name") or "Untitled",
        subtitle=platforms,
        year=search_core.year_from_timestamp(item.get("first_release_date")),
        poster_url=f"https://images.igdb.com/igdb/image/upload/t_cover_big/{image_id}.jpg" if image_id else "",
        external_url=item.get("url") or "",
        raw=item,
    )


def _is_discoverable_game(item: dict[str, Any]) -> bool:
    if item.get("parent_game") or item.get("version_parent") or not (item.get("cover") or {}).get("image_id"):
        return False
    game_type = item.get("game_type")
    if isinstance(game_type, dict):
        value = str(game_type.get("type") or "").strip().upper().replace(" ", "_")
        return value not in {"DLC_ADDON", "EXPANSION", "BUNDLE", "MOD", "EPISODE", "SEASON", "PACK", "UPDATE"}
    if isinstance(game_type, int):
        return game_type in {0, 4, 8, 9, 10, 11, 12}
    return True


def search_igdb(provider: ProviderConfig, query: str, *, page: int = 1) -> search_core.ProviderSearchResults:
    headers = _igdb_headers(provider)

    body = (
        f'search "{search_core.escape_apicalypse(query)}"; '
        "fields name,first_release_date,cover.image_id,url,platforms.name,game_type.type,parent_game,version_parent,version_title; "
        f"limit {search_core.max_results(provider)};"
        f"offset {(page - 1) * search_core.max_results(provider)};"
    )
    with search_core.client(provider) as http:
        response = http.post(
            "https://api.igdb.com/v4/games",
            content=body,
            headers=headers,
        )
        response.raise_for_status()

    results: list[ProviderSearchResult] = []
    for item in response.json():
        results.append(_igdb_result(provider, item))
    # IGDB search can return fewer than limit while later offsets still have hits.
    # Only an empty page establishes the end; the UI deduplicates overlapping IDs.
    return search_core.ProviderSearchResults(results, has_more=bool(results), pagination=[
        search_core.search_page_info(provider, page, search_core.max_results(provider), media_type="game")
    ])


def fetch_igdb_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    if not provider_id.isdigit():
        return {}
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    client_secret = credentials.get("client_secret")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ProviderSearchError("IGDB client_id is required")
    if not access_token:
        if not client_secret:
            raise ProviderSearchError("IGDB client_secret or access_token is required")
        access_token = fetch_igdb_token(provider, client_id, client_secret)
    fields = ",".join(
        (
            "name",
            "summary",
            "storyline",
            "first_release_date",
            "cover.image_id",
            "artworks.image_id",
            "screenshots.image_id",
            "genres.name",
            "themes.name",
            "platforms.name",
            "involved_companies.developer",
            "involved_companies.publisher",
            "involved_companies.company.name",
            "total_rating",
            "rating",
            "url",
            "game_status.status",
            "game_type.type",
            "collections.name",
            "franchises.name",
            "version_parent",
            "version_title",
            "parent_game",
            "dlcs",
            "expansions",
            "standalone_expansions",
            "remakes",
            "remasters",
            "ports",
            "bundles",
        )
    )
    headers = {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    with search_core.client(provider) as http:
        response = http.post(
            "https://api.igdb.com/v4/games",
            content=f"fields {fields}; where id = {provider_id}; limit 1;",
            headers=headers,
        )
        response.raise_for_status()
        try:
            time_response = http.post(
                "https://api.igdb.com/v4/game_time_to_beats",
                content=f"fields hastily,normally,completely,count; where game_id = {provider_id}; limit 1;",
                headers=headers,
            )
            time_response.raise_for_status()
            time_results = time_response.json()
        except (httpx.HTTPError, ValueError):
            time_results = []
    results = response.json()
    if not results:
        return {}
    detail = results[0]
    if isinstance(time_results, list) and time_results and isinstance(time_results[0], dict):
        detail["_time_to_beat"] = time_results[0]
    if detail.get("first_release_date"):
        detail["release_date_text"] = (
            datetime.fromtimestamp(detail["first_release_date"], tz=timezone.utc).date().isoformat()
        )
    return detail


def discover_igdb_section(
    provider: ProviderConfig,
    section_key: str,
    *,
    limit: int = 20,
) -> list[ProviderSearchResult]:
    if section_key not in {"popular", "upcoming", "recent"}:
        raise ProviderSearchError("Unsupported IGDB discovery section")
    headers = _igdb_headers(provider)
    limit = max(1, min(int(limit), 20))
    candidate_limit = min(80, max(30, limit * 3))
    now = int(datetime.now(tz=timezone.utc).timestamp())
    two_years_from_now = now + 2 * 365 * 24 * 60 * 60
    six_months_ago = now - 183 * 24 * 60 * 60

    with search_core.client(provider) as http:
        if section_key == "popular":
            primitive_response = http.post(
                "https://api.igdb.com/v4/popularity_primitives",
                content=(
                    "fields game_id,value,popularity_type; "
                    "where popularity_type = 1; sort value desc; "
                    f"limit {candidate_limit};"
                ),
                headers=headers,
            )
            primitive_response.raise_for_status()
            primitives = primitive_response.json()
            ranked_ids = [
                int(item["game_id"])
                for item in primitives if isinstance(item, dict) and str(item.get("game_id", "")).isdigit()
            ]
            if not ranked_ids:
                return []
            response = http.post(
                "https://api.igdb.com/v4/games",
                content=(
                    f"fields {IGDB_GAME_FIELDS}; where id = ({','.join(map(str, ranked_ids))}); "
                    f"limit {len(ranked_ids)};"
                ),
                headers=headers,
            )
            response.raise_for_status()
            items_by_id = {
                int(item["id"]): item
                for item in response.json() if isinstance(item, dict) and str(item.get("id", "")).isdigit()
            }
            items = [items_by_id[game_id] for game_id in ranked_ids if game_id in items_by_id]
        else:
            if section_key == "upcoming":
                where = (
                    f"first_release_date > {now} & first_release_date < {two_years_from_now} "
                    "& hypes != null & cover != null & parent_game = null & version_parent = null"
                )
                sort = "hypes desc"
            else:
                where = (
                    f"first_release_date >= {six_months_ago} & first_release_date <= {now} "
                    "& cover != null & parent_game = null & version_parent = null"
                )
                sort = "first_release_date desc"
            response = http.post(
                "https://api.igdb.com/v4/games",
                content=(
                    f"fields {IGDB_GAME_FIELDS}; where {where}; sort {sort}; "
                    f"limit {candidate_limit};"
                ),
                headers=headers,
            )
            response.raise_for_status()
            items = response.json()

    results: list[ProviderSearchResult] = []
    seen_ids: set[str] = set()
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or not _is_discoverable_game(item):
            continue
        result = _igdb_result(provider, item)
        if result.provider_id in seen_ids:
            continue
        seen_ids.add(result.provider_id)
        results.append(result)
        if len(results) >= limit:
            break
    return results


def fetch_igdb_token(provider: ProviderConfig, client_id: str, client_secret: str) -> str:
    key = search_core._cache_key("igdb-token", client_id)
    cached = search_core._cache_get(key)
    if isinstance(cached, str) and cached:
        return cached
    with search_core.client(provider) as http:
        response = http.post(
            "https://id.twitch.tv/oauth2/token",
            params={
                "client_id": client_id,
                "client_secret": client_secret,
                "grant_type": "client_credentials",
            },
        )
        response.raise_for_status()
    payload = response.json()
    token = payload.get("access_token")
    if not token:
        raise ProviderSearchError("IGDB token response did not include access_token")
    expires_in = max(60, search_core.first_positive_int(payload.get("expires_in"), 3600) - 60)
    search_core._cache_set(key, token, expires_in)
    return token
