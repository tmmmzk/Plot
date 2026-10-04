"""Convert people and companies with their roles, one provider field at a time."""

import logging
from typing import Any

from pydantic import ValidationError

from .credit_types import CompanyContribution, PersonContribution, StoredContributors
from .normalization import _split_people, clean_text, national_library_credits, string_list, yes24_credits

CONTRIBUTORS_VERSION = 1

logger = logging.getLogger(__name__)

# Provider fields per (provider, media type), in display order. A field that is missing from a
# response is not a patch; an explicit empty list is.
PEOPLE_SOURCES = {
    ("tmdb", "movie"): ("credits.crew",),
    ("tmdb", "tv"): ("created_by",),
    **{(provider, media_type): sources for media_type in ("book", "manga", "comic") for provider, sources in (
        ("yes24", ("author",)),
        ("national-library-korea", ("AUTHOR",)),
        ("kakao-books", ("authors", "translators")),
        ("open-library", ("author_name",)),
        ("naver-books", ("author",)),
    )},
}
COMPANY_SOURCES = {
    ("anilist", "anime"): ("studios",),
    ("anilist", "manga"): ("studios",),
    ("tmdb", "movie"): ("production_companies",),
    ("tmdb", "tv"): ("production_companies", "networks"),
    ("igdb", "game"): ("involved_companies",),
}

# Only these crew jobs are kept; the full crew runs to hundreds of animators and technicians.
TMDB_CREW_ROLES = {
    "Director": "director",
    "Screenplay": "screenplay",
    "Writer": "writer",
    "Novel": "original_creator",
    "Original Story": "original_creator",
    "Characters": "original_creator",
    "Comic Book": "original_creator",
}
# Every creator role word of YES24_CREATOR_ROLES maps to a creative code, so the creator filter keeps
# the same people as before.
YES24_ROLE_CODES = {
    **dict.fromkeys(("저", "공저", "등저", "지음", "역저"), ("author",)),
    **dict.fromkeys(("글", "등글", "스토리", "각본", "각색"), ("writer",)),
    **dict.fromkeys(("그림", "만화", "작화", "일러스트", "캐릭터", "사진"), ("artist",)),
    **dict.fromkeys(("글그림", "그림글", "글사진"), ("writer", "artist")),
    **dict.fromkeys(("원저", "원작", "원작동화"), ("original_creator",)),
    **dict.fromkeys(("편", "공편", "편저", "엮음", "편역", "평역", "편집", "편집자"), ("editor",)),
    "감독": ("director",),
    "애니메이션제작": ("creative_other",),
    **dict.fromkeys(("역", "공역", "등역", "번역", "옮김", "역주"), ("translator",)),
    "감수": ("supervisor",),
    **dict.fromkeys(("해설", "해제", "주해", "도움말", "기획", "추천", "채색", "컬러"), ("other",)),
}
NATIONAL_LIBRARY_ROLE_CODES = {
    **dict.fromkeys(("저자", "지은이", "글쓴이", "지음", "저"), ("author",)),
    "글": ("writer",),
    **dict.fromkeys(("그린이", "그림"), ("artist",)),
    "원작": ("original_creator",),
    **dict.fromkeys(("편저자", "편자", "엮은이", "엮음", "편저", "편"), ("editor",)),
    **dict.fromkeys(("역자", "옮긴이", "번역자", "번역", "옮김", "역"), ("translator",)),
    **dict.fromkeys(("감수자", "감수"), ("supervisor",)),
}
# Roles counted as "제작자·저자"; an unspecified role counts too, as it always has.
CREATIVE_ROLES = {"director", "screenplay", "writer", "original_creator", "creator", "author", "artist", "editor", "creative_other"}
STUDIO_ROLES = {"animation_studio", "production", "developer"}


class ContributorsParseError(ValueError):
    """A provider field was present but cannot safely replace the stored contributions."""


def is_creative(person: dict) -> bool:
    return not person["roles"] or bool(CREATIVE_ROLES.intersection(person["roles"]))


def contributor_names(people: list[dict], companies: list[dict]) -> dict[str, list[str]]:
    """Creator, studio and publisher names, as the filters and the old name lists read them."""
    return {
        "creators": list(dict.fromkeys(person["person"]["name"] for person in people if is_creative(person))),
        "studios": list(dict.fromkeys(company["name"] for company in companies if STUDIO_ROLES.intersection(company["roles"]))),
        "publishers": list(dict.fromkeys(company["name"] for company in companies if "publisher" in company["roles"])),
    }


def _text(value: Any, path: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ContributorsParseError(path)
    return value.strip() or None


def _list(value: Any, path: str) -> list:
    if not isinstance(value, list):
        raise ContributorsParseError(path)
    return value


def _mapping(value: Any, path: str) -> dict:
    if not isinstance(value, dict):
        raise ContributorsParseError(path)
    return value


def _id(value: Any) -> str | None:
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return None
    text = str(value)
    return str(int(text)) if text.isascii() and text.isdigit() and int(text) > 0 and len(text) <= 120 else None


def person_entity(name: str) -> dict:
    """A person known only by name, with no provider reference."""
    return {"ref": None, "name": name, "native_name": None, "image_url": None, "external_url": None}


def _merge(items: list[dict], key, entry: dict, roles: list[str], source_roles: list[str]) -> None:
    """Gather the roles of one entity within one provider field."""
    for item in items:
        if key(item) == key(entry) and bool(item["roles"]) == bool(roles):
            item["roles"] += [role for role in roles if role not in item["roles"]]
            if "person" in entry:
                item["source_roles"] += [role for role in source_roles if role not in item["source_roles"]]
            return
    items.append({**entry, "roles": list(dict.fromkeys(roles)), **({"source_roles": list(dict.fromkeys(source_roles))} if "person" in entry else {})})


def _person_key(item: dict):
    ref = item["person"]["ref"]
    return ("ref", ref["provider_id"]) if ref else ("name", item["person"]["name"])


def _tmdb_people(values: list, path: str, roles_of) -> list[dict]:
    items: list[dict] = []
    for index, value in enumerate(values):
        entry = _mapping(value, f"{path}[{index}]")
        roles, source_roles = roles_of(entry, f"{path}[{index}]")
        if not roles:
            continue
        name = _text(entry.get("name"), f"{path}[{index}].name")
        if not name:
            raise ContributorsParseError(f"{path}[{index}].name")
        person_id = _id(entry.get("id"))
        ref = {"provider": "tmdb", "entity_type": "person", "provider_id": person_id} if person_id else None
        profile = _text(entry.get("profile_path"), f"{path}[{index}].profile_path")
        person = {
            "ref": ref, "name": name, "native_name": _text(entry.get("original_name"), f"{path}[{index}].original_name"),
            "image_url": f"https://image.tmdb.org/t/p/w342{profile}" if profile else None,
            "external_url": f"https://www.themoviedb.org/person/{person_id}" if person_id else None,
        }
        _merge(items, _person_key, {"person": person}, roles, source_roles)
    return items


def _crew_roles(entry: dict, path: str) -> tuple[list[str], list[str]]:
    job = _text(entry.get("job"), f"{path}.job")
    return ([TMDB_CREW_ROLES[job]], [job]) if job in TMDB_CREW_ROLES else ([], [])


def _book_people(credits: list[tuple[str, list[str], list[str]]]) -> list[dict]:
    items: list[dict] = []
    for name, roles, source_roles in credits:
        _merge(items, _person_key, {"person": person_entity(name)}, roles, source_roles)
    return items


def _author_line(value: Any, path: str) -> str | list[str]:
    """A text line or a list of text; anything else would read as an empty list and clear the authors."""
    if isinstance(value, str) or (isinstance(value, list) and all(isinstance(item, str) for item in value)):
        return value
    raise ContributorsParseError(path)


def yes24_people(value: Any) -> list[dict]:
    value = _author_line(value, "author")
    credits = []
    for names, words in yes24_credits(value):
        roles = [code for word in words for code in YES24_ROLE_CODES.get(word, ("other",))]
        credits += [(name, list(dict.fromkeys(roles)), words) for name in names]
    return _book_people(credits)


def national_library_people(value: Any) -> list[dict]:
    value = _author_line(value, "AUTHOR")
    return _book_people([
        (name, list(NATIONAL_LIBRARY_ROLE_CODES.get(word, ("other",))) if word else [], [word] if word else [])
        for name, word, _creator in national_library_credits(value)
    ])


def _named_people(value: Any, path: str, roles: list[str], *, split: bool = False) -> list[dict]:
    if split:
        if not isinstance(value, str):
            raise ContributorsParseError(path)
        names = _split_people(clean_text(value))
    else:
        if any(not isinstance(item, str) for item in _list(value, path)):
            raise ContributorsParseError(path)
        names = string_list(value, limit=1000)
    return _book_people([(name, roles, []) for name in names])


def _companies(values: list, path: str, read) -> list[dict]:
    """Companies of one provider field; `read` gives each entry's company mapping and roles."""
    items: list[dict] = []
    for index, value in enumerate(values):
        item_path = f"{path}[{index}]"
        company, roles = read(_mapping(value, item_path), item_path)
        name = _text(company.get("name"), f"{item_path}.name")
        if not name:
            raise ContributorsParseError(f"{item_path}.name")
        _merge(items, lambda item: item["provider_id"] or item["name"], {"name": name, "provider_id": _id(company.get("id"))}, roles, [])
    return items


def _igdb_company(relation: dict, path: str) -> tuple[dict, list[str]]:
    roles = [role for role in ("developer", "publisher") if relation.get(role) is True] or ["other"]
    return _mapping(relation.get("company"), f"{path}.company"), roles


def _people_source(provider: str, source: str, raw: dict) -> tuple[list[dict], str] | None:
    """Items and coverage for one provider field, or None when the response does not carry it."""
    if source == "credits.crew":
        credits = raw.get("credits")
        if not isinstance(credits, dict) or "crew" not in credits:
            return None
        return _tmdb_people(_list(credits["crew"], "credits.crew"), "credits.crew", _crew_roles), "complete"
    if source not in raw and not (source == "AUTHOR" and "author" in raw):
        return None
    if source == "created_by":
        return _tmdb_people(_list(raw[source], source), source, lambda _entry, _path: (["creator"], [])), "complete"
    if provider == "yes24":
        return yes24_people(raw[source]), "complete"
    if provider == "national-library-korea":
        return national_library_people(raw["AUTHOR"] if "AUTHOR" in raw else raw["author"]), "complete"
    if provider == "naver-books":
        return _named_people(raw[source], source, [], split=True), "complete"
    return _named_people(raw[source], source, ["translator" if source == "translators" else "author"]), "complete"


def _company_source(source: str, raw: dict) -> tuple[list[dict], str] | None:
    if source not in raw:
        return None
    if source == "studios":
        studios = _mapping(raw["studios"], "studios")
        if "nodes" not in studios:
            return None
        # Only the main studios are requested.
        return _companies(_list(studios["nodes"], "studios.nodes"), "studios.nodes", lambda entry, _path: (entry, ["animation_studio"])), "partial"
    if source == "involved_companies":
        return _companies(_list(raw[source], source), source, _igdb_company), "complete"
    role = "production" if source == "production_companies" else "network"
    return _companies(_list(raw[source], source), source, lambda entry, _path: (entry, [role])), "complete"


def contributors_patch(provider: str, media_type: str, raw: dict) -> dict[str, dict[str, tuple[list[dict], str]]]:
    """Parsed provider fields per kind. Invalid fields are left out so their stored values remain."""
    patch: dict[str, dict[str, tuple[list[dict], str]]] = {"people": {}, "companies": {}}
    raw = raw if isinstance(raw, dict) else {}
    for kind, sources, convert in (
        ("people", PEOPLE_SOURCES.get((provider, media_type), ()), lambda source: _people_source(provider, source, raw)),
        ("companies", COMPANY_SOURCES.get((provider, media_type), ()), lambda source: _company_source(source, raw)),
    ):
        for source in sources:
            model = PersonContribution if kind == "people" else CompanyContribution
            try:
                parsed = convert(source)
                if parsed is not None:
                    items = [model.model_validate({**item, "source": source}).model_dump() for item in parsed[0]]
            except (ContributorsParseError, ValidationError) as exc:
                # The error reports paths only. Do not log names or raw responses.
                location = str(exc) if isinstance(exc, ContributorsParseError) else f"{source}.schema"
                logger.warning("Contributors rejected: provider=%s location=%s", provider, location)
                continue
            if parsed is not None:
                patch[kind][source] = (items, parsed[1])
    return patch


def merge_contributors(provider: str, media_type: str, stored: dict | None, patch: dict) -> dict:
    """Replace only the provider fields in the patch; every other field keeps its items."""
    result = {}
    for kind, sources in (("people", PEOPLE_SOURCES), ("companies", COMPANY_SOURCES)):
        order = sources.get((provider, media_type), ())
        collection = (stored or {}).get(kind)
        incoming = patch.get(kind) or {}
        if not order and collection is None:
            result[kind] = None
            continue
        if not incoming:
            result[kind] = collection
            continue
        items = list((collection or {}).get("items", []))
        coverage = dict((collection or {}).get("sources", {}))
        items = [item for item in items if item["source"] not in incoming]
        for source, (new_items, source_coverage) in incoming.items():
            items += new_items
            coverage[source] = source_coverage
        rank = {source: index for index, source in enumerate(order)}
        items.sort(key=lambda item: rank.get(item["source"], len(rank)))  # stable within a field
        result[kind] = {"items": items, "sources": {source: coverage[source] for source in sorted(coverage, key=lambda source: rank.get(source, len(rank)))}}
    return StoredContributors.model_validate(result).model_dump()


def public_contributors(provider: str, media_type: str, stored: dict | None) -> dict:
    result = {}
    for kind, sources in (("people", PEOPLE_SOURCES), ("companies", COMPANY_SOURCES)):
        collection = (stored or {}).get(kind)
        supported = (provider, media_type) in sources
        result[kind] = {
            **(collection or {"items": [], "sources": {}}),
            "availability": "available" if collection and collection["sources"] else "not_requested" if supported else "unavailable",
        }
    return result


def response_contributors(provider: str, media_type: str, raw: dict) -> dict:
    return public_contributors(provider, media_type, merge_contributors(provider, media_type, None, contributors_patch(provider, media_type, raw)))
