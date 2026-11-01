from __future__ import annotations

import re
from typing import Any

from apps.providers.titles import original_title

from django.conf import settings

from apps.providers.adapters.tmdb import tmdb_auth, tmdb_get
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.http_client import client
from apps.providers.types import ProviderSearchError

from .adapters.anilist import anilist_payload
from .catalog_settings import TMDB_FALLBACK_LOCALE, provider_language, tmdb_locale
from .classification import classified_summary
from .models import ProviderConfig
from .normalization import clean_text, first_int, string_list, tmdb_image_url
from .publication import publication_date
from .types import PartialDate


class CharacterDetailNotFound(ProviderSearchError):
    pass


def fetch_character_detail(provider_key: str, *, entity_id: str) -> dict[str, Any]:
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or "details" not in provider.capabilities or provider_key not in {"anilist", "tmdb"}:
        raise CharacterDetailNotFound("Character provider is unavailable")

    # One entry per entity: the same person opened from different works shares it, in each metadata language.
    # v9: appearances are work summaries.
    key = cache_key(
        "character-detail", "v11", provider.provider_key, provider.updated_at.isoformat(),
        provider_language(provider.provider_key), entity_id,
    )
    cached = cache_get(key)
    if isinstance(cached, dict):
        return cached

    if provider_key == "anilist":
        detail = _fetch_anilist_character(provider, entity_id=entity_id)
    else:
        detail = _fetch_tmdb_person(provider, entity_id=entity_id)

    ttl = int(getattr(settings, "PLOT_CHARACTER_DETAIL_CACHE_SECONDS", 2_592_000))
    cache_set(key, detail, max(3_600, ttl))
    return detail


def _optional(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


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


def _date(value: str, precision: str) -> dict[str, str] | None:
    """A date as far as the provider gave it, or None when it is no calendar date."""
    try:
        return PartialDate(value=value, precision=precision).model_dump()
    except ValueError:
        return None


def _tmdb_date(value: Any) -> dict[str, str] | None:
    """A TMDB date as far as it is given: a year alone stays a year, and an odd form is kept as text."""
    parsed = publication_date(value)
    return parsed if isinstance(parsed, dict) else None


def _anilist_date(value: Any) -> dict[str, str] | None:
    """AniList's fuzzy date: a birthday often has a month and day but no year."""
    if not isinstance(value, dict):
        return None
    year = first_int(value.get("year"))
    month = first_int(value.get("month"))
    day = first_int(value.get("day"))
    if year and month and day:
        return _date(f"{year:04d}-{month:02d}-{day:02d}", "day")
    if year and month:
        return _date(f"{year:04d}-{month:02d}", "month")
    if year:
        return _date(f"{year:04d}", "year")
    if month and day:
        return _date(f"--{month:02d}-{day:02d}", "month_day")
    return None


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


def _fetch_anilist_character(provider: ProviderConfig, *, entity_id: str) -> dict[str, Any]:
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
              format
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
    if not _name(name):
        raise CharacterDetailNotFound("Character has no name")
    description, height = _anilist_character_description(character.get("description"))
    media_edges = (((character.get("media") or {}).get("edges")) or [])
    appearances = []
    for edge in media_edges:
        node = edge.get("node") if isinstance(edge, dict) else {}
        title = node.get("title") if isinstance(node, dict) else {}
        if not node or not _name(title):
            continue
        media_type = str(node.get("type") or "").lower()
        appearances.append({
            **classified_summary(
                node,
                provider="anilist",
                provider_id=str(node.get("id") or ""),
                url=str(node.get("siteUrl") or ""),
                title=_name(title),
                original_title=original_title("anilist", media_type, node),
                media_type=media_type,
                release_year=first_int((node.get("startDate") or {}).get("year")),
                poster_url=_image(node.get("coverImage")),
            ),
            "participation_role": str(edge.get("characterRole") or "") or None,
            "character_name": None,
        })

    return {
        "entity_type": "character",
        "ref": {"provider": "anilist", "entity_type": "character", "provider_id": str(character["id"])},
        "name": _name(name),
        "native_name": _optional(name.get("native")),
        "alternative_names": _anilist_alternative_names(name),
        "image_url": _optional(_image(character.get("image"))),
        "description": _optional(description),
        "gender": _optional(character.get("gender")),
        "birth_date": _anilist_date(character.get("dateOfBirth")),
        "age": _optional(_anilist_age(character.get("age"))),
        "height": _optional(height),
        "blood_type": _optional(character.get("bloodType")),
        "external_url": _optional(character.get("siteUrl")),
        "appearances": appearances,
    }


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
            **classified_summary(
                item,
                provider="tmdb",
                provider_id=provider_id,
                url=f"https://www.themoviedb.org/{media_type}/{provider_id}",
                title=str(item.get("title") or item.get("name") or ""),
                original_title=original_title("tmdb", media_type, item),
                media_type=media_type,
                release_year=first_int(str(item.get("release_date") or item.get("first_air_date") or "")[:4]),
                poster_url=tmdb_image_url(item.get("poster_path"), "w185"),
            ),
            "participation_role": None,
            "character_name": str(item.get("character") or "") or None,
        })
        if len(appearances) >= 8:
            break
    return appearances


def _fetch_tmdb_person(provider: ProviderConfig, *, entity_id: str) -> dict[str, Any]:
    person_id = _numeric_id(entity_id)
    if person_id is None:
        raise CharacterDetailNotFound("Person identifier is missing")

    headers, auth_params = tmdb_auth(provider)
    locale = tmdb_locale()
    params = {**auth_params, "language": locale, "append_to_response": "combined_credits"}
    with client(provider) as http:
        response = tmdb_get(
            http,
            f"https://api.themoviedb.org/3/person/{person_id}",
            params=params,
            headers=headers,
        )
        person = response.json()
        if _numeric_id(person.get("id")) is None:
            raise CharacterDetailNotFound("Cast member was not found")
        if TMDB_FALLBACK_LOCALE != locale and not person.get("biography"):
            fallback = tmdb_get(
                http,
                f"https://api.themoviedb.org/3/person/{person_id}",
                params={**auth_params, "language": TMDB_FALLBACK_LOCALE},
                headers=headers,
            ).json()
            person["biography"] = fallback.get("biography") or ""

    combined_credits = person.get("combined_credits") if isinstance(person.get("combined_credits"), dict) else {}
    name = str(person.get("name") or "").strip()
    if not name:
        raise CharacterDetailNotFound("Cast member has no name")
    return {
        "entity_type": "person",
        "ref": {"provider": "tmdb", "entity_type": "person", "provider_id": str(person_id)},
        "name": name,
        "image_url": _optional(tmdb_image_url(person.get("profile_path"), "h632")),
        "description": _optional(clean_text(person.get("biography"))),
        "gender": {1: "Female", 2: "Male", 3: "Non-binary"}.get(first_int(person.get("gender"))),
        "birth_date": _tmdb_date(person.get("birthday")),
        "death_date": _tmdb_date(person.get("deathday")),
        "home_town": _optional(person.get("place_of_birth")),
        "occupations": string_list([person.get("known_for_department")], limit=4),
        "external_url": f"https://www.themoviedb.org/person/{person_id}",
        "appearances": _tmdb_appearances(combined_credits),
    }
