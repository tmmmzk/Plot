import json
from threading import Barrier
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, SimpleTestCase, TestCase, override_settings
from plot.test_client import CatalogClient as Client

from apps.providers.adapters.anilist import search_anilist
from apps.providers.adapters.igdb import fetch_igdb_detail
from apps.providers.adapters.kakao_books import search_kakao_books
from apps.providers.adapters.national_library import search_national_library_korea
from apps.providers.adapters.open_library import fetch_open_library_detail
from apps.providers.adapters.tmdb import fetch_tmdb_detail, popular_tmdb
from apps.providers.adapters.yes24 import fetch_yes24_detail, search_yes24_books
from apps.providers.cache import invalidate_search_cache, search_cache_namespace
from apps.providers.contributors import is_creative, response_contributors
from apps.providers.credentials import missing_required_credentials
from apps.providers.parsing import normalize_search_query
from apps.providers.search import popular_tmdb_cached, search_provider_cached
from apps.providers.types import (
    ProviderSearchError,
    ProviderSearchResult,
    ProviderSearchResults,
    ProviderUnavailableError,
)

def creator_names(metadata):
    """Creative people in a response, as the creator filter reads them."""
    return [person["person"]["name"] for person in metadata["catalog"]["contributors"]["people"]["items"] if is_creative(person)]


def company_names(metadata, role):
    return [company["name"] for company in metadata["catalog"]["contributors"]["companies"]["items"] if role in company["roles"]]


from .adapters.anilist import (
    ANILIST_OUTAGE_MESSAGE,
    anilist_payload,
    discover_anilist_section,
)
from .adapters.igdb import discover_igdb_section
from .adapters.tmdb import discover_tmdb_section
from .adapters.yes24 import discover_yes24_section
from .cache_policy import (
    classify_media_state,
    detail_cache_ttl,
    metadata_refresh_ttl,
    structure_cache_ttl,
)
from .characters import fetch_character_detail
from .discover import (
    DISCOVER_STALE_RETRY_SECONDS,
    discover_media_type,
    discover_section_cached,
)
from .models import ProviderConfig
from .normalization import (
    canonical_total,
    clean_localized_title,
    national_library_creators,
    normalize_metadata,
)
from .structure import (
    fetch_anilist_structure,
    fetch_igdb_structure,
    fetch_open_library_structure,
    fetch_tmdb_structure,
)


class StubResponse:
    def __init__(self, payload):
        self.payload = payload

    def json(self):
        return self.payload

    def raise_for_status(self):
        return None


class StubClient:
    def __init__(self, *payloads):
        self.responses = [payload if isinstance(payload, BaseException) else StubResponse(payload) for payload in payloads]
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return False

    def get(self, url, **kwargs):
        self.calls.append(("GET", url, kwargs))
        response = self.responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response

    def post(self, url, **kwargs):
        self.calls.append(("POST", url, kwargs))
        return self.responses.pop(0)


class ProviderNormalizationTests(SimpleTestCase):
    def test_tmdb_localized_title_drops_duplicate_original_suffix(self):
        self.assertEqual(clean_localized_title("'세브란스: 단절' - Severance", "Severance"), "세브란스: 단절")
        self.assertEqual(clean_localized_title("Spider-Man: Homecoming", "Spider-Man: Homecoming"), "Spider-Man: Homecoming")

    def test_anilist_progress_and_details(self):
        normalized = normalize_metadata(
            "anilist",
            "anime",
            {
                "episodes": 24,
                "duration": 23,
                "description": "Story",
                "startDate": {"year": 2024, "month": 1, "day": 2},
                "endDate": {"year": 2024, "month": 6, "day": 18},
                "genres": ["Drama"],
                "studios": {"nodes": [{"name": "Studio"}]},
                "averageScore": 82,
            },
        )
        self.assertEqual(normalized["episode_count"], 24)
        self.assertEqual(normalized["progress_unit"], "episode")
        self.assertEqual(normalized["release_date"], "2024-01-02")
        self.assertEqual(company_names(normalized, "animation_studio"), ["Studio"])
        self.assertEqual(canonical_total("anime", normalized), 24)

    def test_anilist_preserves_each_japanese_voice_actor_for_a_character(self):
        normalized = normalize_metadata("anilist", "anime", {
            "characters": {"edges": [{
                "role": "MAIN",
                "node": {"id": 10, "name": {"full": "Hero"}},
                "voiceActors": [
                    {
                        "id": 20,
                        "name": {"full": "Actor One", "native": "声優一"},
                        "image": {"large": "https://example.com/one.jpg"},
                        "languageV2": "Japanese",
                        "siteUrl": "https://anilist.co/staff/20",
                    },
                    {"id": 21, "name": {"full": "Actor Two"}, "languageV2": "Japanese"},
                ],
            }]},
        })

        hero = normalized["catalog"]["credits"]["characters"]["items"][0]
        self.assertEqual(hero["character"]["name"], "Hero")
        voices = hero["performances"]
        self.assertEqual([credit["performer"]["name"] for credit in voices], ["Actor One", "Actor Two"])
        self.assertEqual(voices[0]["performer"]["native_name"], "声優一")
        self.assertEqual(voices[0]["performer"]["external_url"], "https://anilist.co/staff/20")
        self.assertEqual(voices[0]["language"], "ja")

    def test_anilist_localizes_genres_and_preserves_unknown_values(self):
        normalized = normalize_metadata(
            "anilist",
            "anime",
            {"genres": ["Action", "Mahou Shoujo", "Sci-Fi", "New Genre"]},
        )

        self.assertEqual(normalized["genres"], ["액션", "마법소녀", "SF", "New Genre"])

        saved = normalize_metadata("anilist", "anime", {}, {"genres": ["Drama", "Custom"]})
        self.assertEqual(saved["genres"], ["드라마", "Custom"])

    def test_tmdb_tv_progress_credits_and_runtime(self):
        normalized = normalize_metadata(
            "tmdb",
            "tv",
            {
                "number_of_episodes": 18,
                "episode_run_time": [52],
                "genres": [{"name": "Drama"}],
                "created_by": [{"name": "Creator"}],
                "production_companies": [{"name": "Network Studio"}],
                "aggregate_credits": {
                    "cast": [{
                        "id": 10,
                        "name": "Actor",
                        "roles": [{"character": "Lead", "credit_id": "credit-1", "episode_count": 8}],
                        "profile_path": "/actor.jpg",
                    }]
                },
                "first_air_date": "2020-03-04",
            },
        )
        self.assertEqual(normalized["episode_count"], 18)
        self.assertEqual(normalized["catalog"]["screen"]["runtime"], {"minutes": 52, "scope": "episode", "basis": "reported"})
        self.assertEqual(creator_names(normalized), ["Creator"])
        credit = normalized["catalog"]["credits"]["performers"]["items"][0]["performances"][0]
        self.assertEqual(credit["character_name"], "Lead")
        self.assertEqual(credit["performer"]["ref"]["provider_id"], "10")
        self.assertIsNone(credit["character_ref"])
        self.assertEqual(credit["source_credit_id"], "credit-1")
        self.assertEqual(credit["episode_count"], 8)

    def test_languages_share_one_code_across_providers(self):
        def tmdb(code):
            return normalize_metadata("tmdb", "movie", {"original_language": code})["catalog"]["screen"]["original_language"] or ""

        def open_library(code):
            return normalize_metadata("open-library", "book", {"_edition": {"languages": [{"key": f"/languages/{code}"}]}})["language"]

        self.assertEqual([tmdb("ja"), tmdb("KO"), tmdb("cn"), tmdb("xx")], ["ja", "ko", "yue", ""])
        self.assertEqual([open_library("eng"), open_library("kor"), open_library("fre"), open_library("haw")], ["en", "ko", "fr", "haw"])
        # TMDB and Open Library meet on one code for every language that has a two-letter one.
        for tmdb_code, marc_code in [("ta", "tam"), ("bn", "ben"), ("te", "tel"), ("hy", "arm"), ("mi", "mao"), ("sr", "scc")]:
            self.assertEqual(open_library(marc_code), tmdb(tmdb_code))
        self.assertEqual([open_library("und"), open_library("zxx"), open_library("mis"), open_library("mul")], ["", "", "", "mul"])
        # Retired MARC codes Open Library still uses; they mean other languages elsewhere, so only it reads them.
        self.assertEqual([open_library("tar"), open_library("mol"), open_library("tag"), open_library("lap")], ["tt", "ro", "tl", "smi"])
        self.assertEqual(tmdb("tag"), "tag")
        self.assertEqual(normalize_metadata("open-library", "book", {}, {"language": "tar"})["language"], "")
        # The withdrawn "bh" would read as Bhojpuri, so the Bihari group keeps its own code.
        self.assertEqual(open_library("bih"), "bih")
        # Old publication fields are converted explicitly by migration, not on normal reads.
        self.assertEqual(normalize_metadata("open-library", "book", {}, {"language": "jpn"})["language"], "")
        self.assertIsNone(normalize_metadata("tmdb", "movie", {}, {"language": "xx"})["catalog"]["screen"]["original_language"])

    def test_open_library_ignores_the_publishers_of_every_edition(self):
        search_result = {"author_name": ["Author"], "publisher": ["Penguin", "Gallimard", "Mondadori"]}
        self.assertEqual(normalize_metadata("open-library", "book", search_result)["publishers"], [])
        saved_earlier = normalize_metadata("open-library", "book", search_result, {"publishers": ["Penguin", "Gallimard"]})
        self.assertEqual(saved_earlier["publishers"], [])
        with_edition = {**search_result, "_edition": {"publishers": ["Penguin"]}}
        self.assertEqual(normalize_metadata("open-library", "book", with_edition)["publishers"], ["Penguin"])

    def test_open_library_edition_pages_take_priority(self):
        normalized = normalize_metadata(
            "open-library",
            "book",
            {
                "author_name": ["Author"],
                "number_of_pages_median": 300,
                "_work": {"description": {"value": "Book description"}, "subjects": ["Fantasy"]},
                "_edition": {
                    "number_of_pages": 321,
                    "publishers": ["Publisher"],
                    "publish_date": "2022-05-01",
                    "isbn_13": ["9788936434595"],
                    "languages": [{"key": "/languages/eng"}],
                },
            },
        )
        self.assertEqual(normalized["page_count"], 321)
        self.assertEqual(normalized["progress_unit"], "page")
        self.assertEqual(normalized["publishers"], ["Publisher"])
        self.assertEqual(normalized["isbn"], "9788936434595")
        self.assertEqual(canonical_total("book", normalized), 321)

    def test_korean_book_and_legacy_naver_metadata_do_not_invent_pages(self):
        kakao = normalize_metadata(
            "kakao-books",
            "book",
            {
                "contents": "Intro",
                "authors": ["Writer"],
                "publisher": "Press",
                "isbn": "123 456",
                "datetime": "2024-01-02T00:00:00.000+09:00",
            },
        )
        naver = normalize_metadata(
            "naver-books",
            "book",
            {
                "description": "Intro",
                "author": "Writer^Editor",
                "publisher": "Press",
                "isbn": "456",
                "pubdate": "20240103",
            },
        )
        self.assertIsNone(kakao["page_count"])
        self.assertIsNone(naver["page_count"])
        self.assertEqual(creator_names(kakao), ["Writer"])
        self.assertEqual(creator_names(naver), ["Writer", "Editor"])
        marked = normalize_metadata("naver-books", "book", {"author": "<b>Writer</b>^Editor &amp; Co"})
        self.assertEqual(creator_names(marked), ["Writer", "Editor & Co"])
        self.assertEqual(kakao["release_date"], "2024-01-02")
        self.assertEqual(naver["release_date"], "2024-01-03")

    def test_national_library_metadata_uses_official_book_fields(self):
        normalized = normalize_metadata(
            "national-library-korea",
            "book",
            {
                "AUTHOR": "Writer",
                "PUBLISHER": "Press",
                "EA_ISBN": "9788936434595",
                "PUBLISH_PREDATE": "2024-02-03",
                "PAGE": "312",
            },
        )
        self.assertEqual(creator_names(normalized), ["Writer"])
        self.assertEqual(normalized["publishers"], ["Press"])
        self.assertEqual(normalized["isbn"], "9788936434595")
        self.assertEqual(normalized["release_date"], "2024-02-03")
        self.assertEqual(normalized["page_count"], 312)

    def test_national_library_responsibility_statements(self):
        cases = [
            ("저자 : FUJIMOTO Tatsuki", ["FUJIMOTO Tatsuki"]),
            ("저자: Tatsuki Fujimoto ;역자: 김시내", ["Tatsuki Fujimoto"]),
            ("저자: [후지모토 타츠키] ;역자: 김시내", ["후지모토 타츠키"]),
            ("지은이: J.K. 롤링 ;그린이: 미나리마 ;옮긴이: 강동혁", ["J.K. 롤링", "미나리마"]),
            ("J.K. 롤링 지음 ;강동혁 옮김", ["J.K. 롤링"]),
            ("저자 : 투어라이브;저자 : 심연지;", ["투어라이브", "심연지"]),
            ("지은이：양관수；감수：김철수", ["양관수"]),
            ("저자: 김하나|이둘^김하나\n역자: 김셋;박넷", ["김하나", "이둘"]),
            ("옮긴이: 강동혁;지은이: J.K. 롤링", ["J.K. 롤링"]),
            ("저자: Fujimoto, Tatsuki", ["Fujimoto, Tatsuki"]),
            ("<b>저자:</b> 윤선경<br>역자: 김철수", ["윤선경"]),
            ("배창환", ["배창환"]),
            ("역자: 김시내", []),
            ("김시내 옮김", []),
            ("저자: ;역자: 김시내", []),
            ("", []), (None, []), (123, []),
        ]
        for raw, expected in cases:
            with self.subTest(author=raw):
                self.assertEqual(national_library_creators(raw), expected)
                metadata = normalize_metadata("national-library-korea", "book", {"AUTHOR": raw})
                self.assertEqual(creator_names(metadata), expected)

    def test_national_library_migration_reparses_saved_names_without_changing_raw(self):
        from apps.media.contributors import contributors_payload, migrate_contributors

        raw = {"author": "저자: Tatsuki Fujimoto ;역자: 김시내"}
        saved = {"creators": ["저자: Tatsuki Fujimoto ;역자: 김시내"]}
        for source in [raw, {}]:
            metadata, _ = migrate_contributors("national-library-korea", "book", {"raw": source, "normalized": dict(saved)})
            self.assertEqual(creator_names({"catalog": {"contributors": contributors_payload("national-library-korea", "book", metadata)}}), ["Tatsuki Fujimoto"])
        self.assertEqual(raw["author"], "저자: Tatsuki Fujimoto ;역자: 김시내")
        self.assertEqual(saved["creators"], ["저자: Tatsuki Fujimoto ;역자: 김시내"])
        self.assertEqual(creator_names(normalize_metadata("national-library-korea", "book", {"AUTHOR": "역자: 김시내"}, saved)), [])

    def test_national_library_rules_do_not_change_other_provider_names(self):
        raw = {"authors": ["저자: Pen Name", "Fujimoto, Tatsuki"]}
        self.assertEqual(creator_names(normalize_metadata("kakao-books", "book", raw)), raw["authors"])

    def test_yes24_metadata_uses_extended_book_fields(self):
        normalized = normalize_metadata(
            "yes24",
            "book",
            {
                "author": "Writer, Translator",
                "publisher": "Press",
                "isbn13": "9788936434595",
                "publishDate": "2024-02-03",
                "itemStatus": "판매중",
                "itemFormat": "152*225mm",
                "pages": 584,
                "starScore": 9.4,
                "contentDetail": {
                    "bookIntroduction": "Introduction",
                    "bookSummary": "Synopsis",
                },
            },
        )
        self.assertEqual(normalized["description"], "Synopsis")
        self.assertEqual(creator_names(normalized), ["Writer", "Translator"])
        self.assertEqual(normalized["publishers"], ["Press"])
        self.assertEqual(normalized["isbn"], "9788936434595")
        self.assertEqual(normalized["release_date"], "2024-02-03")
        self.assertEqual(normalized["page_count"], 584)
        self.assertEqual(normalized["average_score"], 9.4)
        self.assertEqual(canonical_total("book", normalized), 584)

    def test_yes24_creators_drop_roles_and_other_contributors(self):
        # Author lines collected from the YES24 search API.
        cases = [
            ("후지모토 타츠키 글,그림", ["후지모토 타츠키"]),
            ("고토게 코요하루 글그림 ", ["고토게 코요하루"]),
            ("헤르만 헤세 저/전영애 역", ["헤르만 헤세"]),
            ("J.K. 롤링 저/짐 케이,닐 패커 그림/강동혁 역", ["J.K. 롤링", "짐 케이", "닐 패커"]),
            ("J.D. 샐린저 저/김욱동,염경숙 공역", ["J.D. 샐린저"]),
            ("장성락(REDICE STUDIO) 글그림/추공 원저/기소형 글", ["장성락", "추공", "기소형"]),
            ("슬리피-C 글그림/UMI 각색/싱숑 원저", ["슬리피-C", "UMI", "싱숑"]),
            ("다나카 요시키 원작,미츠하라 카츠미 글,그림", ["다나카 요시키", "미츠하라 카츠미"]),
            ("스티븐 기즈 저/구세희 역, 제임스 클리어 저/이한이 역", ["스티븐 기즈", "제임스 클리어"]),
            ("김난도,전미영 등저", ["김난도", "전미영"]),
            ("김민희 글/최우빈 그림/강대진 감수", ["김민희", "최우빈"]),
            ("전지은 글/유영근 그림/노규식 감수 외", ["전지은", "유영근"]),
            ("이광웅 외 글/그림수레 외 그림/조경철 외 감수", ["이광웅", "그림수레"]),
            ("한국철학사상연구회 기획/김교빈 글", ["김교빈"]),
            ("세이노,데이비드 브룩스저", ["세이노", "데이비드 브룩스"]),
            ("조태정편저", ["조태정"]),
            ("제롬 데이비드 샐린저 저", ["제롬 데이비드 샐린저"]),
            ("칼 세이건", ["칼 세이건"]),
            ("Writer, Translator", ["Writer", "Translator"]),
            ("글 김민성 / 그림 김현정", ["김민성", "김현정"]),
            ("글 만화 김태원 / 컬러 이찬원", ["김태원"]),
            ("전재운  지음 | 이두원 그림 | 조욱 감수", ["전재운", "이두원"]),
            ("Gege Akutami 원저/Ballad Kitaguni 글/Hiroshi Seko 각본/유유리 역", ["Gege Akutami", "Ballad Kitaguni", "Hiroshi Seko"]),
            ("정상민,이홍석 글/뭉선생 그림/이우일 캐릭터", ["정상민", "이홍석", "뭉선생", "이우일"]),
            ("신카이 마코토 저/민경욱 등역", ["신카이 마코토"]),
            ("노희경 원저/이성숙,노을 공편", ["노희경", "이성숙", "노을"]),
            ("홍길동 글,그림,채색", ["홍길동"]),
            ("스토리 a. 글/홍종현 그림", ["스토리 a.", "홍종현"]),
            ("박태준 역", []),
            ("", []), (None, []), (123, []),
        ]
        for raw, expected in cases:
            with self.subTest(author=raw):
                self.assertEqual(creator_names(normalize_metadata("yes24", "book", {"author": raw})), expected)

    def test_yes24_migration_reparses_saved_creators(self):
        from apps.media.contributors import contributors_payload, migrate_contributors

        def migrated(raw):
            metadata, _ = migrate_contributors("yes24", "book", {"raw": raw, "normalized": {"creators": ["후지모토 타츠키 글", "그림"]}})
            return contributors_payload("yes24", "book", metadata)

        people = migrated({})["people"]
        self.assertEqual([(item["person"]["name"], item["roles"], item["source"]) for item in people["items"]], [("후지모토 타츠키", ["writer", "artist"], "author")])
        self.assertEqual(people["sources"], {"author": "unknown"})
        # A fresh author line wins, even when it names no creator.
        translator = migrated({"author": "박태준 역"})["people"]["items"]
        self.assertEqual([(item["person"]["name"], item["roles"]) for item in translator], [("박태준", ["translator"])])

    def test_recently_finished_works_refresh_like_active_ones(self):
        from datetime import date, timedelta

        from .cache_policy import classify_media_state

        def state(status, ended_days_ago):
            ended = (date.today() - timedelta(days=ended_days_ago)).isoformat()
            return classify_media_state("anilist", "anime", {"status": status, "end_date": ended})

        self.assertEqual(state("FINISHED", 10), "active")
        self.assertEqual(state("FINISHED", 60), "stable")
        self.assertEqual(classify_media_state("tmdb", "movie", {"status": "Released", "release_date": date.today().isoformat()}), "active")
        self.assertEqual(classify_media_state("tmdb", "movie", {"status": "Released"}), "stable")

    def test_yes24_zero_score_is_treated_as_missing(self):
        normalized = normalize_metadata("yes24", "book", {"starScore": 0})
        self.assertIsNone(normalized["average_score"])

    def test_igdb_platforms_companies_and_artwork(self):
        normalized = normalize_metadata(
            "igdb",
            "game",
            {
                "summary": "Game summary",
                "platforms": [{"name": "PC"}],
                "genres": [{"name": "RPG"}],
                "artworks": [{"image_id": "art"}],
                "_time_to_beat": {
                    "hastily": 36_000,
                    "normally": 54_000,
                    "completely": 72_000,
                    "count": 120,
                },
                "involved_companies": [
                    {"developer": True, "publisher": False, "company": {"name": "Developer"}},
                    {"developer": False, "publisher": True, "company": {"name": "Publisher"}},
                ],
            },
        )
        self.assertEqual(normalized["catalog"]["game"]["platforms"], ["PC"])
        self.assertEqual(company_names(normalized, "developer"), ["Developer"])
        self.assertEqual(company_names(normalized, "publisher"), ["Publisher"])
        self.assertEqual(normalized["progress_unit"], "hour")
        self.assertEqual(normalized["catalog"]["game"]["time_to_beat"], {"hastily_seconds": 36_000, "normally_seconds": 54_000, "completely_seconds": 72_000, "sample_count": 120, "basis": "reported"})
        self.assertIn("art", normalized["backdrop_url"])


class ProviderCachePolicyTests(SimpleTestCase):
    @override_settings(
        PLOT_CACHE_ACTIVE_SECONDS=21_600,
        PLOT_CACHE_UPCOMING_SECONDS=3_600,
        PLOT_DETAIL_STABLE_CACHE_SECONDS=15_552_000,
        PLOT_STRUCTURE_STABLE_CACHE_SECONDS=31_536_000,
        PLOT_STATIC_CACHE_SECONDS=31_536_000,
        PLOT_METADATA_ACTIVE_REFRESH_SECONDS=86_400,
        PLOT_METADATA_STABLE_REFRESH_SECONDS=15_552_000,
    )
    def test_cache_policy_tracks_media_lifecycle(self):
        self.assertEqual(classify_media_state("tmdb", "tv", {"status": "Returning Series"}), "active")
        self.assertEqual(classify_media_state("tmdb", "tv", {"status": "Ended"}), "stable")
        self.assertEqual(classify_media_state("anilist", "anime", {"status": "NOT_YET_RELEASED"}), "upcoming")
        self.assertEqual(classify_media_state("open-library", "book", {}), "static")
        self.assertEqual(detail_cache_ttl("tmdb", "tv", {"status": "Returning Series"}), 21_600)
        self.assertEqual(detail_cache_ttl("tmdb", "tv", {"status": "Ended"}), 15_552_000)
        self.assertEqual(metadata_refresh_ttl("stable"), 15_552_000)

    @override_settings(
        PLOT_CACHE_ACTIVE_SECONDS=21_600,
        PLOT_STRUCTURE_STABLE_CACHE_SECONDS=31_536_000,
    )
    def test_finished_season_is_long_lived_even_while_show_is_active(self):
        structure = {
            "groups": [{"id": "1", "item_count": 2}],
            "items": [
                {"released_at": {"value": "2020-01-01", "precision": "day", "basis": "reported"}},
                {"released_at": {"value": "2020-01-08", "precision": "day", "basis": "reported"}},
            ],
        }
        ttl = structure_cache_ttl(
            "tmdb",
            "tv",
            "1",
            structure,
            {"status": "Returning Series"},
        )
        self.assertEqual(ttl, 31_536_000)


class ProviderCacheTests(TestCase):
    def setUp(self):
        cache.clear()
        self.provider = ProviderConfig.objects.create(
            provider_key="cache-test",
            display_name="Cache test",
            media_types=["book"],
            capabilities=["search"],
        )

    @patch("apps.providers.search.search_provider")
    def test_search_results_are_cached(self, search_provider):
        search_provider.return_value = ProviderSearchResults([
            ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Cached",
            )
        ])
        first = search_provider_cached(self.provider, "query", ["book"])
        second = search_provider_cached(self.provider, "query", ["book"])
        self.assertEqual(first.results[0].title, "Cached")
        self.assertEqual(second.results[0].title, "Cached")
        self.assertEqual(search_provider.call_count, 1)

    @patch("apps.providers.discover._fetch_discover_section")
    def test_discover_sections_are_shared_and_cached(self, fetch_section):
        fetch_section.return_value = [
            ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Discovered",
            )
        ]

        first = discover_section_cached(self.provider, "book", "popular", limit=10)
        second = discover_section_cached(self.provider, "book", "popular", limit=10)

        self.assertEqual(first[0].title, "Discovered")
        self.assertEqual(second[0].title, "Discovered")
        fetch_section.assert_called_once_with(self.provider, "book", "popular", limit=10)

    @patch("apps.providers.discover.cache_set")
    @patch("apps.providers.discover.cache_get")
    @patch("apps.providers.discover._fetch_discover_section", side_effect=httpx.ReadTimeout("timed out"))
    def test_discover_sections_use_stale_results_during_upstream_failure(self, fetch_section, cache_get, cache_set):
        stale = [
            ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Stale discovery",
            ).__dict__,
        ]
        cache_get.side_effect = [None, stale]

        results = discover_section_cached(self.provider, "book", "popular", limit=10)

        self.assertEqual(results[0].title, "Stale discovery")
        fetch_section.assert_called_once_with(self.provider, "book", "popular", limit=10)
        cache_set.assert_called_once()
        self.assertEqual(cache_set.call_args.args[0], cache_get.call_args_list[0].args[0])
        self.assertEqual(cache_set.call_args.args[1], stale)
        self.assertEqual(cache_set.call_args.args[2], DISCOVER_STALE_RETRY_SECONDS)

    @patch("apps.providers.discover.cache_get")
    @patch("apps.providers.discover._fetch_discover_section")
    def test_discover_sections_do_not_hide_client_errors_with_stale_results(self, fetch_section, cache_get):
        request = httpx.Request("GET", "https://example.com")
        response = httpx.Response(401, request=request)
        fetch_section.side_effect = httpx.HTTPStatusError(
            "unauthorized",
            request=request,
            response=response,
        )
        cache_get.side_effect = [None, [{"title": "Must not be used"}]]

        with self.assertRaises(httpx.HTTPStatusError):
            discover_section_cached(self.provider, "book", "popular", limit=10)

        cache_get.assert_called_once()

    @patch("apps.providers.discover.cache_get")
    @patch("apps.providers.discover._fetch_discover_section", side_effect=ProviderSearchError("invalid request"))
    def test_discover_sections_do_not_hide_provider_errors_with_stale_results(self, fetch_section, cache_get):
        cache_get.side_effect = [None, [{"title": "Must not be used"}]]

        with self.assertRaisesMessage(ProviderSearchError, "invalid request"):
            discover_section_cached(self.provider, "book", "popular", limit=10)

        cache_get.assert_called_once()

    @patch("apps.providers.discover.cache_get")
    @patch("apps.providers.discover._fetch_discover_section")
    def test_discover_sections_use_stale_results_for_retryable_status(self, fetch_section, cache_get):
        request = httpx.Request("GET", "https://example.com")
        response = httpx.Response(503, request=request)
        fetch_section.side_effect = httpx.HTTPStatusError(
            "unavailable",
            request=request,
            response=response,
        )
        cache_get.side_effect = [
            None,
            [ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Stale discovery",
            ).__dict__],
        ]

        results = discover_section_cached(self.provider, "book", "popular", limit=10)

        self.assertEqual(results[0].title, "Stale discovery")

    @patch("apps.providers.discover.cache_get")
    @patch(
        "apps.providers.discover._fetch_discover_section",
        side_effect=ProviderUnavailableError("temporarily unavailable"),
    )
    def test_discover_sections_use_stale_results_for_temporary_provider_failure(self, fetch_section, cache_get):
        cache_get.side_effect = [
            None,
            [ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Stale discovery",
            ).__dict__],
        ]

        results = discover_section_cached(self.provider, "book", "popular", limit=10)

        self.assertEqual(results[0].title, "Stale discovery")

    @patch("apps.providers.discover.discover_section_cached")
    def test_discover_media_type_fetches_sections_concurrently_in_display_order(self, fetch_section):
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="yes24",
            defaults={
                "display_name": "YES24",
                "enabled": True,
                "media_types": ["book"],
            },
        )
        provider.set_credentials({"api_key": "test"})
        provider.save()
        started = Barrier(3)

        def fetch(_provider, media_type, section_key, *, limit):
            started.wait(timeout=2)
            return [ProviderSearchResult(
                provider_key="yes24",
                provider_name="YES24",
                provider_id=section_key,
                media_type=media_type,
                title=section_key,
            )]

        fetch_section.side_effect = fetch

        sections, problems = discover_media_type("book", limit=10)

        self.assertEqual(problems, [])
        self.assertEqual([section.key for section in sections], ["realtime", "bestseller", "new"])
        self.assertEqual([section.items[0].title for section in sections], ["realtime", "bestseller", "new"])

    @patch("apps.providers.discover.discover_section_cached")
    def test_discover_keeps_successful_sections_and_reports_repeated_errors_once(self, fetch_section):
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={"display_name": "AniList", "enabled": True},
        )
        result = ProviderSearchResult(
            provider_key="anilist", provider_name="AniList", provider_id="1",
            media_type="anime", title="Trending",
        )
        for error, message in [
            (ProviderSearchError("unavailable"), "unavailable"),
            (httpx.ReadTimeout("timed out"), "Network error: ReadTimeout"),
            (json.JSONDecodeError("invalid", "", 0), "공급자 응답을 읽지 못했습니다. 다시 시도해 주세요."),
        ]:
            with self.subTest(error=type(error).__name__):
                def fetch(_provider, media_type, section_key, *, limit):
                    if section_key == "trending":
                        return [result]
                    raise error

                fetch_section.side_effect = fetch
                sections, problems = discover_media_type("anime")

                self.assertEqual([section.key for section in sections], ["trending"])
                self.assertEqual(sections[0].items, [result])
                self.assertEqual([problem.message for problem in problems], [message])
                self.assertEqual(problems[0].provider_name, "AniList")

    @patch("apps.providers.search.popular_tmdb")
    def test_tmdb_popular_results_are_cached_for_the_ranking_picker(self, popular):
        popular.return_value = [
            ProviderSearchResult(
                provider_key="tmdb",
                provider_name="TMDB",
                provider_id="1",
                media_type="movie",
                title="Popular",
            )
        ]

        first = popular_tmdb_cached(self.provider, ["movie"], limit=30)
        second = popular_tmdb_cached(self.provider, ["movie"], limit=30)

        self.assertEqual(first[0].title, "Popular")
        self.assertEqual(second[0].title, "Popular")
        popular.assert_called_once_with(self.provider, ["movie"], limit=30)

    @patch("apps.providers.search.cache_get")
    @patch("apps.providers.search.popular_tmdb", side_effect=httpx.ReadTimeout("timed out"))
    def test_tmdb_popular_uses_stale_results_when_upstream_times_out(self, popular, cache_get):
        cache_get.side_effect = [
            None,
            [
                ProviderSearchResult(
                    provider_key="tmdb",
                    provider_name="TMDB",
                    provider_id="1",
                    media_type="movie",
                    title="Stale popular",
                ).__dict__
            ],
        ]

        results = popular_tmdb_cached(self.provider, ["movie"], limit=30)

        self.assertEqual(results[0].title, "Stale popular")
        popular.assert_called_once_with(self.provider, ["movie"], limit=30)

    @patch("apps.providers.search.cache_get")
    @patch("apps.providers.search.popular_tmdb")
    def test_tmdb_popular_uses_stale_results_for_retryable_upstream_status(self, popular, cache_get):
        request = httpx.Request("GET", "https://api.themoviedb.org/3/movie/popular")
        response = httpx.Response(503, request=request)
        popular.side_effect = httpx.HTTPStatusError("unavailable", request=request, response=response)
        cache_get.side_effect = [
            None,
            [
                ProviderSearchResult(
                    provider_key="tmdb",
                    provider_name="TMDB",
                    provider_id="1",
                    media_type="movie",
                    title="Stale popular",
                ).__dict__
            ],
        ]

        results = popular_tmdb_cached(self.provider, ["movie"], limit=30)

        self.assertEqual(results[0].title, "Stale popular")
        popular.assert_called_once_with(self.provider, ["movie"], limit=30)

    @patch("apps.providers.search.search_provider")
    def test_search_cache_normalizes_query_but_separates_result_dimensions(self, search_provider):
        search_provider.return_value = ProviderSearchResults([
            ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Cached",
            )
        ])

        search_provider_cached(self.provider, "  FOO\u3000bar  ", ["book"])
        search_provider_cached(self.provider, "foo bar", ["book"])
        self.assertEqual(search_provider.call_count, 1)
        search_provider.assert_called_once_with(self.provider, "FOO bar", ["book"], page=1)

        search_provider_cached(self.provider, "foo bar", ["movie"])
        self.provider.settings = {"locale": "ja-JP"}
        search_provider_cached(self.provider, "foo bar", ["book"])
        self.assertEqual(search_provider.call_count, 3)

    @override_settings(PLOT_SEARCH_CACHE_SECONDS=86_400)
    @patch("apps.providers.search.cache_set")
    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([]))
    def test_search_cache_uses_configured_24_hour_ttl(self, search_provider, cache_set):
        search_provider_cached(self.provider, "query", ["book"])
        cache_set.assert_called_once_with(cache_set.call_args.args[0], {"results": [], "has_more": False, "pagination": []}, 86_400)

    @patch("apps.providers.search.search_provider")
    def test_search_cache_invalidation_is_user_scoped(self, search_provider):
        search_provider.return_value = ProviderSearchResults([
            ProviderSearchResult(
                provider_key="cache-test",
                provider_name="Cache test",
                provider_id="1",
                media_type="book",
                title="Cached",
            )
        ])
        cache.set("unrelated-cache-key", "keep", timeout=None)
        first_user_id = 101
        other_user_id = 202

        first_namespace = search_cache_namespace(first_user_id)
        other_namespace = search_cache_namespace(other_user_id)
        self.assertEqual(first_namespace, other_namespace)
        search_provider_cached(
            self.provider,
            "query",
            ["book"],
            cache_namespace=first_namespace,
        )
        search_provider_cached(
            self.provider,
            "query",
            ["book"],
            cache_namespace=other_namespace,
        )
        self.assertEqual(search_provider.call_count, 1)

        invalidate_search_cache(first_user_id)
        refreshed_namespace = search_cache_namespace(first_user_id)
        self.assertNotEqual(refreshed_namespace, other_namespace)
        search_provider_cached(
            self.provider,
            "query",
            ["book"],
            cache_namespace=refreshed_namespace,
        )
        search_provider_cached(
            self.provider,
            "query",
            ["book"],
            cache_namespace=search_cache_namespace(other_user_id),
        )

        self.assertEqual(search_provider.call_count, 2)
        self.assertEqual(search_cache_namespace(other_user_id), other_namespace)
        self.assertEqual(cache.get("unrelated-cache-key"), "keep")

    def test_search_query_normalization(self):
        self.assertEqual(normalize_search_query("  Ｔｅｓｔ\u3000 query\n"), "Test query")


class ProviderAdapterTests(TestCase):
    def setUp(self):
        cache.clear()

    def provider(self, key: str, media_types: list[str], credentials: dict | None = None):
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key=key,
            defaults={
                "display_name": key,
                "enabled": True,
                "media_types": media_types,
                "capabilities": ["search", "details"],
                "settings": {"locale": "ko-KR", "fallback_locale": "en-US"},
            },
        )
        if credentials is not None:
            provider.set_credentials(credentials)
            provider.save()
        return provider

    def test_anilist_payload_preserves_retryable_failures(self):
        request = httpx.Request("POST", "https://graphql.anilist.co")
        response = httpx.Response(
            503,
            json={"errors": [{"message": "Service unavailable"}]},
            request=request,
        )
        with self.assertRaises(httpx.HTTPStatusError):
            anilist_payload(response, "fallback")

        response = httpx.Response(200, content=b"not-json", request=request)
        with self.assertRaisesMessage(ProviderUnavailableError, "fallback"):
            anilist_payload(response, "fallback")

        response = httpx.Response(
            200,
            json={"errors": [{"message": "Temporarily disabled due to severe stability issues"}]},
            request=request,
        )
        with self.assertRaisesMessage(ProviderUnavailableError, ANILIST_OUTAGE_MESSAGE):
            anilist_payload(response, "fallback")

    @patch("apps.providers.http_client.client")
    def test_tmdb_discover_uses_section_endpoint_and_filters_unsafe_items(self, client):
        provider = self.provider("tmdb", ["movie", "tv"], {"api_key": "key"})
        client.return_value = StubClient({
            "results": [
                {"id": 1, "title": "Adult", "poster_path": "/adult.jpg", "adult": True},
                {"id": 2, "title": "No poster", "poster_path": None},
                {"id": 3, "title": "Movie", "poster_path": "/movie.jpg", "release_date": "2026-10-02"},
            ]
        })

        results = discover_tmdb_section(provider, "movie", "upcoming", limit=10)

        self.assertEqual([item.title for item in results], ["Movie"])
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/movie/upcoming"))
        self.assertEqual(call[2]["params"]["region"], "KR")

    @patch("apps.providers.http_client.client")
    def test_anilist_discover_applies_status_and_adult_filter(self, client):
        provider = self.provider("anilist", ["anime", "manga"])
        client.return_value = StubClient({
            "data": {"Page": {"media": [{
                "id": 11,
                "title": {"english": "Upcoming", "native": "新作"},
                "startDate": {"year": 2027},
                "coverImage": {"large": "https://example.com/anime.jpg"},
                "siteUrl": "https://anilist.co/anime/11",
            }]}}
        })

        results = discover_anilist_section(provider, "anime", "upcoming", limit=12)

        self.assertEqual(results[0].title, "Upcoming")
        variables = client.return_value.calls[0][2]["json"]["variables"]
        self.assertEqual(variables["status"], "NOT_YET_RELEASED")
        self.assertEqual(variables["sort"], ["POPULARITY_DESC"])
        self.assertEqual(variables["perPage"], 12)
        self.assertIn("isAdult: false", client.return_value.calls[0][2]["json"]["query"])

    @patch("apps.providers.http_client.client")
    def test_anilist_discover_omits_empty_optional_variable_values(self, client):
        provider = self.provider("anilist", ["anime", "manga"])
        client.return_value = StubClient({"data": {"Page": {"media": []}}})

        discover_anilist_section(provider, "anime", "trending", limit=5)

        request = client.return_value.calls[0][2]["json"]
        self.assertNotIn("status", request["variables"])
        self.assertNotIn("startDateGreater", request["variables"])

    def test_every_provider_request_names_the_app(self):
        from apps.providers import http_client
        with http_client.client(self.provider("anilist", ["anime"])) as client:
            self.assertEqual(client.headers["User-Agent"], "Plot/1.0")

    def test_provider_requests_get_no_more_time_than_their_deadline_leaves(self):
        import time
        from apps.providers import http_client
        provider = self.provider("anilist", ["anime"])
        with http_client.client(provider) as client:
            self.assertEqual(client.event_hooks["request"], [])
        with http_client.deadline(time.monotonic() + 2), http_client.client(provider) as client:
            request = client.build_request("GET", "https://graphql.anilist.co")
            for hook in client.event_hooks["request"]:
                hook(request)
            # The provider's 8 seconds give way to the 2 left.
            self.assertTrue(all(0 < value <= 2 for value in request.extensions["timeout"].values()))
        with http_client.deadline(time.monotonic() - 1), http_client.client(provider) as client:
            request = client.build_request("GET", "https://graphql.anilist.co")
            with self.assertRaises(http_client.DeadlineExceeded):
                for hook in client.event_hooks["request"]:
                    hook(request)

    @patch("apps.providers.http_client.client")
    def test_anilist_details_carry_one_full_page_of_characters_and_search_asks_for_none(self, client):
        from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE, fetch_anilist_detail, search_anilist
        provider = self.provider("anilist", ["anime", "manga"])
        client.return_value = StubClient({"data": {"Media": {"id": 5}}}, {"data": {"Page": {"media": []}}})
        fetch_anilist_detail(provider, "5", "anime")
        search_anilist(provider, "orbit", ["anime"])
        detail, search = (call[2]["json"] for call in client.return_value.calls)
        self.assertEqual((ANILIST_CHARACTERS_PER_PAGE, detail["variables"]["charactersPerPage"]), (25, 25))
        # Search results show only their cards, so they ask AniList for no characters.
        self.assertNotIn("characters", search["query"])

    @patch("apps.providers.http_client.client")
    def test_igdb_discover_preserves_popscore_rank_and_excludes_addons(self, client):
        provider = self.provider("igdb", ["game"], {"client_id": "client", "access_token": "token"})
        client.return_value = StubClient(
            [
                {"game_id": 2, "value": 10},
                {"game_id": 1, "value": 9},
                {"game_id": 3, "value": 8},
            ],
            [
                {"id": 1, "name": "Second", "cover": {"image_id": "one"}, "game_type": {"type": "Main Game"}},
                {"id": 2, "name": "First", "cover": {"image_id": "two"}, "game_type": {"type": "Main Game"}},
                {"id": 3, "name": "DLC", "cover": {"image_id": "three"}, "game_type": {"type": "DLC Addon"}},
            ],
        )

        results = discover_igdb_section(provider, "popular", limit=10)

        self.assertEqual([item.title for item in results], ["First", "Second"])
        self.assertTrue(client.return_value.calls[0][1].endswith("/popularity_primitives"))
        self.assertIn("popularity_type = 1", client.return_value.calls[0][2]["content"])
        self.assertTrue(client.return_value.calls[1][1].endswith("/games"))

    @patch("apps.providers.http_client.client")
    def test_yes24_discover_uses_category_api_and_filters_adult_items(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        client.return_value = StubClient({
            "success": True,
            "data": {"items": [
                {"itemId": 1, "title": "Adult", "adultYn": "Y"},
                {
                    "itemId": 2,
                    "title": "Book",
                    "author": "Writer",
                    "adultYn": "N",
                    "cover": "https://example.com/book.jpg",
                },
            ]},
        })

        results = discover_yes24_section(provider, "bestseller", limit=10)

        self.assertEqual([item.title for item in results], ["Book"])
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/category/bestseller"))
        self.assertEqual(call[2]["params"]["categoryId"], "001")
        self.assertEqual(call[2]["params"]["pageSize"], 10)

    @patch("apps.providers.http_client.client")
    def test_tmdb_popular_balances_movie_and_tv_and_skips_unsafe_items(self, client):
        provider = self.provider("tmdb", ["movie", "tv"], {"api_key": "key"})
        http = StubClient(
            {
                "results": [
                    {"id": 1, "title": "Adult", "poster_path": "/adult.jpg", "adult": True},
                    {"id": 2, "title": "Movie", "poster_path": "/movie.jpg", "release_date": "2025-01-02"},
                ]
            },
            {
                "results": [
                    {"id": 3, "name": "No Poster", "poster_path": None},
                    {"id": 4, "name": "TV", "poster_path": "/tv.jpg", "first_air_date": "2024-04-05"},
                ]
            },
        )
        client.return_value = http

        results = popular_tmdb(provider, ["movie", "tv"], limit=2)

        self.assertEqual([(item.media_type, item.title) for item in results], [("movie", "Movie"), ("tv", "TV")])
        self.assertEqual([call[1] for call in http.calls], ["https://api.themoviedb.org/3/movie/popular", "https://api.themoviedb.org/3/tv/popular"])
        self.assertTrue(all(item.poster_url.startswith("https://image.tmdb.org/t/p/w342/") for item in results))

    def test_anilist_dates_that_name_no_calendar_day_are_left_out(self):
        from apps.providers.characters import _anilist_date
        # February 29 is a birthday without a year; a date that never was is no date at all.
        self.assertEqual(_anilist_date({"year": None, "month": 2, "day": 29}), {"value": "--02-29", "precision": "month_day", "basis": "reported"})
        self.assertIsNone(_anilist_date({"year": None, "month": 2, "day": 30}))
        self.assertIsNone(_anilist_date({"year": 2023, "month": 2, "day": 29}))
        self.assertEqual(_anilist_date({"year": 1999, "month": None, "day": None}), {"value": "1999", "precision": "year", "basis": "reported"})

    @patch("apps.providers.characters.client")
    def test_anilist_character_detail_parses_height_and_preserves_spoilers(self, client):
        self.provider("anilist", ["anime"])
        client.return_value = StubClient({
            "data": {
                "Character": {
                    "id": 10,
                    "name": {
                        "full": "Hero",
                        "native": "勇者",
                        "alternative": [f"Alias {index}" for index in range(12)],
                        "alternativeSpoiler": ["Secret A", "Secret B"],
                    },
                    "image": {"large": "https://example.com/hero.jpg"},
                    "description": "**Height:** 161 cm\n[Hero](https://example.com) is _brave_. ~!Secret past.!~",
                    "gender": "Female",
                    "dateOfBirth": {"year": None, "month": 3, "day": 4},
                    "age": "45-",
                    "siteUrl": "https://anilist.co/character/10",
                    "media": {
                        "edges": [{
                            "characterRole": "MAIN",
                            "node": {
                                "id": 1,
                                "type": "ANIME",
                                "title": {"userPreferred": "Show", "native": "作品"},
                                "coverImage": {"medium": "https://example.com/show.jpg"},
                                "startDate": {"year": 2024},
                                "siteUrl": "https://anilist.co/anime/1",
                            },
                        }],
                    },
                },
            },
        })

        detail = fetch_character_detail("anilist", entity_id="10")

        self.assertEqual(detail["description"], "Hero is brave. ~!Secret past.!~")
        self.assertEqual(detail["height"], "161 cm")
        self.assertEqual(detail["age"], "45")
        self.assertEqual(
            detail["alternative_names"],
            [
                *[{"text": f"Alias {index}", "spoiler": False} for index in range(10)],
                {"text": "Secret A", "spoiler": True},
                {"text": "Secret B", "spoiler": True},
            ],
        )
        # A birthday without its year is a date as far as AniList knows it, not text to parse again.
        self.assertEqual(detail["birth_date"], {"value": "--03-04", "precision": "month_day", "basis": "reported"})
        self.assertNotIn("provider_key", detail)
        self.assertIsNone(detail["blood_type"])
        self.assertNotIn("performer", detail)
        self.assertEqual(detail["appearances"][0]["title"], "Show")

    @patch("apps.providers.characters.client")
    def test_tmdb_person_dates_are_kept_as_far_as_tmdb_gives_them(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        # A year alone is all TMDB knows of some people; it stays a year, and an odd form stays as text.
        for given, expected in (
            ("1952", {"value": "1952", "precision": "year", "basis": "reported"}),
            ("1952-00-00", {"value": "1952-00-00", "precision": "text", "basis": "reported"}),
            (None, None),
        ):
            with self.subTest(birthday=given):
                cache.clear()
                client.return_value = StubClient({"id": 31, "name": "Actor", "biography": "Biography", "birthday": given, "deathday": given})
                detail = fetch_character_detail("tmdb", entity_id="31")
                self.assertEqual((detail["birth_date"], detail["death_date"]), (expected, expected))

    @patch("apps.providers.characters.client")
    def test_tmdb_person_detail_uses_person_id_and_preserves_biography_and_appearances(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        stub = StubClient(
            {
                "id": 30,
                "name": "Actor",
                "original_name": "Actor",
                "profile_path": "/actor.jpg",
                "biography": "Biography",
                "birthday": "1990-01-02",
                "place_of_birth": "Seoul",
                "known_for_department": "Acting",
                "gender": 1,
                "combined_credits": {
                    "cast": [{
                        "id": 99,
                        "name": "Another Show",
                        "media_type": "tv",
                        "character": "Other Role",
                        "credit_id": "other-credit",
                        "first_air_date": "2024-01-01",
                        "poster_path": "/show.jpg",
                        "popularity": 20,
                    }],
                },
            },
        )
        client.return_value = stub

        detail = fetch_character_detail("tmdb", entity_id="30")

        # The person is described once; the role in the opened work stays in the work's credits.
        self.assertEqual(detail["name"], "Actor")
        self.assertEqual(detail["ref"]["entity_type"], "person")
        self.assertEqual((detail["description"], detail["gender"], detail["home_town"]), ("Biography", "Female", "Seoul"))
        self.assertIsNone(detail["death_date"])
        # The age depends on the day it is read, so the screen works it out from the birthday.
        self.assertEqual(detail["birth_date"], {"value": "1990-01-02", "precision": "day", "basis": "reported"})
        self.assertFalse({"age", "provider_key"} & detail.keys())
        for field in ("performer", "episode_count", "role", "height", "alternative_names"):
            self.assertNotIn(field, detail)
        self.assertEqual(detail["appearances"][0]["title"], "Another Show")
        self.assertEqual(fetch_character_detail("tmdb", entity_id="30"), detail)
        self.assertEqual(len(stub.calls), 1)
        self.assertTrue(stub.calls[0][1].endswith("/person/30"))

    @patch("apps.providers.http_client.client")
    def test_tmdb_popular_retries_a_transient_timeout(self, client):
        provider = self.provider("tmdb", ["movie"], {"api_key": "key"})
        http = StubClient(
            httpx.ReadTimeout("timed out"),
            {"results": [{"id": 2, "title": "Movie", "poster_path": "/movie.jpg"}]},
        )
        client.return_value = http

        results = popular_tmdb(provider, ["movie"], limit=1)

        self.assertEqual(results[0].title, "Movie")
        self.assertEqual(len(http.calls), 2)

    @patch("apps.providers.http_client.client")
    def test_anilist_prefers_english_translated_title(self, client):
        provider = self.provider("anilist", ["anime"])
        client.return_value = StubClient(
            {
                "data": {
                    "Page": {
                        "media": [
                            {
                                "id": 1,
                                "type": "ANIME",
                                "title": {
                                    "english": "English Title",
                                    "userPreferred": "Romaji Title",
                                    "romaji": "Romaji Title",
                                    "native": "Native Title",
                                },
                                "startDate": {"year": 2024},
                                "coverImage": {"large": "https://example.com/poster.jpg"},
                            }
                        ]
                    }
                }
            }
        )
        result = search_anilist(provider, "title", ["anime"]).results[0]
        self.assertEqual(result.title, "English Title")
        self.assertEqual(result.original_title, "Native Title")

    @patch("apps.providers.http_client.client")
    def test_anilist_reports_upstream_outage_message(self, client):
        provider = self.provider("anilist", ["anime"])
        response = httpx.Response(
            403,
            request=httpx.Request("POST", "https://graphql.anilist.co"),
            json={
                "errors": [{
                    "message": "The AniList API has been temporarily disabled due to severe stability issues.",
                    "status": 403,
                }],
                "data": None,
            },
        )
        stub = StubClient()
        stub.responses.append(response)
        client.return_value = stub

        with self.assertRaisesRegex(ProviderSearchError, "서비스 안정성 문제로 API가 일시 중단"):
            search_anilist(provider, "title", ["anime"])

    @patch("apps.providers.http_client.client")
    def test_national_library_search_maps_official_response(self, client):
        provider = self.provider("national-library-korea", ["book"], {"cert_key": "key"})
        client.return_value = StubClient(
            {
                "docs": [
                    {
                        "TITLE": "Book",
                        "AUTHOR": "Writer",
                        "PUBLISHER": "Press",
                        "EA_ISBN": "9788936434595",
                        "PUBLISH_PREDATE": "2024-02-03",
                        "PAGE": "312",
                        "TITLE_URL": "https://example.com/cover.jpg",
                    }
                ]
            }
        )
        result = search_national_library_korea(provider, "Book").results[0]
        self.assertEqual(result.title, "Book")
        self.assertEqual(result.total, 312)
        self.assertEqual(result.year, 2024)
        self.assertEqual(client.return_value.calls[0][2]["params"]["cert_key"], "key")

    @patch("apps.providers.http_client.client")
    def test_national_library_search_cleans_authors_and_keeps_original_credits(self, client):
        provider = self.provider("national-library-korea", ["book"], {"cert_key": "key"})
        raw = {"TITLE": "체인소 맨", "AUTHOR": "저자: Tatsuki Fujimoto ;역자: 김시내"}
        client.return_value = StubClient({"docs": [raw]})
        result = search_national_library_korea(provider, "체인소맨").results[0]
        self.assertEqual(result.raw, raw)
        people = response_contributors("national-library-korea", "book", result.raw)["people"]["items"]
        self.assertEqual([(item["person"]["name"], item["roles"]) for item in people], [("Tatsuki Fujimoto", ["author"]), ("김시내", ["translator"])])

    @patch("apps.providers.http_client.client")
    def test_yes24_search_requests_and_maps_extended_book_data(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        client.return_value = StubClient(
            {
                "success": True,
                "data": {
                    "items": [
                        {
                            "itemId": 12345678,
                            "title": "Book",
                            "author": "Writer",
                            "publisher": "Press",
                            "publishDate": "2024-02-03",
                            "pages": 584,
                            "cover": "https://image.yes24.com/goods/12345678/L",
                            "link": "https://www.yes24.com/product/goods/12345678",
                            "contentDetail": {"bookSummary": "Synopsis"},
                        }
                    ]
                },
            }
        )

        result = search_yes24_books(provider, "Book").results[0]

        self.assertEqual(result.provider_id, "12345678")
        self.assertEqual(result.year, 2024)
        self.assertEqual(result.total, 584)
        self.assertEqual(result.raw["contentDetail"]["bookSummary"], "Synopsis")
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/goods/itemList"))
        self.assertEqual(
            call[2]["params"],
            {"query": "Book", "category": "BOOK", "page": 1, "pageSize": 20, "detail": "Y"},
        )
        self.assertEqual(call[2]["headers"], {"X-Api-Key": "key"})

    @patch("apps.providers.http_client.client")
    def test_yes24_search_returns_empty_for_no_results(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        stub = StubClient()
        stub.responses.append(httpx.Response(
            404,
            request=httpx.Request("GET", "https://apis.yes24.com/v1/goods/itemList"),
            json={"success": False, "errorCode": "SEARCH_001", "message": "검색 결과가 없습니다."},
        ))
        client.return_value = stub

        self.assertEqual(search_yes24_books(provider, "Unknown book").results, [])

    @patch("apps.providers.http_client.client")
    def test_yes24_search_preserves_other_http_errors(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        for status, content in [
            (401, b'{"errorCode": "AUTH_002"}'),
            (429, b'{"errorCode": "RATE_LIMIT"}'),
            (500, b'{"errorCode": "SEARCH_001"}'),
            (404, b'{"errorCode": "UNKNOWN"}'),
            (404, b'<html>Not found</html>'),
        ]:
            with self.subTest(status=status, content=content):
                stub = StubClient()
                stub.responses.append(httpx.Response(
                    status,
                    request=httpx.Request("GET", "https://apis.yes24.com/v1/goods/itemList"),
                    content=content,
                ))
                client.return_value = stub

                with self.assertRaises(httpx.HTTPStatusError):
                    search_yes24_books(provider, "Book")

    @patch("apps.providers.http_client.client")
    def test_yes24_detail_uses_item_id_and_requests_extended_data(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        client.return_value = StubClient(
            {
                "success": True,
                "data": {"items": [{"itemId": 12345678, "title": "Book", "pages": 584}]},
            }
        )

        detail = fetch_yes24_detail(provider, "12345678")

        self.assertEqual(detail["pages"], 584)
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/goods/itemDetail"))
        self.assertEqual(
            call[2]["params"],
            {"searchType": "ItemId", "query": "12345678", "detail": "Y"},
        )

    def test_keyless_and_certification_key_provider_requirements(self):
        self.assertEqual(missing_required_credentials(self.provider("anilist", ["anime"])), "")
        self.assertEqual(missing_required_credentials(self.provider("open-library", ["book"])), "")
        self.assertIn("certification key", missing_required_credentials(self.provider("national-library-korea", ["book"])))
        self.assertIn("API key", missing_required_credentials(self.provider("yes24", ["book"])))

    @patch("apps.providers.http_client.client")
    def test_tmdb_detail_uses_series_details_and_aggregate_credits(self, client):
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        stub = StubClient({"id": 7, "overview": "Overview", "number_of_episodes": 12})
        client.return_value = stub
        detail = fetch_tmdb_detail(provider, "7", "tv")
        self.assertEqual(detail["number_of_episodes"], 12)
        self.assertTrue(stub.calls[0][1].endswith("/tv/7"))
        self.assertEqual(stub.calls[0][2]["params"]["append_to_response"], "aggregate_credits")

    @patch("apps.providers.http_client.client")
    def test_open_library_detail_selects_page_count_edition(self, client):
        provider = self.provider("open-library", ["book"])
        stub = StubClient(
            {"title": "Work"},
            {"docs": []},
            {
                "entries": [
                    {"title": "No pages", "languages": [{"key": "/languages/eng"}]},
                    {"title": "Edition", "number_of_pages": 240, "languages": [{"key": "/languages/eng"}]},
                ]
            },
        )
        client.return_value = stub
        detail = fetch_open_library_detail(provider, "/works/OL1W")
        self.assertEqual(detail["_edition"]["number_of_pages"], 240)
        self.assertTrue(stub.calls[2][1].endswith("/works/OL1W/editions.json"))

    @patch("apps.providers.http_client.client")
    def test_open_library_detail_reads_author_names_from_the_search_index(self, client):
        provider = self.provider("open-library", ["book"])
        work = {"title": "Work", "authors": [{"author": {"key": "/authors/OL1A"}}]}
        found = {"docs": [{"key": "/works/OL1W", "author_name": ["First Author", "Second Author"]}]}
        stub = StubClient(work, found, {"entries": []})
        client.return_value = stub
        detail = fetch_open_library_detail(provider, "/works/OL1W")
        self.assertEqual(detail["author_name"], ["First Author", "Second Author"])
        self.assertEqual(stub.calls[1][2]["params"]["q"], "key:/works/OL1W")
        self.assertEqual(len(stub.calls), 3)  # one lookup, however many authors
        self.assertEqual(creator_names(normalize_metadata("open-library", "book", detail)), ["First Author", "Second Author"])
        # A failed or ambiguous lookup keeps the stored names instead of clearing them.
        for result in (httpx.ConnectError("down"), {"docs": []}, {"docs": [{"key": "/works/OL2W", "author_name": ["Other"]}]}):
            with self.subTest(result=result):
                client.return_value = StubClient(work, result, {"entries": []})
                self.assertNotIn("author_name", fetch_open_library_detail(provider, "/works/OL1W"))
        stub = StubClient({"title": "Edition"}, {"docs": [{"key": "/works/OL1W", "author_name": ["Edition Author"]}]})
        client.return_value = stub
        self.assertEqual(fetch_open_library_detail(provider, "/books/OL1M")["author_name"], ["Edition Author"])
        self.assertEqual(stub.calls[1][2]["params"]["q"], "edition_key:OL1M")
        # A work the index lists without authors has confirmed none.
        client.return_value = StubClient(work, {"docs": [{"key": "/works/OL1W"}]}, {"entries": []})
        self.assertEqual(fetch_open_library_detail(provider, "/works/OL1W")["author_name"], [])

    @patch("apps.providers.http_client.client")
    def test_igdb_detail_requests_nested_metadata(self, client):
        provider = self.provider("igdb", ["game"], {"client_id": "client", "access_token": "token"})
        stub = StubClient(
            [{"id": 9, "name": "Game", "first_release_date": 1_700_000_000}],
            [{"game_id": 9, "hastily": 36_000, "normally": 54_000, "completely": 72_000, "count": 120}],
        )
        client.return_value = stub
        detail = fetch_igdb_detail(provider, "9")
        self.assertEqual(detail["name"], "Game")
        # IGDB leaves out empty lists, so a game without companies has confirmed none.
        self.assertEqual(detail["involved_companies"], [])
        self.assertEqual(detail["_time_to_beat"]["normally"], 54_000)
        body = stub.calls[0][2]["content"]
        self.assertIn("genres.name", body)
        self.assertIn("involved_companies.company.name", body)
        self.assertIn("where id = 9", body)
        self.assertEqual(stub.calls[1][1], "https://api.igdb.com/v4/game_time_to_beats")
        self.assertIn("where game_id = 9", stub.calls[1][2]["content"])

    @patch("apps.providers.http_client.client")
    def test_kakao_keeps_official_book_metadata(self, client):
        kakao = self.provider("kakao-books", ["book"], {"api_key": "key"})
        kakao_stub = StubClient(
            {
                "documents": [
                    {
                        "title": "Book",
                        "authors": ["Author"],
                        "publisher": "Press",
                        "contents": "Intro",
                        "isbn": "123",
                    }
                ]
            }
        )
        client.return_value = kakao_stub
        kakao_result = search_kakao_books(kakao, "Book").results[0]
        self.assertEqual(kakao_result.raw["publisher"], "Press")

    def test_a_season_has_a_runtime_only_when_its_episodes_agree(self):
        from apps.providers.structure import season_runtime
        episode = lambda minutes: {"duration_minutes": minutes}
        self.assertEqual(season_runtime([episode(24), episode(24), episode(None)]), {"minutes": 24, "scope": "episode", "basis": "reported"})
        self.assertIsNone(season_runtime([episode(48), episode(59)]))
        self.assertIsNone(season_runtime([episode(None), episode(0)]))

    @patch("apps.providers.structure.fetch_provider_detail")
    @patch("apps.providers.structure.client")
    def test_tmdb_structure_returns_seasons_and_real_episodes(self, client, fetch_detail):
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        fetch_detail.return_value = {
            "overview": "한국어 시리즈 줄거리",
            "seasons": [
                {"season_number": 0, "name": "Specials", "episode_count": 1},
                {"season_number": 1, "name": "Season 1", "episode_count": 2},
            ]
        }
        client.return_value = StubClient(
            {
                "name": "두 번째 시즌",
                "overview": "",
                "air_date": "2024-01-01",
                "episode_count": 2,
                "poster_path": "/season.jpg",
                "vote_average": 8.4,
                "episodes": [
                    {
                        "id": 101,
                        "episode_number": 1,
                        "season_number": 1,
                        "name": "Pilot",
                        "overview": "First episode",
                        "air_date": "2024-01-01",
                        "runtime": 52,
                        "still_path": "/still.jpg",
                    }
                ]
            },
            {"results": []},
        )
        structure = fetch_tmdb_structure(provider, "7", "tv")
        self.assertEqual(structure["selected_group"], "1")
        self.assertEqual(structure["items"][0]["title"], "Pilot")
        self.assertEqual((structure["items"][0]["season_number"], structure["items"][0]["number"]), (1, 1))
        selected = next(group for group in structure["groups"] if group["id"] == "1")
        self.assertEqual(selected["title"], "두 번째 시즌")
        self.assertEqual(selected["description"], "한국어 시리즈 줄거리")
        self.assertEqual(selected["rating"], {"value": 8.4, "scale": 10})
        self.assertEqual(selected["runtime"], {"minutes": 52, "scope": "episode", "basis": "reported"})
        # One of two episodes has aired.
        self.assertEqual((selected["status"], selected["ended_at"]), ("ongoing", None))
        self.assertEqual(structure["items"][0]["released_at"], {"value": "2024-01-01", "precision": "day", "basis": "reported"})

    @patch("apps.providers.structure.client")
    def test_anilist_structure_returns_relations_without_synthetic_episodes(self, client):
        provider = self.provider("anilist", ["anime"])
        client.return_value = StubClient(
            {
                "data": {
                    "Media": {
                        "id": 1,
                        "siteUrl": "https://anilist.co/anime/1",
                        "episodes": 2,
                        "streamingEpisodes": [
                            {
                                "title": "Episode 1 - Start",
                                "thumbnail": "https://example.com/1.jpg",
                                "url": "https://stream.example/1",
                                "site": "Stream",
                            }
                        ],
                        "airingSchedule": {
                            "pageInfo": {"hasNextPage": False},
                            "nodes": [{"id": 11, "episode": 1, "airingAt": 1_700_000_000}],
                        },
                        "relations": {
                            "edges": [
                                {
                                    "relationType": "SEQUEL",
                                    "node": {
                                        "id": 2,
                                    "type": "ANIME",
                                    "title": {"english": "Next in English", "userPreferred": "Next in Romaji"},
                                        "coverImage": {"large": "https://example.com/next.jpg"},
                                        "siteUrl": "https://anilist.co/anime/2",
                                        "startDate": {"year": 2025, "month": 1, "day": 1},
                                    },
                                }
                            ]
                        },
                        "recommendations": {
                            "nodes": [
                                {
                                    "mediaRecommendation": {
                                        "id": 3,
                                        "type": "ANIME",
                                        "title": {"english": "Recommended in English", "userPreferred": "Recommended in Romaji"},
                                        "coverImage": {"large": "https://example.com/recommended.jpg"},
                                        "siteUrl": "https://anilist.co/anime/3",
                                        "startDate": {"year": 2024},
                                    }
                                }
                            ]
                        },
                    }
                }
            }
        )
        structure = fetch_anilist_structure(provider, "1", "anime")
        self.assertEqual(structure["kind"], "series")
        self.assertEqual(structure["items"], [])
        self.assertEqual(structure["related"][0]["relation"], "SEQUEL")
        self.assertEqual(structure["related"][0]["title"], "Next in English")
        self.assertEqual(structure["related"][1]["relation"], "RECOMMENDATION")

    @patch("apps.providers.structure.client")
    def test_open_library_structure_returns_editions(self, client):
        provider = self.provider("open-library", ["book"])
        client.return_value = StubClient(
            {
                "entries": [
                    {
                        "key": "/books/OL2M",
                        "title": "Edition",
                        "publishers": ["Press"],
                        "number_of_pages": 240,
                        "publish_date": "2024",
                        "covers": [12],
                    }
                ]
            }
        )
        structure = fetch_open_library_structure(provider, "/works/OL1W")
        self.assertEqual(structure["kind"], "editions")
        self.assertEqual(structure["items"][0]["id"], "/books/OL2M")
        self.assertEqual((structure["items"][0]["publishers"], structure["items"][0]["pages"]), (["Press"], 240))

    @patch("apps.providers.structure.fetch_provider_detail")
    @patch("apps.providers.structure.client")
    def test_igdb_structure_returns_collections_and_editions(self, client, fetch_detail):
        provider = self.provider("igdb", ["game"], {"client_id": "client", "access_token": "token"})
        fetch_detail.return_value = {"id": 9, "collections": [{"id": 3}]}
        client.return_value = StubClient(
            [{"name": "collections", "result": [{"games": [9, 10]}]}],
            [{"game": 9, "games": [11]}],
            [
                {"id": 10, "name": "Sequel", "url": "https://igdb.com/games/sequel"},
                {"id": 11, "name": "Gold Edition", "version_title": "Gold"},
            ],
        )
        structure = fetch_igdb_structure(provider, "9")
        relations = {item["source"]["id"]: item["relation"] for item in structure["related"]}
        self.assertEqual(relations, {"10": "SERIES", "11": "VERSION"})


class ProviderApiSecurityTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="provider-user", password="Strong-pass-123")
        self.staff = get_user_model().objects.create_user(
            username="provider-staff",
            password="Strong-pass-123",
            is_staff=True,
        )
        self.provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
            },
        )

    def test_provider_configuration_is_staff_only(self):
        client = Client()
        client.force_login(self.user)
        self.assertEqual(client.get("/api/providers").status_code, 403)

        client.force_login(self.staff)
        self.assertEqual(client.get("/api/providers").status_code, 200)

    def test_provider_updates_require_csrf_and_limit_config_size(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.staff)
        no_csrf = client.patch(
            "/api/providers/open-library",
            data=json.dumps({"settings": {"locale": "en"}}),
            content_type="application/json",
        )
        self.assertEqual(no_csrf.status_code, 403)

        client.get("/api/auth/csrf")
        csrf = client.cookies["csrftoken"].value
        too_large = client.patch(
            "/api/providers/open-library",
            data=json.dumps({"settings": {"value": "x" * 33_000}}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(too_large.status_code, 400)

    def test_credentials_are_merged_without_being_returned_and_can_be_cleared(self):
        self.provider.set_credentials({"api_key": "old", "access_token": "keep"})
        self.provider.save()
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.staff)
        client.get("/api/auth/csrf")
        csrf = client.cookies["csrftoken"].value

        updated = client.patch(
            "/api/providers/open-library",
            data=json.dumps({"credentials": {"api_key": "new"}}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(updated.status_code, 200)
        self.assertNotIn("credentials", updated.json())
        self.provider.refresh_from_db()
        self.assertEqual(self.provider.get_credentials(), {"api_key": "new", "access_token": "keep"})

        cleared = client.patch(
            "/api/providers/open-library",
            data=json.dumps({"clear_credentials": True}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(cleared.status_code, 200)
        self.provider.refresh_from_db()
        self.assertEqual(self.provider.get_credentials(), {})
