"""Convert overview, screen and game facts field by field; a field missing from a response is not a patch."""

import logging
from datetime import datetime, timezone
from typing import Any

from pydantic import ValidationError

from .detail_types import MAX_RUNTIME_MINUTES, GameDetails, OverviewDetails, ScreenDetails
from .normalization import TMDB_LANGUAGES, clean_text, igdb_image_url, language_code, string_list, tmdb_genre_names, tmdb_image_url
# One marker for an unreadable value, shared with the publication converters these patches reuse.
from .publication import MISSING, provider_code, publication_date, release_status

DETAILS_VERSIONS = {"screen": 2, "game": 3, "overview": 1}
SCREEN_TYPES = {("tmdb", "movie"), ("tmdb", "tv"), ("anilist", "anime")}
GAME_TYPES = {("igdb", "game")}
MODELS = {"screen": ScreenDetails, "game": GameDetails, "overview": OverviewDetails}
# Providers whose responses the overview facts are read from; any work type they supply.
OVERVIEW_PROVIDERS = {"anilist", "tmdb", "igdb", "open-library", "yes24", "kakao-books", "national-library-korea"}

QUARTERS = {"WINTER", "SPRING", "SUMMER", "FALL"}
# IGDB release date formats: day, month, year, the four quarters, to be decided.
IGDB_DATE_FORMATS = {0: "day", 1: "month", 2: "year", 3: "quarter", 4: "quarter", 5: "quarter", 6: "quarter", 7: "tbd"}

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


def _count(value: Any):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 100_000:
        return MISSING
    return value


def _url(value: Any):
    if value is None:
        return None
    if not isinstance(value, str):
        return MISSING
    return value.strip() or None


def _put(patch: dict, field: str, value: Any) -> None:
    if value is not MISSING:
        patch[field] = value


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
    if provider == "anilist":
        if "format" in raw:
            _put(patch, "format", provider_code(raw["format"]))
        if "status" in raw:
            _put(patch, "status", release_status(raw["status"]))
        if "season" in raw:
            season, year = raw["season"], raw.get("seasonYear")
            if season is None:
                patch["broadcast_season"] = None
            elif season in QUARTERS and (year is None or (type(year) is int and year > 0)):
                patch["broadcast_season"] = {"quarter": season, "year": year}
        if "episodes" in raw:
            _put(patch, "episode_count", _count(raw["episodes"]))
        if "startDate" in raw:
            _put(patch, "released_at", publication_date(raw["startDate"]))
        if "endDate" in raw:
            _put(patch, "ended_at", publication_date(raw["endDate"]))
    elif provider == "tmdb":
        if "status" in raw:
            _put(patch, "status", release_status(raw["status"]))
        date_key = "release_date" if media_type == "movie" else "first_air_date"
        if date_key in raw:
            _put(patch, "released_at", publication_date(raw[date_key]))
        if media_type == "tv":
            if "number_of_episodes" in raw:
                _put(patch, "episode_count", _count(raw["number_of_episodes"]))
            # last_air_date is the latest episode aired, so it is an end date only once the run is over.
            # A status that cannot be read says nothing about the end either.
            status = release_status(raw["status"]) if "status" in raw else MISSING
            if status is not MISSING:
                if (status or {}).get("code") in {"finished", "cancelled"}:
                    if "last_air_date" in raw:
                        _put(patch, "ended_at", publication_date(raw["last_air_date"]))
                else:
                    patch["ended_at"] = None
    return patch


def _seconds(value: Any):
    # IGDB reports 0 for a time it has no data for.
    if value is None or value == 0:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < value < 10**9:
        return MISSING
    return round(value)


def _igdb_release(raw: dict):
    """The first release date at the precision IGDB states for it.

    first_release_date is a timestamp even for a year or a quarter (IGDB sets the last day of it), so
    the release entry carrying that date says how much of it is known.
    """
    stamp = raw.get("first_release_date")
    if stamp is None:
        return None
    if isinstance(stamp, bool) or not isinstance(stamp, int):
        return MISSING
    try:
        day = datetime.fromtimestamp(stamp, tz=timezone.utc).date().isoformat()
    except (OverflowError, ValueError, OSError):
        return MISSING
    entries = raw.get("release_dates") if isinstance(raw.get("release_dates"), list) else []
    entry = next((item for item in entries if isinstance(item, dict) and item.get("date") == stamp), None)
    kind = IGDB_DATE_FORMATS.get(entry.get("date_format")) if entry else "day"
    if kind == "tbd":
        return None
    if kind == "quarter":
        human = str(entry.get("human") or "").strip()
        return {"value": human, "precision": "text", "basis": "reported"} if human else MISSING
    if kind in {"month", "year"}:
        return {"value": day[:7] if kind == "month" else day[:4], "precision": kind, "basis": "reported"}
    return {"value": day, "precision": "day", "basis": "reported"}


# IGDB's release states as release codes; one no code covers (Offline, Delisted) keeps only its wording.
IGDB_STATUS_CODES = {
    "RELEASED": "finished", "EARLY_ACCESS": "ongoing", "ALPHA": "upcoming", "BETA": "upcoming",
    "RUMORED": "upcoming", "CANCELLED": "cancelled",
}


def game_status(text: str | None) -> dict | None:
    """IGDB's status name as a release status, as screen and serial works have."""
    if text is None:
        return None
    return {"code": IGDB_STATUS_CODES.get(text.upper().replace(" ", "_").replace("-", "_")), "source_text": text}


def _igdb_name(value: Any, key: str):
    if value is None:
        return None
    if isinstance(value, dict):
        value = value.get(key)
    return provider_code(value) if isinstance(value, str) or value is None else MISSING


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
    if "game_type" in raw:
        _put(patch, "game_type", _igdb_name(raw["game_type"], "type"))
    if "game_status" in raw:
        name = _igdb_name(raw["game_status"], "status")
        _put(patch, "status", name if name is MISSING else game_status(name))
    if "first_release_date" in raw:
        _put(patch, "released_at", _igdb_release(raw))
    return patch


def _genres(value: Any, provider: str = ""):
    """Genre names; None for none, MISSING when not a list of names."""
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(item, (str, dict)) for item in value):
        return MISSING
    return tmdb_genre_names(value) if provider == "tmdb" else string_list(value)


def _description(value: Any):
    if value is not None and not isinstance(value, (str, dict)):
        return MISSING
    return clean_text(value) or None


def _rating(value: Any, scale: int):
    """A provider score; 0 means nobody rated it yet."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= scale:
        return MISSING
    return {"value": float(value), "scale": scale} if value > 0 else None


def overview_patch(provider: str, media_type: str, raw: dict) -> dict:
    patch: dict[str, Any] = {}
    if provider == "anilist":
        if "description" in raw:
            _put(patch, "description", _description(raw["description"]))
        if "genres" in raw:
            _put(patch, "genres", _genres(raw["genres"]))
        if "averageScore" in raw:
            _put(patch, "rating", _rating(raw["averageScore"], 100))
        if "source" in raw:
            _put(patch, "source_material", provider_code(raw["source"]))
        if "bannerImage" in raw:
            _put(patch, "backdrop_url", _url(raw["bannerImage"]))
    elif provider == "tmdb":
        if "overview" in raw:
            _put(patch, "description", _description(raw["overview"]))
        if "genres" in raw:
            _put(patch, "genres", _genres(raw["genres"], provider))
        if "vote_average" in raw:
            _put(patch, "rating", _rating(raw["vote_average"], 10))
        if "backdrop_path" in raw:
            path = raw["backdrop_path"]
            _put(patch, "backdrop_url", (tmdb_image_url(path) or None) if path is None or isinstance(path, str) else MISSING)
    elif provider == "igdb":
        if "summary" in raw or "storyline" in raw:
            _put(patch, "description", _description(raw.get("summary") or raw.get("storyline")))
        if "genres" in raw:
            _put(patch, "genres", _genres(raw["genres"]))
        if "total_rating" in raw or "rating" in raw:
            score = raw.get("total_rating") if raw.get("total_rating") is not None else raw.get("rating")
            _put(patch, "rating", _rating(score, 100))
        if "artworks" in raw or "screenshots" in raw:
            images = [*(raw.get("artworks") or []), *(raw.get("screenshots") or [])]
            patch["backdrop_url"] = next((igdb_image_url(item) for item in images if igdb_image_url(item)), None)
    elif provider == "open-library":
        work = raw.get("_work") if isinstance(raw.get("_work"), dict) else {}
        sources = [(work, "description"), (work, "first_sentence"), (raw, "description"), (raw, "first_sentence")]
        present = [source[key] for source, key in sources if key in source]
        if present:
            _put(patch, "description", _description(next((item for item in present if item), None)))
    elif provider == "kakao-books":
        if "contents" in raw:
            _put(patch, "description", _description(raw["contents"]))
    elif provider == "yes24":
        detail = raw.get("contentDetail") if isinstance(raw.get("contentDetail"), dict) else {}
        if "bookSummary" in detail or "bookIntroduction" in detail:
            _put(patch, "description", _description(detail.get("bookSummary") or detail.get("bookIntroduction")))
        if "starScore" in raw:
            score = raw["starScore"]
            if isinstance(score, str):
                try:
                    score = float(score)
                except ValueError:
                    score = MISSING
            _put(patch, "rating", _rating(score, 10) if score is not MISSING else MISSING)
    return patch


def empty_fields(model) -> dict:
    """Every field of a domain with no value received."""
    return {field: [] if field in {"platforms", "genres"} else None for field in model.model_fields if field != "received"}


def apply_fields(model, current: dict | None, patch: dict, *, provider: str = "") -> dict:
    """Merge field by field; a field that fails its contract is skipped and keeps the current value."""
    if current is None:
        current = model.model_validate({"received": [], **empty_fields(model)}).model_dump()
    for field, value in patch.items():
        # Listed in the model's field order, so the same facts read the same however they arrived.
        received = [name for name in model.model_fields if name in {*current["received"], field}]
        try:
            current = model.model_validate({**current, field: value, "received": received}).model_dump()
        except ValidationError:
            logger.warning("Details rejected: provider=%s field=%s", provider, field)
    return current


def details_supported(provider: str, media_type: str) -> dict[str, bool]:
    return {
        "screen": (provider, media_type) in SCREEN_TYPES,
        "game": (provider, media_type) in GAME_TYPES,
        "overview": provider in OVERVIEW_PROVIDERS,
    }


def detail_patches(provider: str, media_type: str, raw: dict) -> dict:
    """The fields a response carries for each domain the work supports."""
    supported = details_supported(provider, media_type)
    patches = {
        "screen": lambda: screen_patch(provider, media_type, raw),
        "game": lambda: game_patch(raw),
        "overview": lambda: overview_patch(provider, media_type, raw),
    }
    return {domain: patch() if supported[domain] else None for domain, patch in patches.items()}


def merge_details(provider: str, media_type: str, stored: dict | None, raw: dict) -> dict:
    """Apply the fields a response carries. A field that fails validation keeps its stored value."""
    stored = stored or {}
    return {
        domain: apply_fields(MODELS[domain], stored.get(domain), patch, provider=provider) if patch is not None else None
        for domain, patch in detail_patches(provider, media_type, raw).items()
    }


def public_details(provider: str, media_type: str, stored: dict | None) -> dict:
    """Supported domains always appear, unfetched fields with empty values; others are None."""
    return merge_details(provider, media_type, stored, {})


def response_details(provider: str, media_type: str, raw: dict) -> dict:
    return merge_details(provider, media_type, None, raw if isinstance(raw, dict) else {})

