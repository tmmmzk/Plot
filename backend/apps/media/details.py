"""Store, migrate and restore screen and game facts without touching user tracking data."""

import copy
import math

from apps.media.contract import validate_contract_versions
from apps.providers.detail_types import GameDetails, ScreenDetails
from apps.providers.detail_types import MAX_RUNTIME_MINUTES
from apps.providers.details import DETAILS_VERSION, GAME_TYPES, SCREEN_TYPES, apply_fields, merge_details, public_details
from apps.providers.normalization import first_float, first_int, language_code, string_list

DOMAINS = ("screen", "game")
SCREEN_MEDIA = {"movie", "tv", "anime"}
TIME_TO_BEAT_FIELDS = ("hastily", "normally", "completely")


def _owned_fields(provider: str, media_type: str) -> tuple[str, ...]:
    """Old normalized fields these contracts now represent; others stay where they were."""
    if (provider, media_type) in SCREEN_TYPES:
        # Only TMDB supplies an original language; another provider's old language stays where it was.
        return ("duration_minutes", "language") if provider == "tmdb" else ("duration_minutes",)
    if (provider, media_type) in GAME_TYPES:
        return ("platforms", "edition_title", *(f"time_to_beat_{key}_hours" for key in TIME_TO_BEAT_FIELDS), "time_to_beat_count")
    return ()


def stored_details(metadata: dict) -> dict:
    catalog = metadata.get("catalog") if isinstance(metadata.get("catalog"), dict) else {}
    return {
        "screen": ScreenDetails.model_validate(catalog["screen"]).model_dump() if catalog.get("screen") is not None else None,
        "game": GameDetails.model_validate(catalog["game"]).model_dump() if catalog.get("game") is not None else None,
    }


def details_current(metadata: dict) -> bool:
    versions = metadata.get("contract_versions", {})
    # A malformed value is not current; conversion then reports it through validate_contract_versions.
    return isinstance(versions, dict) and all(versions.get(domain) == DETAILS_VERSION for domain in DOMAINS)


def set_details(metadata: dict, value: dict) -> dict:
    validate_contract_versions(metadata)
    result = copy.deepcopy(metadata)
    catalog = result.get("catalog", {})
    versions = result.get("contract_versions", {})
    if not isinstance(catalog, dict) or not isinstance(versions, dict):
        raise ValueError("Invalid catalog metadata")
    result["catalog"] = {**catalog, "screen": value.get("screen"), "game": value.get("game")}
    result["contract_versions"] = {**versions, **dict.fromkeys(DOMAINS, DETAILS_VERSION)}
    stored_details(result)
    return result


def ingest_details(metadata: dict, provider: str, media_type: str, detail: dict) -> dict:
    """Merge the fields this response carries; other fields and failed fields stay."""
    if not details_current(metadata):
        # Media saved before these contracts keep what their stored raw already proved.
        metadata, _ = migrate_details(provider, media_type, metadata)
    return set_details(metadata, merge_details(provider, media_type, stored_details(metadata), detail))


def details_payload(provider: str, media_type: str, metadata: dict) -> dict:
    payload = public_details(provider, media_type, stored_details(metadata))
    if (provider, media_type) in SCREEN_TYPES or (provider, media_type) in GAME_TYPES:
        return payload
    # A work without these contracts (legacy jikan, manual entries) shows its old fields as legacy facts.
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    return _valid_fields(_legacy_value(provider, media_type, raw, normalized))


def _legacy_value(provider: str, media_type: str, raw: dict, normalized: dict) -> dict:
    """Old normalized values as received fields. The old normalizer wrote null or [] by default, so
    those are not evidence and stay unfetched."""
    contracted = (provider, media_type) in SCREEN_TYPES or (provider, media_type) in GAME_TYPES
    if (provider, media_type) in SCREEN_TYPES or (not contracted and media_type in SCREEN_MEDIA):
        screen = {"received": [], "runtime": None, "original_language": None}
        minutes = first_int(normalized.get("duration_minutes"))
        if minutes and minutes <= MAX_RUNTIME_MINUTES:
            film = media_type == "movie" or (raw.get("format") or normalized.get("media_format")) == "MOVIE"
            screen["runtime"] = {"minutes": minutes, "scope": "work" if film else "episode", "basis": "legacy"}
            screen["received"].append("runtime")
        # Of the contracted providers only TMDB had an original language; others keep their old field.
        code = language_code(normalized.get("language")) if provider == "tmdb" or not contracted else ""
        if code:
            screen["original_language"] = code
            screen["received"].append("original_language")
        return {"screen": screen, "game": None}
    if (provider, media_type) in GAME_TYPES or (not contracted and media_type == "game"):
        game = {"received": [], "platforms": [], "version_title": None, "time_to_beat": None}
        platforms = string_list(normalized.get("platforms"), limit=100)
        if platforms:
            game.update(platforms=platforms, received=["platforms"])
        if isinstance(normalized.get("edition_title"), str) and normalized["edition_title"].strip():
            game["version_title"] = normalized["edition_title"].strip()
            game["received"].append("version_title")
        hours = {key: first_float(normalized.get(f"time_to_beat_{key}_hours")) for key in TIME_TO_BEAT_FIELDS}
        hours = {key: value if value is not None and math.isfinite(value) and value > 0 else None for key, value in hours.items()}
        count = first_int(normalized.get("time_to_beat_count"))
        if any(value is not None for value in hours.values()) or count is not None:
            # Hours were rounded to a tenth; the seconds keep that value and say so.
            game["time_to_beat"] = {
                **{f"{key}_seconds": round(value * 3600) if value is not None else None for key, value in hours.items()},
                "sample_count": count, "basis": "legacy",
            }
            game["received"].append("time_to_beat")
        return {"screen": None, "game": game}
    return {"screen": None, "game": None}


def _valid_fields(value: dict) -> dict:
    """Drop an old field that fails its contract (NaN hours, out-of-range minutes) instead of failing the migration."""
    return {
        domain: apply_fields(model, None, {field: value[domain][field] for field in value[domain]["received"]})
        if value[domain] is not None else None
        for domain, model in (("screen", ScreenDetails), ("game", GameDetails))
    }


def migrate_details(provider: str, media_type: str, metadata: dict) -> tuple[dict, str]:
    """The only reader of the old normalized runtime/language/game fields; used by backfill and backups."""
    validate_contract_versions(metadata)
    if details_current(metadata):
        stored_details(metadata)
        return metadata, "current"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    legacy = _valid_fields(_legacy_value(provider, media_type, raw, normalized))
    # Raw fields win field by field; a field the raw cannot supply keeps the old value.
    value = merge_details(provider, media_type, legacy, raw)
    result = set_details(metadata, value)
    if isinstance(result.get("normalized"), dict):
        for key in _owned_fields(provider, media_type):
            result["normalized"].pop(key, None)
    used_legacy = (value["screen"] and (value["screen"]["runtime"] or {}).get("basis") == "legacy") or (
        value["game"] and (value["game"]["time_to_beat"] or {}).get("basis") == "legacy"
    )
    return result, "preserved" if used_legacy else "converted"


def previous_fields(provider: str, media_type: str, metadata: dict) -> dict:
    """The old normalized fields for the current facts, so a rollback keeps later refreshes."""
    stored = stored_details(metadata)
    screen, game = stored["screen"], stored["game"]
    fields: dict = {}
    if screen is not None:
        if "runtime" in screen["received"]:
            fields["duration_minutes"] = (screen["runtime"] or {}).get("minutes")
        if "original_language" in screen["received"]:
            fields["language"] = screen["original_language"] or ""
    if game is not None:
        if "platforms" in game["received"]:
            fields["platforms"] = game["platforms"]
        if "version_title" in game["received"]:
            fields["edition_title"] = game["version_title"] or ""
        if "time_to_beat" in game["received"]:
            times = game["time_to_beat"] or {}
            for key in TIME_TO_BEAT_FIELDS:
                seconds = times.get(f"{key}_seconds")
                fields[f"time_to_beat_{key}_hours"] = round(seconds / 3600, 1) if seconds is not None else None
            fields["time_to_beat_count"] = times.get("sample_count")
    return fields


def restore_details(provider: str, media_type: str, metadata: dict) -> dict:
    result = copy.deepcopy(metadata)
    if details_current(result):
        normalized = result.get("normalized") if isinstance(result.get("normalized"), dict) else {}
        result["normalized"] = {**normalized, **previous_fields(provider, media_type, result)}
    for key in ("catalog", "contract_versions"):
        if isinstance(result.get(key), dict):
            for domain in DOMAINS:
                result[key].pop(domain, None)
    for key in ("catalog", "contract_versions"):
        if result.get(key) == {}:
            result.pop(key)
    return result
