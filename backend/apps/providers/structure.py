from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Any

from apps.providers.titles import original_title
from apps.providers.publication import MISSING, publication_date

from apps.providers.adapters.igdb import fetch_igdb_token
from apps.providers.adapters.tmdb import _tmdb_auth
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.http_client import client
from apps.providers.search import fetch_provider_detail
from apps.providers.types import ProviderSearchError

from .detail_types import MAX_RUNTIME_MINUTES
from .adapters.anilist import anilist_payload
from .cache_policy import structure_cache_ttl
from .models import ProviderConfig
from .relation_types import ANILIST_RELATIONS, RelationCode

IGDB_RELATION_FIELDS: dict[str, RelationCode] = {
    "dlcs": "DLC", "expansions": "EXPANSION", "standalone_expansions": "STANDALONE_EXPANSION",
    "remakes": "REMAKE", "remasters": "REMASTER", "ports": "PORT", "bundles": "BUNDLE",
}


def empty_structure(provider_key: str, kind: str = "none") -> dict[str, Any]:
    return {
        "kind": kind,
        "provider": provider_key,
        "selected_group": "",
        "groups": [],
        "items": [],
        "related": [],
    }


def fetch_provider_structure(
    provider_key: str,
    provider_id: str,
    media_type: str,
    *,
    group: str = "",
    cache_revision: str = "",
    force: bool = False,
) -> dict[str, Any]:
    provider = ProviderConfig.objects.filter(provider_key=provider_key).first()
    if not provider or not provider.enabled or "details" not in provider.capabilities:
        return empty_structure(provider_key)

    key = cache_key(
        "provider-structure",
        # v8: related works carry relation codes; v9: dates, statuses, ratings and sources are objects.
        "v9",
        provider.provider_key,
        provider.updated_at.isoformat(),
        provider_id,
        media_type,
        group,
        cache_revision,
    )
    if not force:
        cached = cache_get(key)
        if isinstance(cached, dict):
            return cached

    if provider.provider_key == "tmdb":
        structure = fetch_tmdb_structure(provider, provider_id, media_type, group=group, force=force)
    elif provider.provider_key == "anilist":
        structure = fetch_anilist_structure(provider, provider_id, media_type)
    elif provider.provider_key == "open-library":
        structure = fetch_open_library_structure(provider, provider_id)
    elif provider.provider_key == "igdb":
        structure = fetch_igdb_structure(provider, provider_id, force=force)
    else:
        structure = empty_structure(provider.provider_key)

    # Structure adapters that need details have already refreshed them above.
    # Read the cached copy here so a forced structure refresh never doubles the provider call.
    detail = fetch_provider_detail(provider.provider_key, provider_id, media_type)
    cache_set(
        key,
        structure,
        structure_cache_ttl(provider.provider_key, media_type, group, structure, detail),
    )
    return structure


def fetch_tmdb_structure(
    provider: ProviderConfig,
    provider_id: str,
    media_type: str,
    *,
    group: str = "",
    force: bool = False,
) -> dict[str, Any]:
    if media_type not in {"movie", "tv"} or not provider_id.isdigit():
        return empty_structure(provider.provider_key)
    detail = fetch_provider_detail(provider.provider_key, provider_id, media_type, force=force)
    if not detail:
        return empty_structure(provider.provider_key)

    headers, auth_params = _tmdb_auth(provider)
    locale = str(provider.settings.get("locale", "ko-KR"))
    if media_type == "movie":
        collection = detail.get("belongs_to_collection")
        with client(provider) as http:
            related = _tmdb_recommendations(http, provider_id, media_type, headers, auth_params, locale)
            if isinstance(collection, dict) and collection.get("id"):
                response = http.get(
                    f"https://api.themoviedb.org/3/collection/{collection['id']}",
                    params={**auth_params, "language": locale},
                    headers=headers,
                )
                response.raise_for_status()
                payload = response.json()
                related.extend(
                    _tmdb_related(item, "COLLECTION")
                    for item in payload.get("parts", [])
                    if isinstance(item, dict) and str(item.get("id")) != provider_id
                )
        related = list({(item["media_type"], item["source"]["id"]): item for item in related}.values())
        related.sort(key=lambda item: (item["release_year"] or 9999, item["title"]))
        result = empty_structure(provider.provider_key, "series")
        result["related"] = related
        return result

    seasons = [item for item in detail.get("seasons", []) if isinstance(item, dict)]
    groups = [
        {
            "id": str(item.get("season_number", "")),
            "title": item.get("name") or f"시즌 {item.get('season_number', '')}",
            "number": _int_or_none(item.get("season_number")),
            "item_count": _int_or_none(item.get("episode_count")),
            "poster_url": _tmdb_image(item.get("poster_path"), "w342"),
            "description": str(item.get("overview") or ""),
            "status": None,
            "released_at": _date(item.get("air_date")),
            "ended_at": None,
            "rating": _rating(item.get("vote_average")),
            "runtime": None,
        }
        for item in seasons
        if item.get("season_number") is not None
    ]
    valid_ids = {item["id"] for item in groups}
    selected = group if group in valid_ids else ""
    if not selected and groups:
        regular = next((item for item in groups if (item["number"] or 0) > 0), groups[0])
        selected = regular["id"]

    items: list[dict[str, Any]] = []
    if selected:
        with client(provider) as http:
            response = http.get(
                f"https://api.themoviedb.org/3/tv/{provider_id}/season/{selected}",
                params={**auth_params, "language": locale},
                headers=headers,
            )
            response.raise_for_status()
            season_detail = response.json()
            selected_group = next((item for item in groups if item["id"] == selected), None)
            localized_overview = str(
                season_detail.get("overview")
                or (selected_group or {}).get("description")
                or detail.get("overview")
                or ""
            )
            fallback_locale = str(provider.settings.get("fallback_locale", "en-US"))
            if fallback_locale and fallback_locale != locale and not localized_overview:
                fallback_response = http.get(
                    f"https://api.themoviedb.org/3/tv/{provider_id}/season/{selected}",
                    params={**auth_params, "language": fallback_locale},
                    headers=headers,
                )
                fallback_response.raise_for_status()
                fallback = fallback_response.json()
                localized_overview = str(fallback.get("overview") or "")
            season_detail["overview"] = localized_overview
        for episode in season_detail.get("episodes", []):
            if not isinstance(episode, dict):
                continue
            episode_number = _int_or_none(episode.get("episode_number"))
            season_number = _int_or_none(episode.get("season_number"))
            number_label = ""
            if season_number is not None and episode_number is not None:
                number_label = f"S{season_number:02d}E{episode_number:02d}"
            items.append(
                {
                    "id": str(episode.get("id") or f"{selected}:{episode_number}"),
                    "number": episode_number,
                    "title": episode.get("name") or (f"에피소드 {episode_number}" if episode_number is not None else "에피소드"),
                    "subtitle": number_label,
                    "description": str(episode.get("overview") or ""),
                    "released_at": _date(episode.get("air_date")),
                    "image_url": _tmdb_image(episode.get("still_path"), "w500"),
                    "external_url": (
                        f"https://www.themoviedb.org/tv/{provider_id}/season/{selected}/episode/{episode_number}"
                        if episode_number is not None
                        else ""
                    ),
                    "duration_minutes": _int_or_none(episode.get("runtime")),
                }
            )

        episode_dates = sorted(item["released_at"]["value"] for item in items if item["released_at"] and item["released_at"]["precision"] == "day")
        episode_runtimes = [item["duration_minutes"] for item in items if 0 < (item.get("duration_minutes") or 0) <= MAX_RUNTIME_MINUTES]
        expected_count = _int_or_none(season_detail.get("episode_count")) or len(items)
        today = date.today().isoformat()
        known_released = [value for value in episode_dates if value <= today]
        # Worked out from the episodes' air dates, so a code without a provider's wording.
        if not known_released:
            season_status = "upcoming"
        elif expected_count > 0 and len(items) >= expected_count and len(known_released) >= expected_count:
            season_status = "finished"
        else:
            season_status = "ongoing"
        for item in groups:
            if item["id"] != selected:
                continue
            item.update(
                title=str(season_detail.get("name") or item["title"]),
                item_count=expected_count,
                released_at=_date(season_detail.get("air_date")) or item["released_at"],
                poster_url=_tmdb_image(season_detail.get("poster_path"), "w342") or item["poster_url"],
                description=str(season_detail.get("overview") or item["description"]),
                ended_at=_date(episode_dates[-1]) if episode_dates and season_status == "finished" else None,
                status=season_status,
                rating=_rating(season_detail.get("vote_average")) or item["rating"],
                runtime={"minutes": round(sum(episode_runtimes) / len(episode_runtimes)), "scope": "episode", "basis": "average"} if episode_runtimes else None,
            )
            break

    result = empty_structure(provider.provider_key, "episodes")
    with client(provider) as http:
        related = _tmdb_recommendations(http, provider_id, media_type, headers, auth_params, locale)
    result.update({"selected_group": selected, "groups": groups, "items": items, "related": related})
    return result


def fetch_anilist_structure(provider: ProviderConfig, provider_id: str, media_type: str) -> dict[str, Any]:
    anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
    try:
        anilist_id = int(provider_id)
    except (TypeError, ValueError):
        return empty_structure(provider.provider_key)
    if not anilist_type:
        return empty_structure(provider.provider_key)

    query = """
    query ($id: Int!, $type: MediaType!) {
      Media(id: $id, type: $type) {
        id
        relations {
          edges {
            relationType(version: 2)
            node {
              id
              type
              format
              title { userPreferred romaji english native }
              coverImage { large }
              siteUrl
              startDate { year month day }
            }
          }
        }
        recommendations(page: 1, perPage: 12, sort: [RATING_DESC]) {
          nodes {
            mediaRecommendation {
              id
              type
              title { userPreferred romaji english native }
              coverImage { large }
              siteUrl
              startDate { year month day }
            }
          }
        }
      }
    }
    """
    with client(provider) as http:
        response = http.post(
            "https://graphql.anilist.co",
            json={"query": query, "variables": {"id": anilist_id, "type": anilist_type}},
        )
        payload = anilist_payload(response, "AniList 작품 구성을 불러오지 못했습니다")
    media = payload.get("data", {}).get("Media") or {}

    related = []
    for edge in (media.get("relations") or {}).get("edges", []):
        if not isinstance(edge, dict) or not isinstance(edge.get("node"), dict):
            continue
        node = edge["node"]
        title = node.get("title") if isinstance(node.get("title"), dict) else {}
        start_date = _anilist_date(node.get("startDate"))
        related.append(
            {
                "source": {"id": str(node.get("id") or ""), "url": node.get("siteUrl") or ""},
                "title": title.get("english") or title.get("userPreferred") or title.get("romaji") or "제목 없음",
                "subtitle": title.get("native") or "",
                "original_title": original_title("anilist", "anime" if node.get("type") == "ANIME" else "manga", node),
                "relation": edge.get("relationType") if edge.get("relationType") in ANILIST_RELATIONS else "OTHER",
                "media_type": "anime" if node.get("type") == "ANIME" else "manga",
                "poster_url": (node.get("coverImage") or {}).get("large") or "",
                "release_year": _int_or_none(start_date[:4]) if start_date else None,
            }
        )

    known_related = {(item["media_type"], item["source"]["id"]) for item in related}
    for recommendation in (media.get("recommendations") or {}).get("nodes", []):
        if not isinstance(recommendation, dict) or not isinstance(recommendation.get("mediaRecommendation"), dict):
            continue
        node = recommendation["mediaRecommendation"]
        media_key = ("anime" if node.get("type") == "ANIME" else "manga", str(node.get("id") or ""))
        if not media_key[1] or media_key in known_related:
            continue
        title = node.get("title") if isinstance(node.get("title"), dict) else {}
        start_date = _anilist_date(node.get("startDate"))
        related.append(
            {
                "source": {"id": media_key[1], "url": node.get("siteUrl") or ""},
                "title": title.get("english") or title.get("userPreferred") or title.get("romaji") or "제목 없음",
                "subtitle": title.get("native") or "",
                "original_title": original_title("anilist", "anime" if node.get("type") == "ANIME" else "manga", node),
                "relation": "RECOMMENDATION",
                "media_type": media_key[0],
                "poster_url": (node.get("coverImage") or {}).get("large") or "",
                "release_year": _int_or_none(start_date[:4]) if start_date else None,
            }
        )
        known_related.add(media_key)

    result = empty_structure(provider.provider_key, "series")
    result["related"] = related
    return result


def fetch_open_library_structure(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    key = provider_id if provider_id.startswith("/") else f"/{provider_id}"
    if not re.fullmatch(r"/(?:works/OL\d+W|books/OL\d+M)", key):
        return empty_structure(provider.provider_key)

    work_key = key if key.startswith("/works/") else ""
    edition_record: dict[str, Any] = {}
    with client(provider) as http:
        if key.startswith("/books/"):
            response = http.get(f"https://openlibrary.org{key}.json")
            response.raise_for_status()
            edition_record = response.json()
            works = edition_record.get("works") if isinstance(edition_record.get("works"), list) else []
            if works and isinstance(works[0], dict):
                candidate = str(works[0].get("key") or "")
                if re.fullmatch(r"/works/OL\d+W", candidate):
                    work_key = candidate

        editions: list[dict[str, Any]] = []
        if work_key:
            offset = 0
            while offset < 500:
                response = http.get(
                    f"https://openlibrary.org{work_key}/editions.json",
                    params={"limit": 100, "offset": offset},
                )
                response.raise_for_status()
                payload = response.json()
                page_entries = [item for item in payload.get("entries", []) if isinstance(item, dict)]
                editions.extend(page_entries)
                if len(page_entries) < 100:
                    break
                offset += 100
        elif edition_record:
            editions = [edition_record]

    items = []
    for index, edition in enumerate(editions, start=1):
        edition_key = str(edition.get("key") or "")
        covers = edition.get("covers") if isinstance(edition.get("covers"), list) else []
        publishers = edition.get("publishers") if isinstance(edition.get("publishers"), list) else []
        pages = _int_or_none(edition.get("number_of_pages"))
        details = [str(value) for value in publishers[:2] if value]
        published = publication_date(edition.get("publish_date"))
        if pages:
            details.append(f"{pages}페이지")
        items.append(
            {
                "id": edition_key or f"edition-{index}",
                "number": index,
                "title": edition.get("title") or edition.get("full_title") or "제목 없음",
                "subtitle": " · ".join(details),
                "description": _text_value(edition.get("notes")),
                "released_at": None if published is MISSING else published,
                "image_url": f"https://covers.openlibrary.org/b/id/{covers[0]}-L.jpg" if covers else "",
                "external_url": f"https://openlibrary.org{edition_key}" if edition_key else "",
                "duration_minutes": None,
            }
        )
    result = empty_structure(provider.provider_key, "editions")
    result["items"] = items
    return result


def fetch_igdb_structure(provider: ProviderConfig, provider_id: str, *, force: bool = False) -> dict[str, Any]:
    if not provider_id.isdigit():
        return empty_structure(provider.provider_key)
    detail = fetch_provider_detail(provider.provider_key, provider_id, "game", force=force)
    if not detail:
        return empty_structure(provider.provider_key)
    headers = _igdb_headers(provider)
    collection_ids = _ids_from_expanded(detail.get("collections"))
    franchise_ids = _ids_from_expanded(detail.get("franchises"))
    relation_by_id: dict[int, RelationCode] = {}
    for field, relation in IGDB_RELATION_FIELDS.items():
        for value in detail.get(field) or []:
            parsed = _int_or_none(value)
            if parsed is not None:
                relation_by_id[parsed] = relation
    main_game = _int_or_none(detail.get("parent_game"))
    if main_game is not None:
        relation_by_id[main_game] = "PARENT_GAME"
    parent_id = _int_or_none(detail.get("version_parent")) or int(provider_id)
    if parent_id != int(provider_id):
        relation_by_id[parent_id] = "VERSION_PARENT"

    with client(provider) as http:
        multi_queries = []
        if collection_ids:
            ids = ",".join(str(value) for value in collection_ids)
            multi_queries.append(f'query collections "collections" {{ fields games; where id = ({ids}); limit 50; }};')
        if franchise_ids:
            ids = ",".join(str(value) for value in franchise_ids)
            multi_queries.append(f'query franchises "franchises" {{ fields games; where id = ({ids}); limit 50; }};')
        if multi_queries:
            response = http.post(
                "https://api.igdb.com/v4/multiquery",
                content=" ".join(multi_queries),
                headers=headers,
            )
            response.raise_for_status()
            for query_result in response.json():
                relation = "SERIES" if query_result.get("name") == "collections" else "FRANCHISE"
                for group in query_result.get("result", []):
                    for game_id in group.get("games", []):
                        parsed = _int_or_none(game_id)
                        if parsed is not None:
                            relation_by_id.setdefault(parsed, relation)

        version_response = http.post(
            "https://api.igdb.com/v4/game_versions",
            content=f"fields game,games; where game = {parent_id}; limit 10;",
            headers=headers,
        )
        version_response.raise_for_status()
        for version_group in version_response.json():
            for game_id in version_group.get("games", []):
                parsed = _int_or_none(game_id)
                if parsed is not None:
                    relation_by_id[parsed] = "VERSION"

        relation_by_id.pop(int(provider_id), None)
        if not relation_by_id:
            return empty_structure(provider.provider_key)
        ids = ",".join(str(value) for value in sorted(relation_by_id))
        fields = "name,first_release_date,cover.image_id,url,version_title"
        games_response = http.post(
            "https://api.igdb.com/v4/games",
            content=f"fields {fields}; where id = ({ids}); limit 100;",
            headers=headers,
        )
        games_response.raise_for_status()
        games = games_response.json()

    related = []
    for game in games:
        game_id = _int_or_none(game.get("id"))
        if game_id is None:
            continue
        image_id = str((game.get("cover") or {}).get("image_id") or "")
        related.append(
            {
                "source": {"id": str(game_id), "url": str(game.get("url") or "")},
                "title": game.get("name") or "제목 없음",
                "subtitle": str(game.get("version_title") or ""),
                "original_title": None,
                "relation": relation_by_id.get(game_id, "OTHER"),
                "media_type": "game",
                "poster_url": (
                    f"https://images.igdb.com/igdb/image/upload/t_cover_big_2x/{image_id}.jpg" if image_id else ""
                ),
                "release_year": _year_from_timestamp(game.get("first_release_date")),
            }
        )
    related.sort(key=lambda item: (item["release_year"] or 9999, item["title"]))
    result = empty_structure(provider.provider_key, "series")
    result["related"] = related
    return result


def _tmdb_related(item: dict[str, Any], relation: RelationCode) -> dict[str, Any]:
    release_date = str(item.get("release_date") or item.get("first_air_date") or "")
    media_type = str(item.get("media_type") or "movie")
    item_id = str(item.get("id") or "")
    return {
        "source": {"id": item_id, "url": f"https://www.themoviedb.org/{media_type}/{item_id}" if item_id else ""},
        "title": item.get("title") or item.get("name") or "제목 없음",
        "subtitle": item.get("original_title") or item.get("original_name") or "",
        "original_title": original_title("tmdb", media_type, item),
        "relation": relation,
        "media_type": media_type,
        "poster_url": _tmdb_image(item.get("poster_path"), "w500"),
        "release_year": _int_or_none(release_date[:4]) if release_date else None,
    }


def _tmdb_recommendations(
    http,
    provider_id: str,
    media_type: str,
    headers: dict[str, str],
    auth_params: dict[str, Any],
    locale: str,
) -> list[dict[str, Any]]:
    response = http.get(
        f"https://api.themoviedb.org/3/{media_type}/{provider_id}/recommendations",
        params={**auth_params, "language": locale, "page": 1},
        headers=headers,
    )
    response.raise_for_status()
    return [
        _tmdb_related({**item, "media_type": media_type}, "RECOMMENDATION")
        for item in response.json().get("results", [])[:20]
        if isinstance(item, dict) and str(item.get("id")) != provider_id
    ]


def _tmdb_image(path: Any, size: str) -> str:
    return f"https://image.tmdb.org/t/p/{size}{path}" if path else ""


def _anilist_date(value: Any) -> str:
    if not isinstance(value, dict) or not value.get("year"):
        return ""
    year = int(value["year"])
    month = int(value.get("month") or 1)
    day = int(value.get("day") or 1)
    return f"{year:04d}-{month:02d}-{day:02d}"


def _year_from_timestamp(value: Any) -> int | None:
    parsed = _int_or_none(value)
    if not parsed:
        return None
    return datetime.fromtimestamp(parsed, tz=timezone.utc).year


def _ids_from_expanded(value: Any) -> list[int]:
    if not isinstance(value, list):
        return []
    result = []
    for item in value:
        parsed = _int_or_none(item.get("id") if isinstance(item, dict) else item)
        if parsed is not None:
            result.append(parsed)
    return result


def _igdb_headers(provider: ProviderConfig) -> dict[str, str]:
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ProviderSearchError("IGDB client_id is required")
    if not access_token:
        client_secret = credentials.get("client_secret")
        if not client_secret:
            raise ProviderSearchError("IGDB client_secret or access_token is required")
        access_token = fetch_igdb_token(provider, client_id, client_secret)
    return {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }


def _text_value(value: Any) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        return str(value.get("value") or "")
    return ""


def _int_or_none(value: Any) -> int | None:
    try:
        return int(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _date(value: Any) -> dict | None:
    parsed = publication_date(value)
    return None if parsed is MISSING else parsed


def _rating(value: Any) -> dict | None:
    """A TMDB average out of 10; 0 means nobody rated it yet."""
    try:
        score = float(value)
    except (TypeError, ValueError):
        return None
    return {"value": score, "scale": 10} if 0 < score <= 10 else None
