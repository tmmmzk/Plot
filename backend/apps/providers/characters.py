from __future__ import annotations

from datetime import date
import re
from typing import Any

from django.conf import settings

from .models import ProviderConfig
from .normalization import clean_text, first_int, string_list, tmdb_image_url
from .search import (
    ProviderSearchError,
    _cache_get,
    _cache_key,
    _cache_set,
    _tmdb_auth,
    _tmdb_get,
    client,
)


class CharacterDetailNotFound(ProviderSearchError):
    pass


def fetch_character_detail(
    provider_key: str,
    *,
    entity_id: str = "",
    media_id: str,
    media_type: str,
    character_name: str,
    role: str = "",
    performer_id: str = "",
    credit_id: str = "",
    episode_count: int | None = None,
) -> dict[str, Any]:
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or "details" not in provider.capabilities or provider_key not in {"anilist", "tmdb"}:
        raise CharacterDetailNotFound("Character provider is unavailable")

    cache_key = _cache_key(
        "character-detail",
        "v1",
        provider.provider_key,
        provider.updated_at.isoformat(),
        entity_id,
        media_id,
        media_type,
        character_name,
        role,
        performer_id,
        credit_id,
        episode_count,
    )
    cached = _cache_get(cache_key)
    if isinstance(cached, dict):
        return cached

    if provider_key == "anilist":
        detail = _fetch_anilist_character(
            provider,
            entity_id=entity_id,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name,
            role=role,
            performer_id=performer_id,
        )
    else:
        detail = _fetch_tmdb_cast(
            provider,
            entity_id=entity_id,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name,
            credit_id=credit_id,
            episode_count=episode_count,
        )

    ttl = int(getattr(settings, "PLOT_CHARACTER_DETAIL_CACHE_SECONDS", 2_592_000))
    _cache_set(cache_key, detail, max(3_600, ttl))
    return detail


def _numeric_id(value: Any) -> int | None:
    text = str(value or "").strip()
    return int(text) if text.isdigit() else None


def _name(value: Any) -> str:
    if not isinstance(value, dict):
        return ""
    return str(value.get("userPreferred") or value.get("full") or value.get("native") or "").strip()


def _image(value: Any) -> str:
    if not isinstance(value, dict):
        return ""
    return str(value.get("extraLarge") or value.get("large") or value.get("medium") or "").strip()


def _partial_date(value: Any) -> str:
    if not isinstance(value, dict):
        return str(value or "").strip()
    year = first_int(value.get("year"))
    month = first_int(value.get("month"))
    day = first_int(value.get("day"))
    if year and month and day:
        return f"{year:04d}-{month:02d}-{day:02d}"
    if year and month:
        return f"{year:04d}-{month:02d}"
    if year:
        return str(year)
    if month and day:
        return f"{month:02d}-{day:02d}"
    return ""


def _plain_markdown(value: Any) -> str:
    text = clean_text(value)
    text = re.sub(r"!\[([^]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"(?<!\\)(?:\*\*|__|~~)", "", text)
    text = re.sub(r"(?<!\\)(?:\*|_)", "", text)
    return text.strip()


def _anilist_payload(response: Any) -> dict[str, Any]:
    response.raise_for_status()
    payload = response.json()
    if payload.get("errors"):
        raise ProviderSearchError(payload["errors"][0].get("message", "AniList character query failed"))
    return payload.get("data") or {}


def _resolve_anilist_ids(
    provider: ProviderConfig,
    *,
    media_id: str,
    media_type: str,
    character_name: str,
) -> tuple[int, int | None]:
    anilist_media_id = _numeric_id(media_id)
    anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
    if anilist_media_id is None or not anilist_type:
        raise CharacterDetailNotFound("Character identifier is missing")
    query = """
    query CharacterIdentity($mediaId: Int!, $type: MediaType!) {
      Media(id: $mediaId, type: $type) {
        characters(sort: [ROLE, RELEVANCE], perPage: 25) {
          edges {
            node { id name { userPreferred full native alternative } }
            voiceActors(language: JAPANESE, sort: [RELEVANCE]) { id }
          }
        }
      }
    }
    """
    with client(provider) as http:
        data = _anilist_payload(http.post(
            "https://graphql.anilist.co",
            json={"query": query, "variables": {"mediaId": anilist_media_id, "type": anilist_type}},
        ))
    target = character_name.strip().casefold()
    edges = (((data.get("Media") or {}).get("characters") or {}).get("edges") or [])
    for edge in edges:
        node = edge.get("node") if isinstance(edge, dict) else {}
        names = node.get("name") if isinstance(node, dict) else {}
        candidates = [names.get("userPreferred"), names.get("full"), names.get("native"), *(names.get("alternative") or [])]
        if target not in {str(item or "").strip().casefold() for item in candidates}:
            continue
        voice_actors = edge.get("voiceActors") if isinstance(edge.get("voiceActors"), list) else []
        staff_id = _numeric_id(voice_actors[0].get("id")) if voice_actors and isinstance(voice_actors[0], dict) else None
        character_id = _numeric_id(node.get("id"))
        if character_id is not None:
            return character_id, staff_id
    raise CharacterDetailNotFound("Character was not found in this media")


def _fetch_anilist_character(
    provider: ProviderConfig,
    *,
    entity_id: str,
    media_id: str,
    media_type: str,
    character_name: str,
    role: str,
    performer_id: str,
) -> dict[str, Any]:
    character_id = _numeric_id(entity_id)
    staff_id = _numeric_id(performer_id)
    if character_id is None:
        character_id, resolved_staff_id = _resolve_anilist_ids(
            provider,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name,
        )
        staff_id = staff_id or resolved_staff_id

    query = """
    query CharacterDetail($characterId: Int!, $staffId: Int, $includeStaff: Boolean!) {
      Character(id: $characterId) {
        id
        name { userPreferred full native alternative }
        image { large medium }
        description(asHtml: false)
        gender
        dateOfBirth { year month day }
        age
        bloodType
        favourites
        siteUrl
        media(sort: [POPULARITY_DESC], perPage: 8) {
          edges {
            characterRole
            node {
              id
              type
              title { userPreferred english native }
              coverImage { medium }
              startDate { year }
              siteUrl
            }
          }
        }
      }
      Staff(id: $staffId) @include(if: $includeStaff) {
        id
        name { userPreferred full native alternative }
        languageV2
        image { large medium }
        description(asHtml: false)
        primaryOccupations
        gender
        dateOfBirth { year month day }
        dateOfDeath { year month day }
        age
        yearsActive
        homeTown
        bloodType
        siteUrl
      }
    }
    """
    with client(provider) as http:
        data = _anilist_payload(http.post(
            "https://graphql.anilist.co",
            json={
                "query": query,
                "variables": {
                    "characterId": character_id,
                    "staffId": staff_id,
                    "includeStaff": staff_id is not None,
                },
            },
        ))
    character = data.get("Character")
    if not isinstance(character, dict):
        raise CharacterDetailNotFound("Character was not found")
    name = character.get("name") if isinstance(character.get("name"), dict) else {}
    media_edges = (((character.get("media") or {}).get("edges")) or [])
    appearances = []
    for edge in media_edges:
        node = edge.get("node") if isinstance(edge, dict) else {}
        title = node.get("title") if isinstance(node, dict) else {}
        if not node or not _name(title):
            continue
        appearances.append({
            "provider_id": str(node.get("id") or ""),
            "title": _name(title),
            "subtitle": str(title.get("native") or ""),
            "media_type": str(node.get("type") or "").lower(),
            "role": str(edge.get("characterRole") or ""),
            "image_url": _image(node.get("coverImage")),
            "release_year": first_int((node.get("startDate") or {}).get("year")),
            "external_url": str(node.get("siteUrl") or ""),
        })

    return {
        "provider_key": "anilist",
        "entity_type": "character",
        "name": _name(name) or character_name,
        "native_name": str(name.get("native") or ""),
        "alternative_names": string_list(name.get("alternative"), limit=12),
        "role": role,
        "image_url": _image(character.get("image")),
        "description": _plain_markdown(character.get("description")),
        "gender": str(character.get("gender") or ""),
        "birth_date": _partial_date(character.get("dateOfBirth")),
        "age": str(character.get("age") or ""),
        "blood_type": str(character.get("bloodType") or ""),
        "favourites": first_int(character.get("favourites")),
        "episode_count": None,
        "external_url": str(character.get("siteUrl") or ""),
        "performer": _anilist_staff_payload(data.get("Staff")),
        "appearances": appearances,
    }


def _anilist_staff_payload(staff: Any) -> dict[str, Any] | None:
    if not isinstance(staff, dict):
        return None
    name = staff.get("name") if isinstance(staff.get("name"), dict) else {}
    years = [str(value) for value in (staff.get("yearsActive") or []) if first_int(value)]
    return {
        "name": _name(name),
        "native_name": str(name.get("native") or ""),
        "image_url": _image(staff.get("image")),
        "description": _plain_markdown(staff.get("description")),
        "language": str(staff.get("languageV2") or ""),
        "gender": str(staff.get("gender") or ""),
        "birth_date": _partial_date(staff.get("dateOfBirth")),
        "death_date": _partial_date(staff.get("dateOfDeath")),
        "age": str(staff.get("age") or ""),
        "home_town": str(staff.get("homeTown") or ""),
        "blood_type": str(staff.get("bloodType") or ""),
        "occupations": string_list(staff.get("primaryOccupations"), limit=8),
        "years_active": "–".join(years),
        "external_url": str(staff.get("siteUrl") or ""),
    }


def _tmdb_cast_identity(cast: list[Any], character_name: str) -> tuple[int, str, str, int | None]:
    target = character_name.strip().casefold()
    for person in cast:
        if not isinstance(person, dict):
            continue
        roles = person.get("roles") if isinstance(person.get("roles"), list) else []
        role_entries = roles or [{
            "character": person.get("character"),
            "credit_id": person.get("credit_id"),
            "episode_count": None,
        }]
        candidates = {str(person.get("name") or "").strip().casefold()}
        candidates.update(str(item.get("character") or "").strip().casefold() for item in role_entries if isinstance(item, dict))
        if target not in candidates:
            continue
        person_id = _numeric_id(person.get("id"))
        if person_id is None:
            continue
        matched_role = next(
            (item for item in role_entries if str(item.get("character") or "").strip().casefold() == target),
            role_entries[0],
        )
        return (
            person_id,
            str(matched_role.get("credit_id") or ""),
            str(matched_role.get("character") or character_name),
            first_int(matched_role.get("episode_count")),
        )
    raise CharacterDetailNotFound("Cast member was not found in this media")


def _resolve_tmdb_cast(
    provider: ProviderConfig,
    *,
    media_id: str,
    media_type: str,
    character_name: str,
) -> tuple[int, str, str, int | None]:
    tmdb_media_id = _numeric_id(media_id)
    if tmdb_media_id is None or media_type not in {"movie", "tv"}:
        raise CharacterDetailNotFound("Cast identifier is missing")
    headers, auth_params = _tmdb_auth(provider)
    locale = str(provider.settings.get("locale", "ko-KR"))
    suffix = "aggregate_credits" if media_type == "tv" else "credits"
    with client(provider) as http:
        response = _tmdb_get(
            http,
            f"https://api.themoviedb.org/3/{media_type}/{tmdb_media_id}/{suffix}",
            params={**auth_params, "language": locale},
            headers=headers,
        )
    return _tmdb_cast_identity(response.json().get("cast") or [], character_name)


def _person_age(birth_date: str, death_date: str) -> str:
    if not birth_date:
        return ""
    try:
        born = date.fromisoformat(birth_date)
        end = date.fromisoformat(death_date) if death_date else date.today()
    except ValueError:
        return ""
    years = end.year - born.year - ((end.month, end.day) < (born.month, born.day))
    return str(years) if years >= 0 else ""


def _tmdb_appearances(credits: Any) -> list[dict[str, Any]]:
    cast = credits.get("cast") if isinstance(credits, dict) and isinstance(credits.get("cast"), list) else []
    ranked = sorted(
        (item for item in cast if isinstance(item, dict)),
        key=lambda item: (float(item.get("popularity") or 0), str(item.get("release_date") or item.get("first_air_date") or "")),
        reverse=True,
    )
    appearances: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in ranked:
        media_type = str(item.get("media_type") or "")
        provider_id = str(item.get("id") or "")
        key = (media_type, provider_id)
        if media_type not in {"movie", "tv"} or not provider_id or key in seen:
            continue
        seen.add(key)
        appearances.append({
            "provider_id": provider_id,
            "title": str(item.get("title") or item.get("name") or ""),
            "subtitle": str(item.get("original_title") or item.get("original_name") or ""),
            "media_type": media_type,
            "role": str(item.get("character") or ""),
            "image_url": tmdb_image_url(item.get("poster_path"), "w185"),
            "release_year": first_int(str(item.get("release_date") or item.get("first_air_date") or "")[:4]),
            "external_url": f"https://www.themoviedb.org/{media_type}/{provider_id}",
        })
        if len(appearances) >= 8:
            break
    return appearances


def _fetch_tmdb_cast(
    provider: ProviderConfig,
    *,
    entity_id: str,
    media_id: str,
    media_type: str,
    character_name: str,
    credit_id: str,
    episode_count: int | None,
) -> dict[str, Any]:
    person_id = _numeric_id(entity_id)
    if person_id is None:
        person_id, resolved_credit_id, resolved_name, resolved_episode_count = _resolve_tmdb_cast(
            provider,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name,
        )
        credit_id = credit_id or resolved_credit_id
        character_name = resolved_name or character_name
        episode_count = episode_count if episode_count is not None else resolved_episode_count

    headers, auth_params = _tmdb_auth(provider)
    locale = str(provider.settings.get("locale", "ko-KR"))
    params = {**auth_params, "language": locale, "append_to_response": "combined_credits"}
    with client(provider) as http:
        response = _tmdb_get(
            http,
            f"https://api.themoviedb.org/3/person/{person_id}",
            params=params,
            headers=headers,
        )
        person = response.json()
        if _numeric_id(person.get("id")) is None:
            raise CharacterDetailNotFound("Cast member was not found")
        fallback_locale = str(provider.settings.get("fallback_locale", "en-US"))
        if fallback_locale and fallback_locale != locale and not person.get("biography"):
            fallback = _tmdb_get(
                http,
                f"https://api.themoviedb.org/3/person/{person_id}",
                params={**auth_params, "language": fallback_locale},
                headers=headers,
            ).json()
            person["biography"] = fallback.get("biography") or ""

    combined_credits = person.get("combined_credits") if isinstance(person.get("combined_credits"), dict) else {}
    selected_credit = next(
        (item for item in combined_credits.get("cast", []) if isinstance(item, dict) and item.get("credit_id") == credit_id),
        None,
    )
    selected_name = str((selected_credit or {}).get("character") or character_name or person.get("name") or "")
    birthday = str(person.get("birthday") or "")
    deathday = str(person.get("deathday") or "")
    gender = {1: "Female", 2: "Male", 3: "Non-binary"}.get(first_int(person.get("gender")), "")
    performer = {
        "name": str(person.get("name") or ""),
        "native_name": str(person.get("original_name") or ""),
        "image_url": tmdb_image_url(person.get("profile_path"), "h632"),
        "description": clean_text(person.get("biography")),
        "language": "",
        "gender": gender,
        "birth_date": birthday,
        "death_date": deathday,
        "age": _person_age(birthday, deathday),
        "home_town": str(person.get("place_of_birth") or ""),
        "blood_type": "",
        "occupations": string_list([person.get("known_for_department")], limit=4),
        "years_active": "",
        "external_url": f"https://www.themoviedb.org/person/{person_id}",
    }
    return {
        "provider_key": "tmdb",
        "entity_type": "cast",
        "name": selected_name,
        "native_name": "",
        "alternative_names": [],
        "role": "CAST",
        "image_url": performer["image_url"],
        "description": "",
        "gender": "",
        "birth_date": "",
        "age": "",
        "blood_type": "",
        "favourites": None,
        "episode_count": episode_count,
        "external_url": performer["external_url"],
        "performer": performer,
        "appearances": _tmdb_appearances(combined_credits),
    }
