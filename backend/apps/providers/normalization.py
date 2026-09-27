from __future__ import annotations

import re
from html import unescape
from typing import Any
from .classification import classify, page_count, isbn_identifiers


PROGRESS_UNITS = {
    "movie": "item",
    "tv": "episode",
    "anime": "episode",
    "manga": "chapter",
    "comic": "issue",
    "game": "hour",
    "book": "page",
    "boardgame": "play",
}

ANILIST_GENRE_LABELS_KO = {
    "Action": "액션",
    "Adventure": "모험",
    "Comedy": "코미디",
    "Drama": "드라마",
    "Ecchi": "에치",
    "Fantasy": "판타지",
    "Hentai": "성인",
    "Horror": "공포",
    "Mahou Shoujo": "마법소녀",
    "Mecha": "메카",
    "Music": "음악",
    "Mystery": "미스터리",
    "Psychological": "심리",
    "Romance": "로맨스",
    "Sci-Fi": "SF",
    "Slice of Life": "일상",
    "Sports": "스포츠",
    "Supernatural": "초자연",
    "Thriller": "스릴러",
}


def clean_text(value: Any) -> str:
    if isinstance(value, dict):
        value = value.get("value") or ""
    if not value:
        return ""
    text = unescape(str(value))
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"</p\s*>", "\n\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    lines = [line.strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def clean_localized_title(value: Any, original_value: Any = "") -> str:
    title = str(value or "").strip()
    original = str(original_value or "").strip()
    if not title:
        return original
    if original:
        suffix = re.search(rf"\s+-\s+{re.escape(original)}\s*$", title, flags=re.IGNORECASE)
        if suffix and suffix.start() > 0:
            title = title[: suffix.start()].strip()
    if len(title) >= 2 and title[0] == title[-1] and title[0] in {"'", '"'}:
        title = title[1:-1].strip()
    return title or original


def first_int(*values: Any) -> int | None:
    for value in values:
        if value in (None, "") or isinstance(value, bool):
            continue
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            continue
        if parsed >= 0:
            return parsed
    return None


def first_float(*values: Any) -> float | None:
    for value in values:
        if value in (None, "") or isinstance(value, bool):
            continue
        try:
            return float(value)
        except (TypeError, ValueError):
            continue
    return None


def seconds_to_hours(value: Any) -> float | None:
    seconds = first_float(value)
    if seconds is None:
        return None
    return round(seconds / 3600, 1)


def string_list(value: Any, *, limit: int = 30) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    result: list[str] = []
    for item in value:
        if isinstance(item, str):
            label = item.strip()
        elif isinstance(item, dict):
            label = str(item.get("name") or item.get("title") or "").strip()
        else:
            label = ""
        if label and label not in result:
            result.append(label)
        if len(result) >= limit:
            break
    return result


def _anilist_genres(value: Any) -> list[str]:
    return [ANILIST_GENRE_LABELS_KO.get(genre, genre) for genre in string_list(value)]


def fuzzy_date(value: Any) -> str:
    if isinstance(value, dict):
        year = first_int(value.get("year"))
        month = first_int(value.get("month"))
        day = first_int(value.get("day"))
        if not year:
            return ""
        if not month:
            return str(year)
        if not day:
            return f"{year:04d}-{month:02d}"
        return f"{year:04d}-{month:02d}-{day:02d}"
    return str(value or "").strip()


def api_date(value: Any) -> str:
    text = str(value or "").strip()
    compact = re.fullmatch(r"(\d{4})(\d{2})(\d{2})", text)
    if compact:
        return f"{compact.group(1)}-{compact.group(2)}-{compact.group(3)}"
    iso = re.match(r"^(\d{4}-\d{2}-\d{2})", text)
    return iso.group(1) if iso else text


def tmdb_image_url(path: Any, size: str = "w1280") -> str:
    value = str(path or "").strip()
    if not value:
        return ""
    if value.startswith(("http://", "https://")):
        return value
    return f"https://image.tmdb.org/t/p/{size}{value}"


def igdb_image_url(value: Any, size: str = "screenshot_big") -> str:
    if isinstance(value, dict):
        image_id = str(value.get("image_id") or "").strip()
    else:
        image_id = str(value or "").strip()
    if not image_id:
        return ""
    return f"https://images.igdb.com/igdb/image/upload/t_{size}/{image_id}.jpg"


def _name(value: Any) -> str:
    if not isinstance(value, dict):
        return ""
    return str(value.get("userPreferred") or value.get("full") or value.get("native") or "").strip()


def _image(value: Any) -> str:
    if not isinstance(value, dict):
        return ""
    return str(value.get("extraLarge") or value.get("large") or value.get("medium") or "").strip()


def _anilist_characters(raw: dict[str, Any]) -> list[dict[str, Any]]:
    connection = raw.get("characters") if isinstance(raw.get("characters"), dict) else {}
    edges = connection.get("edges") if isinstance(connection.get("edges"), list) else []
    characters: list[dict[str, Any]] = []
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        node = edge.get("node") if isinstance(edge.get("node"), dict) else {}
        voice_actors = edge.get("voiceActors") if isinstance(edge.get("voiceActors"), list) else []
        voice_actors = [actor for actor in voice_actors if isinstance(actor, dict) and _name(actor.get("name"))]
        voice_actor = voice_actors[0] if voice_actors else {}
        name = _name(node.get("name"))
        if not name:
            continue
        characters.append(
            {
                "provider_id": str(node.get("id") or ""),
                "name": name,
                "role": str(edge.get("role") or ""),
                "image_url": _image(node.get("image")),
                "voice_actor_id": str(voice_actor.get("id") or ""),
                "voice_actor_name": _name(voice_actor.get("name")),
                "voice_actor_image_url": _image(voice_actor.get("image")),
                "voice_actor_language": str(voice_actor.get("languageV2") or ""),
                "voice_actors": [
                    {
                        "id": str(actor.get("id") or ""),
                        "name": _name(actor.get("name")),
                        "native_name": str(actor["name"].get("native") or ""),
                        "image_url": _image(actor.get("image")),
                        "language": str(actor.get("languageV2") or ""),
                        "external_url": str(actor.get("siteUrl") or ""),
                    }
                    for actor in voice_actors
                ],
                "credit_id": "",
                "episode_count": None,
            }
        )
    return characters[:12]


def _tmdb_characters(raw: dict[str, Any], media_type: str) -> list[dict[str, Any]]:
    credits_key = "aggregate_credits" if media_type == "tv" else "credits"
    credits = raw.get(credits_key) if isinstance(raw.get(credits_key), dict) else {}
    cast = credits.get("cast") if isinstance(credits.get("cast"), list) else []
    characters: list[dict[str, Any]] = []
    for person in cast[:12]:
        if not isinstance(person, dict) or not person.get("name"):
            continue
        roles = person.get("roles") if isinstance(person.get("roles"), list) else []
        selected_role = roles[0] if roles and isinstance(roles[0], dict) else {}
        role = str(person.get("character") or selected_role.get("character") or "")
        characters.append(
            {
                "provider_id": str(person.get("id") or ""),
                "name": role or str(person["name"]),
                "role": "CAST",
                "image_url": tmdb_image_url(person.get("profile_path"), "w342"),
                "voice_actor_id": str(person.get("id") or ""),
                "voice_actor_name": str(person["name"]),
                "voice_actor_image_url": "",
                "voice_actor_language": "",
                "credit_id": str(person.get("credit_id") or selected_role.get("credit_id") or ""),
                "episode_count": first_int(selected_role.get("episode_count")),
            }
        )
    return characters


# Every current ISO 639-1 language with its ISO 639-2 terminology code, and the bibliographic code where
# it differs (after the slash). Open Library uses MARC codes, which follow the bibliographic set. Kept by
# hand because the set is closed; checked against pycountry 26.2.16, where all 183 pairs match. The
# withdrawn "bh" and "sh" are left out, so "bih" and "hbs" stay three-letter codes.
_ISO_639 = """
aa aar  ab abk  ae ave  af afr  ak aka  am amh  an arg  ar ara  as asm  av ava  ay aym  az aze  ba bak
be bel  bg bul  bi bis  bm bam  bn ben  bo bod/tib  br bre  bs bos  ca cat  ce che  ch cha
co cos  cr cre  cs ces/cze  cu chu  cv chv  cy cym/wel  da dan  de deu/ger  dv div  dz dzo  ee ewe
el ell/gre  en eng  eo epo  es spa  et est  eu eus/baq  fa fas/per  ff ful  fi fin  fj fij  fo fao
fr fra/fre  fy fry  ga gle  gd gla  gl glg  gn grn  gu guj  gv glv  ha hau  he heb  hi hin  ho hmo
hr hrv  ht hat  hu hun  hy hye/arm  hz her  ia ina  id ind  ie ile  ig ibo  ii iii  ik ipk  io ido
is isl/ice  it ita  iu iku  ja jpn  jv jav  ka kat/geo  kg kon  ki kik  kj kua  kk kaz  kl kal  km khm
kn kan  ko kor  kr kau  ks kas  ku kur  kv kom  kw cor  ky kir  la lat  lb ltz  lg lug  li lim  ln lin
lo lao  lt lit  lu lub  lv lav  mg mlg  mh mah  mi mri/mao  mk mkd/mac  ml mal  mn mon  mr mar
ms msa/may  mt mlt  my mya/bur  na nau  nb nob  nd nde  ne nep  ng ndo  nl nld/dut  nn nno  no nor
nr nbl  nv nav  ny nya  oc oci  oj oji  om orm  or ori  os oss  pa pan  pi pli  pl pol  ps pus  pt por
qu que  rm roh  rn run  ro ron/rum  ru rus  rw kin  sa san  sc srd  sd snd  se sme  sg sag  si sin
sk slk/slo  sl slv  sm smo  sn sna  so som  sq sqi/alb  sr srp  ss ssw  st sot  su sun  sv swe  sw swa
ta tam  te tel  tg tgk  th tha  ti tir  tk tuk  tl tgl  tn tsn  to ton  tr tur  ts tso  tt tat  tw twi
ty tah  ug uig  uk ukr  ur urd  uz uzb  ve ven  vi vie  vo vol  wa wln  wo wol  xh xho  yi yid  yo yor
za zha  zh zho/chi  zu zul
"""
TWO_LETTER_LANGUAGES = {
    three: two
    for two, threes in zip(*[iter(_ISO_639.split())] * 2)
    for three in threes.split("/")
}
# Retired MARC codes that Open Library records still carry. Only read for Open Library: several of them
# ("tag", "tar", "lap") name other languages in ISO 639-3. Language libraries do not handle these
# either, which is part of why this table is kept by hand.
OPEN_LIBRARY_LANGUAGES = {
    "cam": "km", "esp": "eo", "far": "fo", "fri": "fy", "gae": "gd", "gag": "gl", "gua": "gn", "int": "ia",
    "iri": "ga", "lan": "oc", "mla": "mg", "mol": "ro", "sao": "sm", "scc": "sr", "scr": "hr", "sho": "sn",
    "snh": "si", "sso": "st", "swz": "ss", "taj": "tg", "tag": "tl", "tar": "tt", "tsw": "tn",
    "eth": "gez", "lap": "smi",
}
# Not a language: undetermined, uncoded, and no linguistic content.
NO_LANGUAGE = {"und", "mis", "zxx"}
# TMDB's own codes: "cn" is Cantonese and "xx" means no spoken language.
TMDB_LANGUAGES = {"cn": "yue", "xx": ""}
PROVIDER_LANGUAGES = {"tmdb": TMDB_LANGUAGES, "open-library": OPEN_LIBRARY_LANGUAGES}


def language_code(value: Any, provider_codes: dict[str, str] | None = None) -> str:
    """One code per language across providers: ISO 639-1 where it exists, else the three-letter code."""
    code = str(value or "").strip().lower()
    if provider_codes and code in provider_codes:
        code = provider_codes[code]
    code = TWO_LETTER_LANGUAGES.get(code, code)
    return code if re.fullmatch(r"[a-z]{2,3}", code) and code not in NO_LANGUAGE else ""


def _open_library_language(edition: dict[str, Any]) -> str:
    languages = edition.get("languages") if isinstance(edition.get("languages"), list) else []
    if not languages or not isinstance(languages[0], dict):
        return ""
    return str(languages[0].get("key") or "").rsplit("/", 1)[-1]


def _split_people(value: Any) -> list[str]:
    if isinstance(value, list):
        return string_list(value)
    if not isinstance(value, str):
        return []
    return [item.strip() for item in re.split(r"[|^,]", value) if item.strip()]


def national_library_creators(value: Any) -> list[str]:
    """Extract creators from NL responsibility statements; keep other credits in raw."""
    if isinstance(value, list):
        value = ";".join(string_list(value))
    if not isinstance(value, str):
        return []
    names: list[str] = []
    is_creator = True
    for part in re.split(r"[;；|^\n]", clean_text(value)):
        part = part.strip()
        prefix = re.match(r"^(저자|지은이|글쓴이|글|그린이|그림|원작|편저자|편자|엮은이|역자|옮긴이|번역자|번역|감수자|감수)\s*[:：]\s*", part)
        if prefix:
            is_creator = prefix[1] not in {"역자", "옮긴이", "번역자", "번역", "감수자", "감수"}
            part = part[prefix.end():]
        suffix = re.search(r"\s+(지음|저|글|그림|원작|엮음|편저|편|옮김|번역|역|감수)$", part)
        if suffix:
            is_creator = suffix[1] not in {"옮김", "번역", "역", "감수"}
            part = part[:suffix.start()].strip()
        if not is_creator:
            continue
        if part.startswith("[") and part.endswith("]"):
            part = part[1:-1].strip()
        if part and part not in names:
            names.append(part)
    return names


# YES24 credits read "이름[,이름] 역할[,역할]", joined by "/" (sometimes "|" or ","), e.g.
# "후지모토 타츠키 글,그림", "헤르만 헤세 저/전영애 역" or "다나카 요시키 원작,미츠하라 카츠미 글,그림".
# Some put the role first ("글 김민성 / 그림 김현정"). Like the NL statements, translators,
# supervisors, colorists and similar contributors are not creators. Names that never get a role keep
# their full text. Roles were collected from about 2,000 YES24 author lines.
YES24_CREATOR_ROLES = {
    "저", "공저", "등저", "편저", "역저", "글", "등글", "그림", "글그림", "그림글", "글사진", "사진", "만화", "작화",
    "일러스트", "캐릭터", "스토리", "각본", "원저", "원작", "원작동화", "각색", "편", "공편", "엮음", "편역", "평역",
    "편집", "편집자", "지음", "감독", "애니메이션제작",
}
YES24_OTHER_ROLES = {
    "역", "공역", "등역", "번역", "옮김", "역주", "감수", "해설", "해제", "주해", "도움말", "기획", "추천", "채색", "컬러",
}
_YES24_ROLES = YES24_CREATOR_ROLES | YES24_OTHER_ROLES
_YES24_ROLE_PATTERN = "|".join(sorted(_YES24_ROLES, key=len, reverse=True))
_YES24_CREDIT = re.compile(rf"^(?P<name>.+?)\s+(?P<role>{_YES24_ROLE_PATTERN})$")
_YES24_LEADING_ROLES = re.compile(rf"^(?P<role>(?:{_YES24_ROLE_PATTERN})(?:\s+(?:{_YES24_ROLE_PATTERN}))*)\s+(?P<name>.+)$")
# A few credits drop the space before the role ("조태정편저"); only these roles, and only after a
# name long enough that the role cannot be the name's own last syllable.
_YES24_JOINED_CREDIT = re.compile(r"^(?P<name>.{3,}?)(?P<role>편저|공저|등저|저)$")
_YES24_OTHERS = re.compile(r"\s+외(?:\s*\d+\s*[명인])?$")
_TRAILING_AFFILIATION = re.compile(r"\s*\([^()]*\)$")


def yes24_creators(value: Any) -> list[str]:
    """Creator names from a YES24 author line, without role words, other contributors or affiliations."""
    if isinstance(value, list):
        value = "/".join(string_list(value))
    if not isinstance(value, str):
        return []
    credits: list[tuple[list[str], set[str]]] = []
    for group in re.split(r"[/|]", clean_text(value)):
        pending: list[str] = []
        closed = False
        for part in group.split(","):
            part = _YES24_OTHERS.sub("", part.strip())
            if part in _YES24_ROLES and closed:
                credits[-1][1].add(part)  # the "그림" of "글,그림"
                continue
            match = _YES24_CREDIT.match(part) or _YES24_JOINED_CREDIT.match(part) or _YES24_LEADING_ROLES.match(part)
            if match:
                credits.append(([*pending, match["name"]], set(match["role"].split())))
                pending, closed = [], True
            elif part and part not in _YES24_ROLES:
                pending.append(part)
                closed = False
        if pending:
            credits.append((pending, set()))
    names: list[str] = []
    for credit_names, roles in credits:
        if roles and not roles & YES24_CREATOR_ROLES:
            continue
        for name in credit_names:
            # "장성락(REDICE STUDIO)" and "세이노(SayNo)" are the same people as their plain names.
            name = _TRAILING_AFFILIATION.sub("", _YES24_OTHERS.sub("", name)).strip()
            if name and name not in names:
                names.append(name)
    return names


def normalize_metadata(
    provider_key: str,
    media_type: str,
    raw: dict[str, Any] | None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    metadata = metadata if isinstance(metadata, dict) else {}
    normalized: dict[str, Any] = {
        "description": clean_text(metadata.get("description")),
        "backdrop_url": str(metadata.get("backdrop_url") or ""),
        "genres": string_list(metadata.get("genres")),
        "media_format": str(metadata.get("media_format") or metadata.get("format") or ""),
        "media_status": str(metadata.get("media_status") or metadata.get("status") or ""),
        "source": str(metadata.get("source") or ""),
        "studios": string_list(metadata.get("studios")),
        "average_score": first_float(metadata.get("average_score")),
        "duration_minutes": first_int(metadata.get("duration_minutes")),
        "season": str(metadata.get("season") or ""),
        "season_year": first_int(metadata.get("season_year")),
        "characters": [],
        "release_date": str(metadata.get("release_date") or ""),
        "end_date": str(metadata.get("end_date") or ""),
        "creators": string_list(metadata.get("creators")),
        "publishers": string_list(metadata.get("publishers")),
        "platforms": string_list(metadata.get("platforms")),
        "language": language_code(metadata.get("language"), PROVIDER_LANGUAGES.get(provider_key)),
        "isbn": str(metadata.get("isbn") or ""),
        "episode_count": first_int(metadata.get("episode_count")),
        "chapter_count": first_int(metadata.get("chapter_count")),
        "volume_count": first_int(metadata.get("volume_count")),
        "page_count": first_int(metadata.get("page_count")),
        "time_to_beat_hastily_hours": first_float(metadata.get("time_to_beat_hastily_hours")),
        "time_to_beat_normally_hours": first_float(metadata.get("time_to_beat_normally_hours")),
        "time_to_beat_completely_hours": first_float(metadata.get("time_to_beat_completely_hours")),
        "time_to_beat_count": first_int(metadata.get("time_to_beat_count")),
        "progress_unit": PROGRESS_UNITS.get(media_type, "item"),
    }
    normalized.update(classify(provider_key, media_type, raw))
    normalized["score_scale"] = 100 if provider_key in {"anilist", "igdb"} else 10
    for field in ("publication_format", "edition_statement", "volume_label", "series_title", "edition_title", "availability_status"):
        normalized[field] = str(metadata.get(field) or "")

    if provider_key == "anilist":
        studios = raw.get("studios") if isinstance(raw.get("studios"), dict) else {}
        normalized.update(
            description=clean_text(raw.get("description")) or normalized["description"],
            backdrop_url=str(raw.get("bannerImage") or normalized["backdrop_url"]),
            genres=_anilist_genres(raw.get("genres") or normalized["genres"]),
            media_format=str(raw.get("format") or normalized["media_format"]),
            media_status=str(raw.get("status") or normalized["media_status"]),
            source=str(raw.get("source") or normalized["source"]),
            studios=string_list(studios.get("nodes")) or normalized["studios"],
            average_score=first_float(raw.get("averageScore"), raw.get("meanScore"), normalized["average_score"]),
            duration_minutes=first_int(raw.get("duration"), normalized["duration_minutes"]),
            season=str(raw.get("season") or normalized["season"]),
            season_year=first_int(raw.get("seasonYear"), normalized["season_year"]),
            characters=_anilist_characters(raw),
            release_date=fuzzy_date(raw.get("startDate")) or normalized["release_date"],
            end_date=fuzzy_date(raw.get("endDate")) or normalized["end_date"],
            episode_count=first_int(raw.get("episodes"), normalized["episode_count"]),
            chapter_count=first_int(raw.get("chapters"), normalized["chapter_count"]),
            volume_count=first_int(raw.get("volumes"), normalized["volume_count"]),
        )
    elif provider_key == "tmdb":
        production_companies = raw.get("production_companies")
        creators = string_list(raw.get("created_by"))
        if media_type == "movie":
            credits = raw.get("credits") if isinstance(raw.get("credits"), dict) else {}
            crew = credits.get("crew") if isinstance(credits.get("crew"), list) else []
            creators = [str(person.get("name")) for person in crew if isinstance(person, dict) and person.get("job") == "Director" and person.get("name")]
        runtime_values = raw.get("episode_run_time") if isinstance(raw.get("episode_run_time"), list) else []
        normalized.update(
            description=clean_text(raw.get("overview")) or normalized["description"],
            backdrop_url=tmdb_image_url(raw.get("backdrop_path")) or normalized["backdrop_url"],
            genres=string_list(raw.get("genres")) or normalized["genres"],
            media_format="MOVIE" if media_type == "movie" else "TV",
            media_status=str(raw.get("status") or normalized["media_status"]),
            studios=string_list(production_companies) or normalized["studios"],
            average_score=first_float(raw.get("vote_average"), normalized["average_score"]),
            duration_minutes=first_int(raw.get("runtime"), runtime_values[0] if runtime_values else None, normalized["duration_minutes"]),
            characters=_tmdb_characters(raw, media_type),
            release_date=fuzzy_date(raw.get("release_date") or raw.get("first_air_date")) or normalized["release_date"],
            end_date=fuzzy_date(raw.get("last_air_date")) or normalized["end_date"],
            creators=creators or normalized["creators"],
            episode_count=first_int(raw.get("number_of_episodes"), normalized["episode_count"]),
            language=language_code(raw.get("original_language"), TMDB_LANGUAGES) or normalized["language"],
        )
    elif provider_key == "open-library":
        work = raw.get("_work") if isinstance(raw.get("_work"), dict) else raw
        edition = raw.get("_edition") if isinstance(raw.get("_edition"), dict) else {}
        first_sentence = work.get("first_sentence") or raw.get("first_sentence")
        description = work.get("description") or raw.get("description") or first_sentence
        # A search result lists the publishers of every edition, so only the chosen edition's count. The
        # stored normalized copy is not a fallback either: items saved earlier kept that full list there.
        publishers = string_list(edition.get("publishers"))
        isbn_values = edition.get("isbn_13") or edition.get("isbn_10") or raw.get("isbn") or []
        normalized.update(
            description=clean_text(description) or normalized["description"],
            genres=string_list(work.get("subjects"), limit=12) or string_list(raw.get("subject"), limit=12) or normalized["genres"],
            media_format=str(edition.get("physical_format") or normalized["media_format"]),
            creators=string_list(raw.get("author_name")) or normalized["creators"],
            publishers=publishers,
            language=language_code(_open_library_language(edition), OPEN_LIBRARY_LANGUAGES) or normalized["language"],
            isbn=str(isbn_values[0] if isinstance(isbn_values, list) and isbn_values else isbn_values or normalized["isbn"]),
            release_date=fuzzy_date(edition.get("publish_date") or work.get("first_publish_date") or raw.get("first_publish_year")) or normalized["release_date"],
            page_count=first_int(edition.get("number_of_pages"), raw.get("number_of_pages_median"), raw.get("number_of_pages"), normalized["page_count"]),
        )
    elif provider_key == "kakao-books":
        normalized.update(
            description=clean_text(raw.get("contents")) or normalized["description"],
            media_status=str(raw.get("status") or normalized["media_status"]),
            creators=_split_people(raw.get("authors")) or normalized["creators"],
            publishers=string_list(raw.get("publisher")) or normalized["publishers"],
            isbn=str(raw.get("isbn") or normalized["isbn"]),
            release_date=api_date(raw.get("datetime")) or normalized["release_date"],
        )
    elif provider_key == "yes24":
        content_detail = raw.get("contentDetail") if isinstance(raw.get("contentDetail"), dict) else {}
        yes24_score = first_float(raw.get("starScore"))
        normalized.update(
            description=clean_text(content_detail.get("bookSummary") or content_detail.get("bookIntroduction"))
            or normalized["description"],
            media_format=str(raw.get("itemFormat") or normalized["media_format"]),
            media_status=str(raw.get("itemStatus") or normalized["media_status"]),
            creators=yes24_creators(raw.get("author") or normalized["creators"]),
            publishers=string_list(raw.get("publisher")) or normalized["publishers"],
            average_score=yes24_score if yes24_score is not None and yes24_score > 0 else normalized["average_score"],
            isbn=str(raw.get("isbn13") or raw.get("isbn10") or normalized["isbn"]),
            release_date=api_date(raw.get("publishDate")) or normalized["release_date"],
            page_count=page_count(raw.get("pages")) or normalized["page_count"],
        )
    elif provider_key == "naver-books":
        normalized.update(
            description=clean_text(raw.get("description")) or normalized["description"],
            creators=_split_people(clean_text(raw.get("author"))) or normalized["creators"],
            publishers=string_list(clean_text(raw.get("publisher"))) or normalized["publishers"],
            isbn=str(raw.get("isbn") or normalized["isbn"]),
            release_date=api_date(raw.get("pubdate")) or normalized["release_date"],
        )
    elif provider_key == "national-library-korea":
        normalized.update(
            media_format=str(raw.get("FORM") or normalized["media_format"]),
            creators=national_library_creators(raw.get("AUTHOR") or raw.get("author") or normalized["creators"]),
            publishers=string_list(str(raw.get("PUBLISHER") or "")) or normalized["publishers"],
            isbn=str(raw.get("EA_ISBN") or normalized["isbn"]),
            release_date=api_date(raw.get("REAL_PUBLISH_DATE") or raw.get("PUBLISH_PREDATE")) or normalized["release_date"],
            page_count=page_count(raw.get("PAGE")) or normalized["page_count"],
        )
    elif provider_key == "igdb":
        companies = raw.get("involved_companies") if isinstance(raw.get("involved_companies"), list) else []
        time_to_beat = raw.get("_time_to_beat") if isinstance(raw.get("_time_to_beat"), dict) else {}
        developers: list[str] = []
        publishers: list[str] = []
        for relation in companies:
            if not isinstance(relation, dict):
                continue
            company = relation.get("company") if isinstance(relation.get("company"), dict) else {}
            name = str(company.get("name") or "").strip()
            if name and relation.get("developer"):
                developers.append(name)
            if name and relation.get("publisher"):
                publishers.append(name)
        artwork = next(iter(raw.get("artworks") or raw.get("screenshots") or []), {})
        normalized.update(
            description=clean_text(raw.get("summary") or raw.get("storyline")) or normalized["description"],
            backdrop_url=igdb_image_url(artwork) or normalized["backdrop_url"],
            genres=string_list(raw.get("genres")) or normalized["genres"],
            media_format=str((raw.get("game_type") or {}).get("type") if isinstance(raw.get("game_type"), dict) else raw.get("game_type") or normalized["media_format"]),
            media_status=str((raw.get("game_status") or {}).get("status") if isinstance(raw.get("game_status"), dict) else raw.get("game_status") or normalized["media_status"]),
            studios=developers or normalized["studios"],
            publishers=publishers or normalized["publishers"],
            average_score=first_float(raw.get("total_rating"), raw.get("rating"), normalized["average_score"]),
            release_date=fuzzy_date(raw.get("release_date_text")) or normalized["release_date"],
            platforms=string_list(raw.get("platforms")) or normalized["platforms"],
            time_to_beat_hastily_hours=seconds_to_hours(time_to_beat.get("hastily")) or normalized["time_to_beat_hastily_hours"],
            time_to_beat_normally_hours=seconds_to_hours(time_to_beat.get("normally")) or normalized["time_to_beat_normally_hours"],
            time_to_beat_completely_hours=seconds_to_hours(time_to_beat.get("completely")) or normalized["time_to_beat_completely_hours"],
            time_to_beat_count=first_int(time_to_beat.get("count"), normalized["time_to_beat_count"]),
        )
    else:
        normalized.update(
            description=clean_text(raw.get("description") or raw.get("overview") or raw.get("summary")) or normalized["description"],
            genres=string_list(raw.get("genres")) or normalized["genres"],
        )

    if provider_key == "kakao-books":
        normalized["isbn_identifiers"] = isbn_identifiers(raw.get("isbn"))
        normalized["isbn"] = next(iter(normalized["isbn_identifiers"]), normalized["isbn"])
    if provider_key == "open-library":
        edition = raw.get("_edition") if isinstance(raw.get("_edition"), dict) else {}
        normalized["edition_id"] = edition.get("key") or ""
        normalized["edition_statement"] = str(edition.get("edition_name") or edition.get("physical_format") or "")
    if provider_key == "national-library-korea":
        normalized.update(
            publication_format=str(raw.get("FORM") or ""),
            edition_statement=str(raw.get("EDITION_STMT") or raw.get("FORM_DETAIL") or ""),
            volume_label=str(raw.get("VOL") or ""),
            series_title=str(raw.get("SERIES_TITLE") or ""),
        )
    if provider_key == "yes24":
        kind = raw.get("goodsType")
        normalized["publication_format"] = "전자책" if kind == "eBook" or str(raw.get("goodsSortNm") or "").startswith("eBook-") else "종이책" if kind in {"도서", "만화"} else ""
        normalized["edition_statement"] = str(raw.get("itemFormat") or "")
    if provider_key == "igdb":
        normalized["edition_title"] = str(raw.get("version_title") or "")
    if provider_key in {"yes24", "kakao-books"}:
        normalized["availability_status"] = normalized["media_status"]
    return normalized


def canonical_total(media_type: str, normalized: dict[str, Any]) -> int | None:
    if media_type in {"anime", "tv"}:
        return first_int(normalized.get("episode_count"))
    if media_type == "manga":
        return first_int(normalized.get("chapter_count"))
    if media_type == "book":
        return first_int(normalized.get("page_count"))
    if media_type == "movie":
        return 1
    return None
