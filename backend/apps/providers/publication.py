"""Convert only supplied publication fields; absent or malformed fields are not patches."""

import re
from collections.abc import Sequence
from datetime import date
from typing import Any

from apps.providers.classification import isbn_identifiers
from apps.providers.normalization import OPEN_LIBRARY_LANGUAGES, language_code
from apps.providers.publication_types import Publication

PUBLICATION_TYPES = {"book", "manga"}
PUBLICATION_PROVIDERS = {"open-library", "yes24", "kakao-books", "national-library-korea", "anilist"}
PUBLICATION_FIELDS = (
    "release_date", "end_date", "language", "isbn", "isbn_identifiers", "publishers",
    "page_count", "chapter_count", "volume_count", "publication_format",
    "edition_statement", "volume_label", "series_title", "availability_status", "edition_id",
)
MISSING = object()
# An edition's medium as a key the screen names; other values are the provider's own words and stay as they came.
EBOOK, PRINT = "ebook", "print"
# The names saved before the keys, which the National Library of Korea also uses.
EDITION_FORMATS = {"전자책": EBOOK, "종이책": PRINT}


def edition_format(value):
    """An edition's medium as its key where it names one."""
    return EDITION_FORMATS.get(value, value) if isinstance(value, str) else value


def text(value: Any):
    if value is None:
        return None
    if not isinstance(value, str):
        return MISSING
    return value.strip() or None


def strings(value: Any):
    if value is None:
        return []
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        return MISSING
    return list(dict.fromkeys(item.strip() for item in value if item.strip()))


def publication_date(value: Any, *, basis: str = "reported"):
    if value is None or value == "":
        return None
    if isinstance(value, dict):
        parts = [value.get(key) for key in ("year", "month", "day")]
        if any(part is not None and (type(part) is not int or part < 0) for part in parts):
            return MISSING
        year, month, day = parts
        if not year:
            return None if not month and not day else MISSING
        if not month and day:
            return MISSING
        value = f"{year:04d}" + (f"-{month:02d}" if month else "") + (f"-{day:02d}" if day else "")
    elif type(value) is int:
        value = str(value)
    if not isinstance(value, str) or len(value.strip()) > 512:
        return MISSING
    value = value.strip()
    if not value:
        return None
    if re.fullmatch(r"\d{6}|\d{8}", value):
        year, month, day = value[:4], value[4:6], value[6:] or None
        if month != "00":
            value = f"{year}-{month}" + (f"-{day}" if day and day != "00" else "")
        elif day in {None, "00"}:
            value = year
    iso = re.fullmatch(r"(\d{4}-\d{2}-\d{2})T.*", value)
    if iso:
        value = iso[1]
    # English month names are common in Open Library. No locale-dependent parser or guessed day.
    months = {
        name.lower(): index
        for index, name in enumerate((
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December",
        ), 1)
    }
    named = re.fullmatch(r"([A-Za-z]+) (?:(\d{1,2}),? )?(\d{4})", value)
    if named and named[1].lower() in months:
        value = f"{named[3]}-{months[named[1].lower()]:02d}" + (f"-{int(named[2]):02d}" if named[2] else "")
    precision = {4: "year", 7: "month", 10: "day"}.get(len(value), "text")
    if not re.fullmatch(r"\d{4}(?:-\d{2}){0,2}", value):
        precision = "text"
    if precision != "text":
        try:
            date.fromisoformat(value + {"year": "-01-01", "month": "-01", "day": ""}[precision])
        except ValueError:
            precision = "text"
    return {"value": value, "precision": precision, "basis": basis}


def quantity(value: Any, unit: str, basis: str = "reported"):
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return MISSING
    pattern = r"\s*(\d+)\s*(?:p\.?|pages?|쪽|페이지)?\s*" if unit == "page" else r"\s*(\d+)\s*"
    match = re.fullmatch(pattern, str(value), re.I)
    if not match or int(match[1]) > 1_000_000:
        return MISSING
    return {"value": int(match[1]), "unit": unit, "basis": basis}


def _isbns(value: Any):
    values = strings(value)
    if values is MISSING:
        return MISSING
    parsed = isbn_identifiers(" ".join(values))
    return parsed if parsed or not values else MISSING


def _isbn_fields(source: dict, keys: tuple[str, str], previous: Sequence[str]):
    """ISBN-13 and ISBN-10 are independent source fields, including when one is cleared."""
    result = list(previous)
    changed = False
    for length, key in zip((13, 10), keys):
        if key not in source:
            continue
        values = _isbns(source[key])
        if values is MISSING or any(len(value) != length for value in values):
            continue
        result = [value for value in result if len(value) != length] + values
        changed = True
    if not changed:
        return MISSING
    return list(dict.fromkeys(value for length in (13, 10) for value in result if len(value) == length))


def _languages(value: Any):
    if value is None:
        return []
    if not isinstance(value, list):
        return MISSING
    codes = []
    for item in value:
        key = item.get("key") if isinstance(item, dict) else item
        if not isinstance(key, str):
            return MISSING
        code = language_code(key.rsplit("/", 1)[-1], OPEN_LIBRARY_LANGUAGES)
        if code and code not in codes:
            codes.append(code)
    return codes if codes or not value else MISSING


# Provider status wording, upper-cased with spaces as underscores, to the release code.
RELEASE_CODES = {
    # AniList
    "RELEASING": "ongoing", "FINISHED": "finished", "NOT_YET_RELEASED": "upcoming", "CANCELLED": "cancelled", "HIATUS": "hiatus",
    # TMDB
    "RETURNING_SERIES": "ongoing", "ENDED": "finished", "RELEASED": "finished", "CANCELED": "cancelled",
    "IN_PRODUCTION": "upcoming", "POST_PRODUCTION": "upcoming", "PLANNED": "upcoming", "PILOT": "upcoming", "RUMORED": "upcoming",
    # Jikan, kept by works saved from it
    "CURRENTLY_AIRING": "ongoing", "AIRING": "ongoing", "FINISHED_AIRING": "finished", "NOT_YET_AIRED": "upcoming",
}


def release_status(value: Any):
    """The release code and the provider's wording; None for no status, MISSING when not text."""
    if value is None:
        return None
    if not isinstance(value, str):
        return MISSING
    text = value.strip()[:80]
    if not text:
        return None
    return {"code": RELEASE_CODES.get(text.upper().replace(" ", "_").replace("-", "_")), "source_text": text}


def provider_code(value: Any):
    """A provider code such as a format; None for none, MISSING when not text."""
    if value is None:
        return None
    if not isinstance(value, str):
        return MISSING
    return value.strip()[:40] or None


def _put(target: dict, name: str, source: dict, key: str, convert=text):
    if key in source:
        value = convert(source[key])
        if value is not MISSING:
            target[name] = value


# These tables pair source fields with their converters. Provider-specific rules stay in the
# conversion functions below, where their precedence can be read directly.
_OPEN_LIBRARY_EDITION_FIELDS = (
    ("id", "key", text),
    ("title", "title", text),
    ("subtitle", "subtitle", text),
    ("published_at", "publish_date", publication_date),
    ("languages", "languages", _languages),
    ("publishers", "publishers", strings),
    ("pages", "number_of_pages", lambda value: quantity(value, "page")),
    ("statement", "edition_name", text),
)
_BOOKSELLER_EDITION_FIELDS = {
    "yes24": (
        ("title", "title", text),
        ("published_at", "publishDate", publication_date),
        ("publishers", "publisher", strings),
        ("pages", "pages", lambda value: quantity(value, "page")),
        ("availability", "itemStatus", text),
        ("physical_description", "itemFormat", text),
    ),
    "kakao-books": (
        ("title", "title", text),
        ("published_at", "datetime", publication_date),
        ("isbns", "isbn", _isbns),
        ("publishers", "publisher", strings),
        ("availability", "status", text),
    ),
    "national-library-korea": (
        ("title", "TITLE", text),
        ("isbns", "EA_ISBN", _isbns),
        ("pages", "PAGE", lambda value: quantity(value, "page")),
        ("publishers", "PUBLISHER", strings),
        ("format", "FORM", lambda value: edition_format(text(value))),
        ("statement", "EDITION_STMT", text),
        ("physical_description", "FORM_DETAIL", text),
        ("volume_label", "VOL", text),
        ("series_title", "SERIES_TITLE", text),
    ),
    "naver-books": (
        ("title", "title", text),
        ("published_at", "pubdate", publication_date),
        ("isbns", "isbn", _isbns),
        ("publishers", "publisher", strings),
    ),
}


def _open_library_patch(raw: dict, previous_isbns: Sequence[str]) -> dict:
    patch = {}
    work = raw.get("_work") if isinstance(raw.get("_work"), dict) else raw
    if isinstance(work.get("key"), str) and re.fullmatch(r"/works/OL\d+W", work["key"]):
        patch["work_id"] = work["key"]
    date_key = "first_publish_date" if "first_publish_date" in work else "first_publish_year"
    _put(patch, "first_published_at", work, date_key, publication_date)
    subject_key = "subjects" if "subjects" in work else "subject"
    _put(patch, "subjects", work, subject_key, strings)
    _put(patch, "estimated_pages", raw, "number_of_pages_median", lambda value: quantity(value, "page", "estimate"))

    record = raw.get("_edition")
    if record is None and "_edition" in raw:
        patch["edition"] = None
    if not isinstance(record, dict) or not record:
        return patch

    edition = {}
    for field, key, convert in _OPEN_LIBRARY_EDITION_FIELDS:
        _put(edition, field, record, key, convert)
    isbns = _isbn_fields(record, ("isbn_13", "isbn_10"), previous_isbns)
    if isbns is not MISSING:
        edition["isbns"] = isbns
    _put(edition, "physical_description", record, "physical_format")
    physical = text(record.get("physical_format"))
    if "physical_format" in record and physical is not MISSING:
        edition["binding"], edition["format"] = None, None
    if isinstance(physical, str):
        if physical.casefold() in {"paperback", "hardcover", "hardback", "mass market paperback", "양장", "양장본", "무선제본"}:
            edition["binding"], edition["physical_description"] = physical, None
        elif physical.casefold() in {"ebook", "e-book", "epub", "pdf"}:
            edition["format"], edition["physical_description"] = EBOOK, None
    if edition:
        patch["edition"] = edition
    return patch


def _bookseller_edition(provider: str, raw: dict, previous_isbns: Sequence[str]) -> dict:
    edition = {}
    for name, key, convert in _BOOKSELLER_EDITION_FIELDS[provider]:
        _put(edition, name, raw, key, convert)
    if provider == "yes24":
        isbns = _isbn_fields(raw, ("isbn13", "isbn10"), previous_isbns)
        if isbns is not MISSING:
            edition["isbns"] = isbns
        if "goodsType" in raw:
            kind = text(raw["goodsType"])
            if kind is not MISSING:
                formats = {"eBook": EBOOK, "도서": PRINT, "만화": PRINT}
                edition["format"] = formats.get(kind)
        if isinstance(raw.get("goodsSortNm"), str) and raw["goodsSortNm"].startswith("eBook-"):
            edition["format"] = EBOOK
    elif provider == "national-library-korea":
        if raw.get("REAL_PUBLISH_DATE"):
            _put(edition, "published_at", raw, "REAL_PUBLISH_DATE", publication_date)
        elif "PUBLISH_PREDATE" in raw:
            _put(edition, "published_at", raw, "PUBLISH_PREDATE", lambda value: publication_date(value, basis="scheduled"))
        else:
            _put(edition, "published_at", raw, "REAL_PUBLISH_DATE", publication_date)
    return edition


def publication_patch(
    provider: str,
    media_type: str,
    raw: dict,
    provider_id: str = "",
    *,
    previous_isbns: Sequence[str] = (),
) -> dict | None:
    if media_type not in PUBLICATION_TYPES:
        return None
    if provider == "open-library":
        return _open_library_patch(raw, previous_isbns)
    if provider in _BOOKSELLER_EDITION_FIELDS:
        edition = _bookseller_edition(provider, raw, previous_isbns)
        if edition and provider_id:
            edition["id"] = provider_id
        return {"edition": edition} if edition else {}

    patch = {}
    if provider == "anilist":
        _put(patch, "first_published_at", raw, "startDate", publication_date)
        _put(patch, "last_published_at", raw, "endDate", publication_date)
        _put(patch, "chapters", raw, "chapters", lambda value: quantity(value, "chapter"))
        _put(patch, "volumes", raw, "volumes", lambda value: quantity(value, "volume"))
        _put(patch, "status", raw, "status", release_status)
        _put(patch, "work_format", raw, "format", provider_code)
        if patch and provider_id:
            patch["work_id"] = provider_id
    return patch


def response_publication(provider: str, media_type: str, raw: dict) -> dict | None:
    patch = publication_patch(provider, media_type, raw)
    return Publication.model_validate(patch).model_dump(exclude_unset=True) if patch else None


def publication_projection(value: dict | None) -> dict:
    """Derive summary fields from a validated publication without parsing it again."""
    publication = value or {}
    edition = publication.get("edition") or {}
    published = publication.get("first_published_at") or edition.get("published_at")
    last = publication.get("last_published_at")
    languages = edition.get("languages") or []
    pages = edition.get("pages")
    return {
        "release_date": published["value"] if published else "",
        "end_date": last["value"] if last else "",
        "language": languages[0] if languages else "",
        "isbn": next(iter(edition.get("isbns") or []), ""),
        "publishers": list(edition.get("publishers") or []),
        "page_count": pages["value"] if pages and pages["value"] > 0 and pages["basis"] != "estimate" else None,
        "chapter_count": publication["chapters"]["value"] if publication.get("chapters") else None,
        "volume_count": publication["volumes"]["value"] if publication.get("volumes") else None,
    }


def publication_year_patch(value: dict | None, accepted_patch: dict | None):
    """Project a year update without confusing absent evidence with an explicit clear.

    A number replaces the summary year, None clears it, and MISSING retains its
    existing search/legacy fallback. Only accepted date fields can retire that
    fallback; counts, identifiers and rejected edition changes cannot.
    """
    publication = value or {}
    published = publication.get("first_published_at") or (publication.get("edition") or {}).get("published_at")
    if published and published["precision"] != "text":
        return int(published["value"][:4])
    patch = accepted_patch or {}
    edition = patch.get("edition", MISSING)
    if "first_published_at" in patch or edition is None or (isinstance(edition, dict) and "published_at" in edition):
        return None
    return MISSING
