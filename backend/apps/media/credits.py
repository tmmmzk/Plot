"""Store, migrate and restore the credits domain without touching user tracking data."""

import copy
import logging
from typing import Any

from pydantic import ValidationError

from apps.providers.credit_types import StoredCredits
from apps.providers.credits import CREDITS_VERSION, CreditsParseError, _ref, provider_credits, public_credits

logger = logging.getLogger(__name__)


def stored_credits(metadata: dict) -> dict | None:
    catalog = metadata.get("catalog")
    return catalog.get("credits") if isinstance(catalog, dict) else None


def set_credits(metadata: dict, value: dict | None) -> dict:
    result = copy.deepcopy(metadata)
    catalog = result.get("catalog", {})
    versions = result.get("contract_versions", {})
    if not isinstance(catalog, dict) or not isinstance(versions, dict):
        raise ValueError("Invalid catalog metadata")
    result["catalog"] = {**catalog, "credits": value or {"character_participations": None, "performances": None}}
    result["contract_versions"] = {**versions, "credits": CREDITS_VERSION}
    normalized = result.get("normalized")
    if isinstance(normalized, dict):
        normalized.pop("characters", None)
        normalized.pop("catalog", None)
    return result


def credits_collected(metadata: dict) -> bool:
    """False for media without credits and for the placeholder stored after a failed fetch."""
    stored = stored_credits(metadata)
    return isinstance(stored, dict) and stored.get("performances") is not None


def ingest_credits(metadata: dict, provider: str, media_type: str, detail: dict) -> tuple[dict, bool]:
    """Only a successfully parsed list replaces facts, including a successfully empty list."""
    try:
        value = provider_credits(provider, media_type, detail)
    except (CreditsParseError, ValidationError) as exc:
        # The error reports paths only. Do not log names, raw responses or backup contents.
        location = str(exc) if isinstance(exc, CreditsParseError) else "credits.schema"
        logger.warning("Credits rejected: provider=%s location=%s", provider, location)
        return metadata, False
    if value is None:
        return metadata, False
    return set_credits(metadata, value), True


def credits_payload(provider: str, media_type: str, metadata: dict) -> dict:
    return public_credits(provider, media_type, stored_credits(metadata))


def _legacy_credits(provider: str, media_type: str, old: Any) -> dict:
    characters, performances = [], []
    for item in old if isinstance(old, list) else []:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            continue
        if provider == "anilist":
            ref = _ref(provider, "character", item.get("provider_id"))
            character = {"ref": ref, "name": name, "native_name": None, "image_url": item.get("image_url") or None, "external_url": f"https://anilist.co/character/{ref['provider_id']}" if ref else None}
            role = item.get("role")
            characters.append({"character": character, "participation_role": role if role in {"MAIN", "SUPPORTING", "BACKGROUND"} else "unknown", "source_role": role or None})
            actors = item.get("voice_actors")
            if not isinstance(actors, list):
                actors = [{"id": item.get("voice_actor_id"), "name": item.get("voice_actor_name"), "image_url": item.get("voice_actor_image_url")}]
            for actor in actors:
                if not isinstance(actor, dict) or not isinstance(actor.get("name"), str) or not actor["name"].strip():
                    continue
                actor_ref = _ref(provider, "person", actor.get("id"))
                performances.append({"performer": {"ref": actor_ref, "name": actor["name"], "native_name": actor.get("native_name") or None, "image_url": actor.get("image_url") or None, "external_url": actor.get("external_url") or (f"https://anilist.co/staff/{actor_ref['provider_id']}" if actor_ref else None)}, "character_ref": ref, "character_name": name, "performance_type": "voice", "language": "ja", "source_credit_id": None, "episode_count": None})
        elif provider == "tmdb":
            actor_name = item.get("voice_actor_name")
            if not isinstance(actor_name, str) or not actor_name.strip():
                continue
            ref = _ref(provider, "person", item.get("provider_id") or item.get("voice_actor_id"))
            count = item.get("episode_count")
            count = count if isinstance(count, int) and not isinstance(count, bool) and count >= 0 else None
            performances.append({"performer": {"ref": ref, "name": actor_name, "native_name": None, "image_url": item.get("image_url") or None, "external_url": f"https://www.themoviedb.org/person/{ref['provider_id']}" if ref else None}, "character_ref": None, "character_name": name if name != actor_name else None, "performance_type": "unknown", "language": None, "source_credit_id": item.get("credit_id") or None, "episode_count": count})
    # The old normalizer wrote [] by default, so an empty legacy list does not prove an empty cast.
    found = bool(characters or performances)
    return StoredCredits.model_validate({
        "character_participations": {"items": characters, "coverage": "unknown", "language_filter": None} if provider == "anilist" and found else None,
        "performances": {"items": performances, "coverage": "unknown", "language_filter": "ja" if provider == "anilist" else None} if provider in {"anilist", "tmdb"} and found else None,
    }).model_dump()


def migrate_credits(provider: str, media_type: str, metadata: dict) -> tuple[dict, str]:
    """The only reader of legacy normalized credits; used by backfill and versioned backups."""
    versions = metadata.get("contract_versions", {})
    if not isinstance(versions, dict) or any(key != "credits" or type(value) is not int or value != CREDITS_VERSION for key, value in versions.items()):
        raise ValueError("Unsupported catalog domain version")
    if "credits" in versions:
        value = StoredCredits.model_validate(stored_credits(metadata)).model_dump()
        return set_credits(metadata, value), "current"
    raw = metadata.get("raw")
    try:
        value = provider_credits(provider, media_type, raw if isinstance(raw, dict) else {})
    except (CreditsParseError, ValidationError):
        value = None
    if value is not None:
        return set_credits(metadata, value), "converted"
    normalized = metadata.get("normalized")
    old = normalized.get("characters") if isinstance(normalized, dict) else None
    value = _legacy_credits(provider, media_type, old)
    result = set_credits(metadata, value)
    if old is not None:
        legacy = result.get("legacy", {})
        if not isinstance(legacy, dict):
            raise ValueError("Invalid legacy metadata")
        result["legacy"] = {**legacy, "credits": copy.deepcopy(old)}
    return result, "preserved"
