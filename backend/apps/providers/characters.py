from __future__ import annotations

import re
from datetime import date
from typing import Any

from django.conf import settings

from apps.providers.adapters.tmdb import _tmdb_auth, _tmdb_get
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.http_client import client
from apps.providers.types import ProviderSearchError

from .adapters.anilist import anilist_payload
from .models import ProviderConfig
from .normalization import clean_text, first_int, string_list, tmdb_image_url


class CharacterDetailNotFound(ProviderSearchError):
    pass


def fetch_character_detail(
    provider_key: str,
    *,
    entity_id: str,
    media_id: str,
    media_type: str,
    character_name: str,
    role: str = "",
    credit_id: str = "",
    episode_count: int | None = None,
) -> dict[str, Any]:
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or "details" not in provider.capabilities or provider_key not in {"anilist", "tmdb"}:
        raise CharacterDetailNotFound("Character provider is unavailable")

    key = cache_key(
        "character-detail",
        "v6",
        provider.provider_key,
        provider.updated_at.isoformat(),
        entity_id,
        media_id,
        media_type,
        character_name,
        role,
        credit_id,
        episode_count,
    )
    cached = cache_get(key)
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
        )
    else:
        detail = _fetch_tmdb_person(
            provider,
            entity_id=entity_id,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name,
            credit_id=credit_id,
            episode_count=episode_count,
        )

    ttl = int(getattr(settings, "PLOT_CHARACTER_DETAIL_CACHE_SECONDS", 2_592_000))
    cache_set(key, detail, max(3_600, ttl))
    return detail


def _numeric_id(value: Any) -> int | None:
    text = str(value or "").strip()
    return int(text) if len(text) <= 120 and text.isascii() and text.isdigit() and int(text) > 0 else None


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


def _anilist_age(value: Any) -> str:
    age = str(value or "").strip()
    return re.sub(r"(?<=\d)\s*[-–—]\s*$", "", age)


def _anilist_alternative_names(value: Any) -> list[dict[str, Any]]:
    name = value if isinstance(value, dict) else {}
    limit = 12
    aliases: dict[str, dict[str, Any]] = {}
    for field, spoiler in (("alternative", False), ("alternativeSpoiler", True)):
        for text in string_list(name.get(field), limit=limit):
            key = text.casefold()
            if key in aliases:
                aliases[key]["spoiler"] = aliases[key]["spoiler"] or spoiler
            else:
                aliases[key] = {"text": text, "spoiler": spoiler}

    regular = [alias for alias in aliases.values() if not alias["spoiler"]]
    spoilers = [alias for alias in aliases.values() if alias["spoiler"]][:limit]
    return [*regular[:limit - len(spoilers)], *spoilers]


def _plain_markdown(value: Any) -> str:
    text = clean_text(value)
    text = re.sub(r"!\[([^]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"(?<!\\)(?:\*\*|__|~~)", "", text)
    text = re.sub(r"(?<!\\)(?:\*|_)", "", text)
    return text.strip()


def _anilist_character_description(value: Any) -> tuple[str, str]:
    text = _plain_markdown(value)
    height = ""
    description_lines: list[str] = []
    for line in text.splitlines():
        match = re.fullmatch(r"\s*height\s*:\s*(.+?)\s*", line, flags=re.IGNORECASE)
        if match and not height:
            height = match.group(1)
            continue
        description_lines.append(line)
    return "\n".join(description_lines).strip(), height


def _anilist_payload(response: Any) -> dict[str, Any]:
    payload = anilist_payload(response, "AniList 캐릭터 정보를 불러오지 못했습니다")
    return payload.get("data") or {}


def _fetch_anilist_character(
    provider: ProviderConfig,
    *,
    entity_id: str,
    media_id: str,
    media_type: str,
    character_name: str,
    role: str,
) -> dict[str, Any]:
    character_id = _numeric_id(entity_id)
    if character_id is None:
        raise CharacterDetailNotFound("Character identifier is missing")

    query = """
    query CharacterDetail($characterId: Int!) {
      Character(id: $characterId) {
        id
        name { userPreferred full native alternative alternativeSpoiler }
        image { large medium }
        description(asHtml: false)
        gender
        dateOfBirth { year month day }
        age
        bloodType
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
    }
    """
    with client(provider) as http:
        data = _anilist_payload(http.post(
            "https://graphql.anilist.co",
            json={
                "query": query,
                "variables": {
                    "characterId": character_id,
                },
            },
        ))
    character = data.get("Character")
    if not isinstance(character, dict):
        raise CharacterDetailNotFound("Character was not found")
    name = character.get("name") if isinstance(character.get("name"), dict) else {}
    description, height = _anilist_character_description(character.get("description"))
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
            "participation_role": str(edge.get("characterRole") or "") or None,
            "character_name": None,
            "image_url": _image(node.get("coverImage")),
            "release_year": first_int((node.get("startDate") or {}).get("year")),
            "external_url": str(node.get("siteUrl") or ""),
        })

    return {
        "provider_key": "anilist",
        "entity_type": "character",
        "ref": {"provider": "anilist", "entity_type": "character", "provider_id": str(character["id"])},
        "name": _name(name) or character_name,
        "native_name": str(name.get("native") or ""),
        "alternative_names": _anilist_alternative_names(name),
        "role": role,
        "image_url": _image(character.get("image")),
        "description": description,
        "gender": str(character.get("gender") or ""),
        "birth_date": _partial_date(character.get("dateOfBirth")),
        "age": _anilist_age(character.get("age")),
        "height": height,
        "blood_type": str(character.get("bloodType") or ""),
        "episode_count": None,
        "external_url": str(character.get("siteUrl") or ""),
        "performer": None,
        "appearances": appearances,
    }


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
            "participation_role": None,
            "character_name": str(item.get("character") or "") or None,
            "image_url": tmdb_image_url(item.get("poster_path"), "w185"),
            "release_year": first_int(str(item.get("release_date") or item.get("first_air_date") or "")[:4]),
            "external_url": f"https://www.themoviedb.org/{media_type}/{provider_id}",
        })
        if len(appearances) >= 8:
            break
    return appearances


def _fetch_tmdb_person(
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
        raise CharacterDetailNotFound("Person identifier is missing")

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
        "entity_type": "person",
        "ref": {"provider": "tmdb", "entity_type": "person", "provider_id": str(person_id)},
        "name": performer["name"],
        "native_name": "",
        "alternative_names": [],
        "role": "",
        "image_url": performer["image_url"],
        "description": "",
        "gender": "",
        "birth_date": "",
        "age": "",
        "height": "",
        "blood_type": "",
        "episode_count": episode_count,
        "external_url": performer["external_url"],
        "performer": performer,
        "appearances": _tmdb_appearances(combined_credits),
    }
