"""Store, migrate and restore overview, screen and game facts without touching user tracking data."""

import copy
import math
import re

from apps.media.contract import validate_contract_versions
from apps.providers.detail_types import MAX_RUNTIME_MINUTES
from apps.providers.details import (
    DETAILS_VERSIONS, MODELS, QUARTERS, apply_fields, detail_patches, details_supported, empty_fields, game_status,
    merge_details, public_details,
)
from apps.providers.normalization import ANILIST_GENRE_LABELS_KO, SCORE_SCALES, first_float, first_int, language_code, string_list
from apps.providers.publication import publication_date, release_status

DOMAINS = ("screen", "game", "overview")
SCREEN_MEDIA = {"movie", "tv", "anime"}
TIME_TO_BEAT_FIELDS = ("hastily", "normally", "completely")
# Fields each domain had at version 1; a later version adds the rest as not yet received.
V1_FIELDS = {
    "screen": ("runtime", "original_language"),
    "game": ("platforms", "version_title", "time_to_beat"),
}
# The old normalizer stored AniList genres in Korean; the facts keep AniList's own names.
ANILIST_GENRES = {label: genre for genre, label in ANILIST_GENRE_LABELS_KO.items()}


def _owned_fields(provider: str, media_type: str) -> tuple[str, ...]:
    """Old normalized fields these contracts now represent; others stay where they were."""
    supported = details_supported(provider, media_type)
    fields: tuple[str, ...] = ()
    if supported["screen"]:
        # Only TMDB supplies an original language; another provider's old language stays where it was.
        fields += ("duration_minutes", "language") if provider == "tmdb" else ("duration_minutes",)
        fields += ("media_format", "media_status", "season", "season_year", "episode_count", "release_date", "end_date")
    if supported["game"]:
        fields += ("platforms", "edition_title", *(f"time_to_beat_{key}_hours" for key in TIME_TO_BEAT_FIELDS), "time_to_beat_count")
        fields += ("media_format", "media_status", "release_date")
    if supported["overview"]:
        fields += ("description", "backdrop_url", "genres", "average_score", "score_scale", "source")
    return tuple(dict.fromkeys(fields))


def released_year(metadata: dict) -> int | None:
    """The year of a screen or game work's first release, from its stored facts."""
    stored = stored_details(metadata)
    released = (stored["screen"] or {}).get("released_at") or (stored["game"] or {}).get("released_at")
    year = re.search(r"\d{4}", released["value"]) if released else None
    return int(year[0]) if year else None


def _game_status_code(game: dict) -> dict:
    # Version 2 kept IGDB's status name as text.
    if isinstance(game.get("status"), str):
        return {**game, "status": game_status(game["status"])}
    return game


# What changes in a stored domain to reach each version, beyond the fields it adds.
UPGRADES = {("game", 3): _game_status_code}


def stored_details(metadata: dict) -> dict:
    catalog = metadata.get("catalog") if isinstance(metadata.get("catalog"), dict) else {}
    versions = metadata.get("contract_versions") if isinstance(metadata.get("contract_versions"), dict) else {}
    result = {}
    for domain in DOMAINS:
        value = catalog.get(domain)
        version = versions.get(domain, DETAILS_VERSIONS[domain])
        if value is not None and version < DETAILS_VERSIONS[domain]:
            # Stored at an earlier version: the newer fields are not yet received.
            value = {**empty_fields(MODELS[domain]), **value}
            for target in range(version + 1, DETAILS_VERSIONS[domain] + 1):
                value = UPGRADES.get((domain, target), lambda current: current)(value)
        result[domain] = MODELS[domain].model_validate(value).model_dump() if value is not None else None
    return result


def details_current(metadata: dict) -> bool:
    versions = metadata.get("contract_versions", {})
    # A malformed value is not current; conversion then reports it through validate_contract_versions.
    return isinstance(versions, dict) and all(versions.get(domain) == DETAILS_VERSIONS[domain] for domain in DOMAINS)


def set_details(metadata: dict, value: dict) -> dict:
    validate_contract_versions(metadata)
    result = copy.deepcopy(metadata)
    catalog = result.get("catalog", {})
    versions = result.get("contract_versions", {})
    if not isinstance(catalog, dict) or not isinstance(versions, dict):
        raise ValueError("Invalid catalog metadata")
    result["catalog"] = {**catalog, **{domain: value.get(domain) for domain in DOMAINS}}
    result["contract_versions"] = {**versions, **DETAILS_VERSIONS}
    stored_details(result)
    return result


def ingest_details(metadata: dict, provider: str, media_type: str, detail: dict) -> dict:
    """Merge the fields this response carries; other fields and failed fields stay."""
    if not details_current(metadata):
        # Media saved before these contracts keep what their stored raw already proved.
        metadata, _ = migrate_details(provider, media_type, metadata)
    return set_details(metadata, merge_details(provider, media_type, stored_details(metadata), detail))


def details_payload(provider: str, media_type: str, metadata: dict) -> dict:
    """Stored facts. A domain the provider has no contract for (legacy jikan, naver, manual entries) holds
    the facts its old fields were turned into, as they were stored."""
    supported = details_supported(provider, media_type)
    stored = stored_details(metadata)
    payload = public_details(provider, media_type, stored)
    return {domain: payload[domain] if supported[domain] else stored[domain] for domain in DOMAINS}


def backdrop_source(provider: str, media_type: str, metadata: dict) -> str:
    """The provider backdrop the flat field shows, without building the rest of the response."""
    overview = details_payload(provider, media_type, metadata)["overview"]
    return (overview["backdrop_url"] or "") if overview is not None and "backdrop_url" in overview["received"] else ""


def adopt_legacy_details(provider: str, media_type: str, metadata: dict) -> dict:
    """A current work whose domain has no contract and holds nothing yet takes its old normalized fields as
    facts, as a first conversion now does, so nothing needs to read normalized afterwards. Without old
    fields the domain still holds an empty fact, as the detail showed before."""
    stored = stored_details(metadata)
    supported = details_supported(provider, media_type)
    if all(supported.values()):
        return metadata
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    legacy = _valid_fields(_legacy_value(provider, media_type, raw, normalized))
    adopted = {domain: legacy[domain] for domain in DOMAINS if not supported[domain] and stored[domain] is None and legacy[domain] is not None}
    return set_details(metadata, {**stored, **adopted}) if adopted else metadata


def _legacy_date(value) -> dict | None:
    parsed = publication_date(value, basis="legacy")
    return parsed if isinstance(parsed, dict) else None


def _legacy_status(value) -> dict | None:
    parsed = release_status(value)
    return parsed if isinstance(parsed, dict) else None


def _legacy_value(provider: str, media_type: str, raw: dict, normalized: dict) -> dict:
    """Old normalized values as received fields. The old normalizer wrote null, "" or [] by default, so
    those are not evidence and stay unfetched."""
    supported = details_supported(provider, media_type)
    contracted = supported["screen"] or supported["game"]
    result = {domain: None for domain in DOMAINS}

    def received(value: dict, field: str, fact) -> None:
        if fact is not None and fact != [] and fact != "":
            value[field] = fact
            value["received"].append(field)

    if supported["screen"] or (not contracted and media_type in SCREEN_MEDIA):
        screen = {"received": []}
        minutes = first_int(normalized.get("duration_minutes"))
        film = media_type == "movie" or (raw.get("format") or normalized.get("media_format")) == "MOVIE"
        if minutes and minutes <= MAX_RUNTIME_MINUTES:
            received(screen, "runtime", {"minutes": minutes, "scope": "work" if film else "episode", "basis": "legacy"})
        # Of the contracted providers only TMDB had an original language; others keep their old field.
        if provider == "tmdb" or not contracted:
            received(screen, "original_language", language_code(normalized.get("language")) or None)
        # TMDB's old format was its work type (MOVIE/TV), not a format.
        if provider != "tmdb":
            received(screen, "format", str(normalized.get("media_format") or "").strip()[:40] or None)
        received(screen, "status", _legacy_status(normalized.get("media_status")))
        season = str(normalized.get("season") or "").strip().upper()
        if season in QUARTERS:
            year = first_int(normalized.get("season_year"))
            received(screen, "broadcast_season", {"quarter": season, "year": year or None})
        count = first_int(normalized.get("episode_count"))
        received(screen, "episode_count", count if count is not None and count <= 100_000 else None)
        received(screen, "released_at", _legacy_date(normalized.get("release_date")))
        received(screen, "ended_at", _legacy_date(normalized.get("end_date")))
        result["screen"] = screen
    elif supported["game"] or (not contracted and media_type == "game"):
        game = {"received": []}
        received(game, "platforms", string_list(normalized.get("platforms"), limit=100))
        if isinstance(normalized.get("edition_title"), str):
            received(game, "version_title", normalized["edition_title"].strip() or None)
        hours = {key: first_float(normalized.get(f"time_to_beat_{key}_hours")) for key in TIME_TO_BEAT_FIELDS}
        hours = {key: value if value is not None and math.isfinite(value) and value > 0 else None for key, value in hours.items()}
        count = first_int(normalized.get("time_to_beat_count"))
        if any(value is not None for value in hours.values()) or count is not None:
            # Hours were rounded to a tenth; the seconds keep that value and say so.
            received(game, "time_to_beat", {
                **{f"{key}_seconds": round(value * 3600) if value is not None else None for key, value in hours.items()},
                "sample_count": count, "basis": "legacy",
            })
        received(game, "game_type", str(normalized.get("media_format") or "").strip()[:60] or None)
        received(game, "status", game_status(str(normalized.get("media_status") or "").strip()[:60] or None))
        received(game, "released_at", _legacy_date(normalized.get("release_date")))
        result["game"] = game

    overview = {"received": []}
    received(overview, "description", str(normalized.get("description") or "").strip() or None)
    genres = string_list(normalized.get("genres"))
    received(overview, "genres", [ANILIST_GENRES.get(genre, genre) for genre in genres] if provider == "anilist" else genres)
    score = first_float(normalized.get("average_score"))
    scale = 100 if normalized.get("score_scale") == 100 or SCORE_SCALES.get(provider) == 100 else 10
    if score is not None and math.isfinite(score) and 0 < score <= scale:
        received(overview, "rating", {"value": score, "scale": scale})
    received(overview, "source_material", str(normalized.get("source") or "").strip()[:40] or None)
    received(overview, "backdrop_url", str(normalized.get("backdrop_url") or "").strip() or None)
    result["overview"] = overview
    return result


def _valid_fields(value: dict) -> dict:
    """Drop an old field that fails its contract (NaN hours, out-of-range minutes) instead of failing the migration."""
    return {
        domain: apply_fields(MODELS[domain], None, {field: value[domain][field] for field in value[domain]["received"]})
        if value[domain] is not None else None
        for domain in DOMAINS
    }


def migrate_details(provider: str, media_type: str, metadata: dict) -> tuple[dict, str]:
    """The only reader of the old normalized fields these domains own; used by backfill and backups.

    A domain stored at an earlier version keeps every field it already had exactly as stored, received or
    not: the server confirmed those, and raw may still be the search result a work was added from. Only
    the fields added since come from raw, else from old normalized values. A domain converted for the
    first time takes raw over old normalized values field by field.
    """
    validate_contract_versions(metadata)
    if details_current(metadata):
        return adopt_legacy_details(provider, media_type, metadata), "current"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    legacy = _valid_fields(_legacy_value(provider, media_type, raw, normalized))
    stored = stored_details(metadata)
    catalog = metadata.get("catalog") if isinstance(metadata.get("catalog"), dict) else {}
    patches = detail_patches(provider, media_type, raw)
    value = {}
    used_legacy = False
    for domain in DOMAINS:
        patch = patches[domain]
        if patch is None:
            # No contract: the old fields, if any, are the facts.
            value[domain] = legacy[domain]
            continue
        kept = stored[domain]
        held = set(catalog[domain]) - {"received"} if kept is not None else set()
        old = {field: legacy[domain][field] for field in legacy[domain]["received"] if field not in held}
        patch = {field: item for field, item in patch.items() if field not in held}
        used_legacy = used_legacy or any(field not in patch for field in old)
        base = apply_fields(MODELS[domain], kept, old, provider=provider)
        value[domain] = apply_fields(MODELS[domain], base, patch, provider=provider)
    result = set_details(metadata, value)
    if isinstance(result.get("normalized"), dict):
        for key in _owned_fields(provider, media_type):
            result["normalized"].pop(key, None)
    # Preserved: some fact still comes from an old normalized value, not from raw or the stored facts.
    return result, "preserved" if used_legacy else "converted"


def previous_fields(provider: str, media_type: str, metadata: dict, *, version: int = 1) -> dict:
    """The old normalized fields for the current facts, so a rollback keeps later refreshes.

    Version 1 gives the fields the first screen and game contract replaced; version 2 also the ones the
    later fields replaced.
    """
    stored = stored_details(metadata)
    screen, game, overview = stored["screen"], stored["game"], stored["overview"]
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
    if version < 2:
        return fields
    if screen is not None:
        received = screen["received"]
        if "format" in received:
            fields["media_format"] = screen["format"] or ""
        if "status" in received:
            fields["media_status"] = (screen["status"] or {}).get("source_text", "")
        if "broadcast_season" in received:
            season = screen["broadcast_season"] or {}
            fields["season"], fields["season_year"] = season.get("quarter", ""), season.get("year")
        if "episode_count" in received:
            fields["episode_count"] = screen["episode_count"]
        if "released_at" in received:
            fields["release_date"] = (screen["released_at"] or {}).get("value", "")
        if "ended_at" in received:
            fields["end_date"] = (screen["ended_at"] or {}).get("value", "")
    if game is not None:
        received = game["received"]
        if "game_type" in received:
            fields["media_format"] = game["game_type"] or ""
        if "status" in received:
            fields["media_status"] = (game["status"] or {}).get("source_text", "")
        if "released_at" in received:
            fields["release_date"] = (game["released_at"] or {}).get("value", "")
    if overview is not None:
        received = overview["received"]
        if "description" in received:
            fields["description"] = overview["description"] or ""
        if "genres" in received:
            fields["genres"] = overview["genres"]
        if "rating" in received:
            rating = overview["rating"]
            fields["average_score"] = rating["value"] if rating else None
        if "source_material" in received:
            fields["source"] = overview["source_material"] or ""
        if "backdrop_url" in received:
            fields["backdrop_url"] = overview["backdrop_url"] or ""
    return fields


def restore_details(provider: str, media_type: str, metadata: dict) -> dict:
    """Undo the first screen and game contract (0042): the facts go back to old normalized fields."""
    result = copy.deepcopy(metadata)
    if any(isinstance(result.get("contract_versions"), dict) and domain in result["contract_versions"] for domain in DOMAINS):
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


def downgrade_details(provider: str, media_type: str, metadata: dict) -> dict:
    """Undo 0044: screen and game keep their version 1 fields, the overview leaves, and the later
    fields go back to old normalized fields."""
    versions = metadata.get("contract_versions") if isinstance(metadata.get("contract_versions"), dict) else {}
    if versions.get("screen") != 2:
        return metadata
    result = copy.deepcopy(metadata)
    normalized = result.get("normalized") if isinstance(result.get("normalized"), dict) else {}
    result["normalized"] = {**normalized, **previous_fields(provider, media_type, result, version=2)}
    stored = stored_details(result)
    for domain, fields in V1_FIELDS.items():
        value = stored[domain]
        if value is not None:
            kept = {field: value[field] for field in fields}
            result["catalog"][domain] = {"received": [field for field in value["received"] if field in fields], **kept}
    result["catalog"].pop("overview", None)
    result["contract_versions"].pop("overview", None)
    result["contract_versions"].update(screen=1, game=1)
    return result



def downgrade_game_status(metadata: dict) -> dict:
    """Undo 0045: a game's status goes back to IGDB's status name."""
    versions = metadata.get("contract_versions") if isinstance(metadata.get("contract_versions"), dict) else {}
    if versions.get("game") != 3:
        return metadata
    result = copy.deepcopy(metadata)
    game = result["catalog"].get("game")
    if game is not None:
        game["status"] = (game.get("status") or {}).get("source_text")
    result["contract_versions"]["game"] = 2
    return result
