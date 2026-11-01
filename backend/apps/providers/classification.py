"""Content classification never changes a provider's native identifier namespace."""
import re

from .types import item_summary


def classify(provider, native_type, raw):
    raw = raw if isinstance(raw, dict) else {}
    category, basis = native_type, "provider_type"
    if provider == "yes24":
        kind = str(raw.get("goodsType") or "")
        path = str(raw.get("goodsSortNm") or "")
        if kind == "만화":
            category, basis = "manga", "goodsType"
        elif path.endswith("-라이트노벨"):
            category, basis = "book", "goodsSortNm"
        elif "만화" in path.split("-"):
            category, basis = "manga", "goodsSortNm"
        elif kind == "도서":
            category, basis = "book", "goodsType"
        else:
            basis = "unknown"
    elif provider == "anilist":
        if raw.get("format") == "NOVEL":
            category, basis = "book", "format"
    elif provider == "tmdb":
        genres = raw.get("genre_ids") or [g.get("id") for g in (raw.get("genres") or []) if isinstance(g, dict)]
        if 16 in genres:
            category, basis = "anime", "genres"
    elif provider == "open-library":
        work = raw.get("_work") if isinstance(raw.get("_work"), dict) else raw
        subjects = work.get("subjects") or work.get("subject") or []
        if "form:manga" in subjects:
            category, basis = "manga", "subjects:form:manga"
        else:
            basis = "unknown"
    elif provider in {"kakao-books", "national-library-korea"}:
        basis = "unknown"
    return {"library_category": category, "classification_basis": basis}


def classification_out(classified: dict) -> dict:
    """A classification as search and catalog responses give it."""
    return {"automatic": classified["library_category"], "basis": classified["classification_basis"]}


def classified_summary(raw, **fields):
    """A work a provider points at, as a summary that says how it would be filed."""
    classified = classify(fields["provider"], fields["media_type"], raw)
    return {**item_summary(**fields), "classification": classification_out(classified)}


def page_count(value):
    """Only parse a single explicit page count, never compound bibliographic extents."""
    if isinstance(value, bool):
        return None
    match = re.fullmatch(r"\s*(\d+)\s*(?:p\.?|pages?|쪽|페이지)?\s*", str(value or ""), re.I)
    return int(match[1]) if match and int(match[1]) > 0 else None


def isbn_identifiers(value):
    result = []
    for token in str(value or "").split():
        token = token.replace("-", "").upper()
        if len(token) == 13 and token.isdigit():
            valid = sum(int(n) * (1 if i % 2 == 0 else 3) for i, n in enumerate(token)) % 10 == 0
        elif re.fullmatch(r"\d{9}[\dX]", token):
            valid = sum((10 - i) * (10 if n == "X" else int(n)) for i, n in enumerate(token)) % 11 == 0
        else:
            valid = False
        if valid and token not in result:
            result.append(token)
    return sorted(result, key=len, reverse=True)


def single_isbn(value) -> str | None:
    """The ISBN13 key of the one book a value names. The ISBN10 and ISBN13 of a book count once; no
    ISBN or several books give None, since a lookup by ISBN could not pick one result."""
    keys = isbn_keys(value)
    return next(iter(keys)) if len(keys) == 1 else None


def isbn_keys(value):
    """Comparable ISBN13 keys, including the equivalent of valid ISBN10 values."""
    keys = set()
    for isbn in isbn_identifiers(value):
        if len(isbn) == 10:
            base = "978" + isbn[:9]
            check = (-sum(int(n) * (1 if i % 2 == 0 else 3) for i, n in enumerate(base))) % 10
            isbn = base + str(check)
        keys.add(isbn)
    return keys
