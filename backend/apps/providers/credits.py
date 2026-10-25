"""Convert credits only at provider ingestion, never by reinterpreting stored display fields."""

from typing import Any

from pydantic import ValidationError

from .credit_types import StoredCredits

CREDITS_VERSION = 1


class CreditsParseError(ValueError):
    """A response contained a credits list, but it cannot safely replace the previous list."""


def _text(value: Any, path: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise CreditsParseError(path)
    return value.strip() or None


def _mapping(value: Any, path: str) -> dict:
    if not isinstance(value, dict):
        raise CreditsParseError(path)
    return value


def _list(value: Any, path: str) -> list:
    if not isinstance(value, list):
        raise CreditsParseError(path)
    return value


def entity_ref(provider: str, kind: str, value: Any) -> dict | None:
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return None
    text = str(value)
    if len(text) > 120 or not text.isascii() or not text.isdigit() or int(text) <= 0:
        return None
    return {"provider": provider, "entity_type": kind, "provider_id": str(int(text))}


def _anilist_entity(node: Any, kind: str, path: str) -> dict:
    node = _mapping(node, path)
    names = _mapping(node.get("name"), f"{path}.name")
    name = next((_text(names.get(key), f"{path}.name.{key}") for key in ("userPreferred", "full", "native") if names.get(key)), None)
    if not name:
        raise CreditsParseError(f"{path}.name")
    image = node.get("image")
    if image is not None:
        image = _mapping(image, f"{path}.image")
    image_url = next((_text((image or {}).get(key), f"{path}.image.{key}") for key in ("extraLarge", "large", "medium") if (image or {}).get(key)), None)
    ref = entity_ref("anilist", kind, node.get("id"))
    external = _text(node.get("siteUrl"), f"{path}.siteUrl")
    if not external and ref:
        external = f"https://anilist.co/{'character' if kind == 'character' else 'staff'}/{ref['provider_id']}"
    return {"ref": ref, "name": name, "native_name": _text(names.get("native"), f"{path}.name.native"), "image_url": image_url, "external_url": external}


def _anilist(raw: dict) -> dict | None:
    if "characters" not in raw:
        return None
    connection = _mapping(raw["characters"], "characters")
    if "edges" not in connection:
        return None
    characters, performances = [], []
    for index, value in enumerate(_list(connection["edges"], "characters.edges")):
        path = f"characters.edges[{index}]"
        edge = _mapping(value, path)
        character = _anilist_entity(edge.get("node"), "character", f"{path}.node")
        role = _text(edge.get("role"), f"{path}.role")
        characters.append({"character": character, "participation_role": role if role in {"MAIN", "SUPPORTING", "BACKGROUND"} else "unknown", "source_role": role})
        for actor_index, actor in enumerate(_list(edge.get("voiceActors"), f"{path}.voiceActors")):
            performances.append({
                "performer": _anilist_entity(actor, "person", f"{path}.voiceActors[{actor_index}]"),
                "character_ref": character["ref"], "character_name": character["name"],
                "performance_type": "voice", "language": "ja", "source_credit_id": None, "episode_count": None,
            })
    info = connection.get("pageInfo")
    has_next = info.get("hasNextPage") if isinstance(info, dict) else None
    coverage = "complete" if has_next is False else "partial" if has_next is True else "unknown"
    return {
        "character_participations": {"items": characters, "coverage": coverage, "language_filter": None},
        "performances": {"items": performances, "coverage": coverage, "language_filter": "ja"},
    }


def _tmdb(raw: dict, media_type: str) -> dict | None:
    key = "aggregate_credits" if media_type == "tv" else "credits"
    if key not in raw:
        return None
    connection = _mapping(raw[key], key)
    if "cast" not in connection:
        return None
    performances = []
    for index, value in enumerate(_list(connection["cast"], f"{key}.cast")):
        path = f"{key}.cast[{index}]"
        person = _mapping(value, path)
        name = _text(person.get("name"), f"{path}.name")
        if not name:
            raise CreditsParseError(f"{path}.name")
        ref = entity_ref("tmdb", "person", person.get("id"))
        profile = _text(person.get("profile_path"), f"{path}.profile_path")
        performer = {
            "ref": ref, "name": name, "native_name": _text(person.get("original_name"), f"{path}.original_name"),
            "image_url": f"https://image.tmdb.org/t/p/w342{profile}" if profile else None,
            "external_url": f"https://www.themoviedb.org/person/{ref['provider_id']}" if ref else None,
        }
        roles = _list(person.get("roles"), f"{path}.roles") if media_type == "tv" else [person]
        if media_type == "tv" and not roles:
            roles = [{}]  # Preserve a known performer even when no named role was supplied.
        for role_index, value in enumerate(roles):
            role_path = f"{path}.roles[{role_index}]" if media_type == "tv" else path
            role = _mapping(value, role_path)
            count = role.get("episode_count") if media_type == "tv" else None
            if count is not None and (isinstance(count, bool) or not isinstance(count, int) or count < 0):
                raise CreditsParseError(f"{role_path}.episode_count")
            performances.append({
                "performer": performer, "character_ref": None, "character_name": _text(role.get("character"), f"{role_path}.character"),
                "performance_type": "unknown", "language": None,
                "source_credit_id": _text(role.get("credit_id"), f"{role_path}.credit_id"), "episode_count": count,
            })
    return {"character_participations": None, "performances": {"items": performances, "coverage": "complete", "language_filter": None}}


def provider_credits(provider: str, media_type: str, raw: dict) -> dict | None:
    if provider == "anilist" and media_type in {"anime", "manga"}:
        value = _anilist(raw)
    elif provider == "tmdb" and media_type in {"movie", "tv"}:
        value = _tmdb(raw, media_type)
    else:
        return None
    return StoredCredits.model_validate(value).model_dump() if value is not None else None


# How many characters and performers a work's response carries; the rest are read page by page.
CREDIT_PREVIEW = 12


def ref_key(ref: dict | None) -> tuple | None:
    return (ref["provider"], ref["entity_type"], ref["provider_id"]) if ref else None


def credit_groups(stored: dict | None) -> tuple[list[dict], list[dict]]:
    """Characters with the performances that play them, and the other performances by performer.

    Entities without an ID are never joined by name: two people or characters can share one.
    """
    stored = stored if isinstance(stored, dict) else {}
    participations = (stored.get("character_participations") or {}).get("items") or []
    characters = [{**participation, "performances": []} for participation in participations]
    by_character = {ref_key(item["character"]["ref"]): item for item in characters if item["character"]["ref"]}
    performers: list[dict] = []
    by_performer: dict[tuple, dict] = {}
    for credit in (stored.get("performances") or {}).get("items") or []:
        character = by_character.get(ref_key(credit["character_ref"])) if credit["character_ref"] else None
        if character is not None:
            character["performances"].append(credit)
            continue
        key = ref_key(credit["performer"]["ref"])
        group = by_performer.get(key) if key else None
        if group is None:
            group = {"performer": credit["performer"], "performances": []}
            performers.append(group)
            if key:
                by_performer[key] = group
        group["performances"].append(credit)
    return characters, performers


def public_credits(provider: str, media_type: str, stored: dict | None) -> dict:
    supported = provider in {"anilist", "tmdb"} and media_type in ({"anime", "manga"} if provider == "anilist" else {"movie", "tv"})
    characters, performers = credit_groups(stored)
    result = {}
    for key, source, groups in (("characters", "character_participations", characters), ("performers", "performances", performers)):
        collection = stored.get(source) if isinstance(stored, dict) else None
        can_request = supported and (source == "performances" or provider == "anilist")
        result[key] = {
            "items": groups[:CREDIT_PREVIEW],
            "total": len(groups),
            "coverage": collection["coverage"] if collection else "unknown",
            "availability": "available" if collection is not None else "not_requested" if can_request else "unavailable",
        }
    return result


def credit_matches(group: dict, query: str) -> bool:
    """A character or performer whose name, or a name in its performances, contains the query."""
    needle = query.casefold()
    entity = group.get("character") or group["performer"]
    names = [entity["name"], entity.get("native_name") or ""]
    for credit in group["performances"]:
        names += [credit["performer"]["name"], credit["performer"].get("native_name") or "", credit.get("character_name") or ""]
    return any(needle in name.casefold() for name in names if name)


def response_credits(provider: str, media_type: str, raw: dict) -> dict:
    try:
        stored = provider_credits(provider, media_type, raw)
    except (CreditsParseError, ValidationError):
        stored = None
    return public_credits(provider, media_type, stored)
