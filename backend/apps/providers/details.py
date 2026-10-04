"""Convert screen and game facts field by field; a field missing from a response is not a patch."""

import logging
from typing import Any

from pydantic import ValidationError

from .detail_types import MAX_RUNTIME_MINUTES, GameDetails, ScreenDetails
from .normalization import TMDB_LANGUAGES, language_code, string_list

DETAILS_VERSION = 1
SCREEN_TYPES = {("tmdb", "movie"), ("tmdb", "tv"), ("anilist", "anime")}
GAME_TYPES = {("igdb", "game")}
MISSING = object()

logger = logging.getLogger(__name__)


def _minutes(value: Any):
    """Positive minutes, None for an unknown runtime (providers send 0 or null), MISSING when invalid."""
    if value is None or value == 0:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value <= MAX_RUNTIME_MINUTES:
        return MISSING
    return value


def _episode_minutes(raw: dict, key: str):
    episode = raw.get(key)
    if episode is None:
        return None
    return _minutes(episode.get("runtime")) if isinstance(episode, dict) else MISSING


def _tmdb_tv_runtime(raw: dict):
    """TMDB rarely fills episode_run_time any more; one episode's runtime is the next best fact.

    TMDB never states that a series has no runtime (an episode's runtime is often null before it
    airs), so finding none is no answer and keeps the stored runtime.
    """
    keys = ("episode_run_time", "last_episode_to_air", "next_episode_to_air")
    if not any(key in raw for key in keys):
        return MISSING
    runs = raw.get("episode_run_time")
    if runs is not None and (not isinstance(runs, list) or any(_minutes(value) is MISSING for value in runs)):
        return MISSING
    reported = next((value for value in runs or [] if value), None)
    if reported:
        return {"minutes": reported, "scope": "episode", "basis": "reported"}
    for key in keys[1:]:
        minutes = _episode_minutes(raw, key)
        if minutes is MISSING:
            return MISSING
        if minutes:
            return {"minutes": minutes, "scope": "episode", "basis": "sample"}
    return MISSING


def screen_patch(provider: str, media_type: str, raw: dict) -> dict:
    patch: dict[str, Any] = {}
    if provider == "tmdb" and media_type == "movie" and "runtime" in raw:
        minutes = _minutes(raw["runtime"])
        if minutes is not MISSING:
            patch["runtime"] = {"minutes": minutes, "scope": "work", "basis": "reported"} if minutes else None
    elif provider == "tmdb" and media_type == "tv":
        runtime = _tmdb_tv_runtime(raw)
        if runtime is not MISSING:
            patch["runtime"] = runtime
    elif provider == "anilist" and "duration" in raw:
        minutes = _minutes(raw["duration"])
        if minutes is not MISSING:
            # AniList gives one episode's length; a film's single episode is the whole work.
            scope = "work" if raw.get("format") == "MOVIE" else "episode"
            patch["runtime"] = {"minutes": minutes, "scope": scope, "basis": "reported"} if minutes else None
    if provider == "tmdb" and "original_language" in raw:
        value = raw["original_language"]
        if value is None or isinstance(value, str):
            patch["original_language"] = language_code(value, TMDB_LANGUAGES) or None
    return patch


def _seconds(value: Any):
    # IGDB reports 0 for a time it has no data for.
    if value is None or value == 0:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < value < 10**9:
        return MISSING
    return round(value)


def game_patch(raw: dict) -> dict:
    patch: dict[str, Any] = {}
    if "platforms" in raw:
        value = raw["platforms"]
        if value is None or (isinstance(value, list) and all(isinstance(item, (str, dict)) for item in value)):
            patch["platforms"] = string_list(value, limit=100)
    if "version_title" in raw:
        value = raw["version_title"]
        if value is None or isinstance(value, str):
            patch["version_title"] = (value or "").strip() or None
    if "_time_to_beat" in raw:
        value = raw["_time_to_beat"]
        if value is None:
            patch["time_to_beat"] = None
        elif isinstance(value, dict):
            times = {f"{key}_seconds": _seconds(value.get(key)) for key in ("hastily", "normally", "completely")}
            count = value.get("count")
            if MISSING not in times.values() and (count is None or (type(count) is int and count >= 0)):
                patch["time_to_beat"] = {**times, "sample_count": count, "basis": "reported"}
    return patch


def apply_fields(model, current: dict | None, patch: dict, *, provider: str = "") -> dict:
    """Merge field by field; a field that fails its contract is skipped and keeps the current value."""
    if current is None:
        empty = {field: [] if field == "platforms" else None for field in model.model_fields if field != "received"}
        current = model.model_validate({"received": [], **empty}).model_dump()
    for field, value in patch.items():
        received = list(dict.fromkeys([*current["received"], field]))
        try:
            current = model.model_validate({**current, field: value, "received": received}).model_dump()
        except ValidationError:
            logger.warning("Details rejected: provider=%s field=%s", provider, field)
    return current


def merge_details(provider: str, media_type: str, stored: dict | None, raw: dict) -> dict:
    """Apply the fields a response carries. A field that fails validation keeps its stored value."""
    stored = stored or {}
    result = {"screen": None, "game": None}
    for domain, types, model, patch in (
        ("screen", SCREEN_TYPES, ScreenDetails, lambda: screen_patch(provider, media_type, raw)),
        ("game", GAME_TYPES, GameDetails, lambda: game_patch(raw)),
    ):
        if (provider, media_type) in types:
            result[domain] = apply_fields(model, stored.get(domain), patch(), provider=provider)
    return result


def public_details(provider: str, media_type: str, stored: dict | None) -> dict:
    """Supported domains always appear, unfetched fields with empty values; others are None."""
    return merge_details(provider, media_type, stored, {})


def response_details(provider: str, media_type: str, raw: dict) -> dict:
    return merge_details(provider, media_type, None, raw if isinstance(raw, dict) else {})

