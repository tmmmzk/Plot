import json
from datetime import datetime, timezone as dt_timezone
from threading import Barrier
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, SimpleTestCase, TestCase, override_settings
from plot.test_client import CatalogClient as Client

from apps.providers.adapters.anilist import search_anilist
from apps.providers.adapters.igdb import fetch_igdb_detail, fetch_igdb_token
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
    SearchCacheError,
    SearchCacheRateLimitError,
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
    discover_media_type,
    discover_section_cached,
)
from .models import CatalogSettings, MetadataLanguage, ProviderConfig
from .normalization import (
    canonical_total,
    clean_localized_title,
    normalize_metadata,
)
from .structure import (
    fetch_anilist_structure,
    fetch_igdb_structure,
    fetch_open_library_structure,
    fetch_tmdb_season_credits,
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
        response = self.responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response


class TmdbNormalizationTests(SimpleTestCase):
    def test_localized_title_drops_a_repeated_original_title(self):
        self.assertEqual(clean_localized_title("'조용한 층: 단절' - Quiet Floor", "Quiet Floor"), "조용한 층: 단절")
        self.assertEqual(clean_localized_title("Spider-Man: Homecoming", "Spider-Man: Homecoming"), "Spider-Man: Homecoming")

    def test_tv_response_maps_episodes_runtime_creators_and_cast(self):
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


class AniListNormalizationTests(SimpleTestCase):
    def test_anime_response_maps_episodes_dates_and_studio(self):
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

    def test_character_with_two_voice_actors_keeps_both(self):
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

    def test_known_genres_are_localized_and_unknown_ones_kept(self):
        normalized = normalize_metadata("anilist", "anime", {"genres": ["Action", "Mahou Shoujo", "Sci-Fi", "New Genre"]})
        self.assertEqual(normalized["genres"], ["액션", "마법소녀", "SF", "New Genre"])

    def test_saved_genres_are_localized_too(self):
        saved = normalize_metadata("anilist", "anime", {}, {"genres": ["Drama", "Custom"]})
        self.assertEqual(saved["genres"], ["드라마", "Custom"])


class IgdbNormalizationTests(SimpleTestCase):
    def test_game_response_maps_platforms_companies_playtime_and_artwork(self):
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


class LanguageCodeTests(SimpleTestCase):
    @staticmethod
    def tmdb(code):
        return normalize_metadata("tmdb", "movie", {"original_language": code})["catalog"]["screen"]["original_language"] or ""

    @staticmethod
    def open_library(code):
        return normalize_metadata("open-library", "book", {"_edition": {"languages": [{"key": f"/languages/{code}"}]}})["language"]

    def test_tmdb_codes_are_lowercased_and_unknown_dropped(self):
        self.assertEqual([self.tmdb("ja"), self.tmdb("KO"), self.tmdb("cn"), self.tmdb("xx")], ["ja", "ko", "yue", ""])

    def test_open_library_marc_codes_become_two_letter_codes(self):
        self.assertEqual([self.open_library("eng"), self.open_library("kor"), self.open_library("fre"), self.open_library("haw")], ["en", "ko", "fr", "haw"])

    def test_tmdb_and_open_library_meet_on_one_code(self):
        # Every language that has a two-letter code is read the same from both.
        for tmdb_code, marc_code in [("ta", "tam"), ("bn", "ben"), ("te", "tel"), ("hy", "arm"), ("mi", "mao"), ("sr", "scc")]:
            with self.subTest(language=tmdb_code):
                self.assertEqual(self.open_library(marc_code), self.tmdb(tmdb_code))

    def test_open_library_codes_without_one_language_are_empty_except_multiple(self):
        self.assertEqual([self.open_library("und"), self.open_library("zxx"), self.open_library("mis"), self.open_library("mul")], ["", "", "", "mul"])

    def test_retired_marc_codes_are_read_only_from_open_library(self):
        # Open Library still uses them; elsewhere they mean other languages.
        self.assertEqual([self.open_library("tar"), self.open_library("mol"), self.open_library("tag"), self.open_library("lap")], ["tt", "ro", "tl", "smi"])
        self.assertEqual(self.tmdb("tag"), "tag")

    def test_bihari_keeps_its_group_code(self):
        # The withdrawn "bh" would read as Bhojpuri.
        self.assertEqual(self.open_library("bih"), "bih")

    def test_saved_language_codes_are_not_converted_on_read(self):
        # Old publication fields are converted by migration, not on normal reads.
        self.assertEqual(normalize_metadata("open-library", "book", {}, {"language": "tar"})["language"], "")
        self.assertEqual(normalize_metadata("open-library", "book", {}, {"language": "jpn"})["language"], "")
        self.assertIsNone(normalize_metadata("tmdb", "movie", {}, {"language": "xx"})["catalog"]["screen"]["original_language"])


class OpenLibraryNormalizationTests(SimpleTestCase):
    def test_publishers_come_only_from_the_chosen_edition(self):
        search_result = {"author_name": ["Author"], "publisher": ["Penguin", "Gallimard", "Mondadori"]}
        self.assertEqual(normalize_metadata("open-library", "book", search_result)["publishers"], [])
        saved_earlier = normalize_metadata("open-library", "book", search_result, {"publishers": ["Penguin", "Gallimard"]})
        self.assertEqual(saved_earlier["publishers"], [])
        with_edition = {**search_result, "_edition": {"publishers": ["Penguin"]}}
        self.assertEqual(normalize_metadata("open-library", "book", with_edition)["publishers"], ["Penguin"])

    def test_edition_pages_win_over_the_work_median(self):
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
                    "isbn_13": ["9788900000016"],
                    "languages": [{"key": "/languages/eng"}],
                },
            },
        )
        self.assertEqual(normalized["page_count"], 321)
        self.assertEqual(normalized["progress_unit"], "page")
        self.assertEqual(normalized["publishers"], ["Publisher"])
        self.assertEqual(normalized["isbn"], "9788900000016")
        self.assertEqual(canonical_total("book", normalized), 321)


class KoreanBookNormalizationTests(SimpleTestCase):
    kakao = {"contents": "Intro", "authors": ["Writer"], "publisher": "Press", "isbn": "123 456", "datetime": "2024-01-02T00:00:00.000+09:00"}
    naver = {"description": "Intro", "author": "Writer^Editor", "publisher": "Press", "isbn": "456", "pubdate": "20240103"}

    def test_kakao_and_legacy_naver_without_pages_have_no_page_count(self):
        self.assertIsNone(normalize_metadata("kakao-books", "book", self.kakao)["page_count"])
        self.assertIsNone(normalize_metadata("naver-books", "book", self.naver)["page_count"])

    def test_kakao_and_legacy_naver_dates_become_iso_dates(self):
        self.assertEqual(normalize_metadata("kakao-books", "book", self.kakao)["release_date"], "2024-01-02")
        self.assertEqual(normalize_metadata("naver-books", "book", self.naver)["release_date"], "2024-01-03")

    def test_kakao_authors_become_creators(self):
        self.assertEqual(creator_names(normalize_metadata("kakao-books", "book", self.kakao)), ["Writer"])

    def test_legacy_naver_author_line_is_split_and_unescaped(self):
        self.assertEqual(creator_names(normalize_metadata("naver-books", "book", self.naver)), ["Writer", "Editor"])
        marked = normalize_metadata("naver-books", "book", {"author": "<b>Writer</b>^Editor &amp; Co"})
        self.assertEqual(creator_names(marked), ["Writer", "Editor & Co"])

    def test_national_library_response_maps_official_fields(self):
        normalized = normalize_metadata(
            "national-library-korea",
            "book",
            {
                "AUTHOR": "Writer",
                "PUBLISHER": "Press",
                "EA_ISBN": "9788900000016",
                "PUBLISH_PREDATE": "2024-02-03",
                "PAGE": "312",
            },
        )
        self.assertEqual(creator_names(normalized), ["Writer"])
        self.assertEqual(normalized["publishers"], ["Press"])
        self.assertEqual(normalized["isbn"], "9788900000016")
        self.assertEqual(normalized["release_date"], "2024-02-03")
        self.assertEqual(normalized["page_count"], 312)

    def test_national_library_statement_keeps_only_creators(self):
        cases = [
            ("저자 : FUJIMOTO Tatsuki", ["FUJIMOTO Tatsuki"]),
            ("저자: Mizuki Haruno ;역자: 윤바다", ["Mizuki Haruno"]),
            ("저자: [하루노 미즈키] ;역자: 윤바다", ["하루노 미즈키"]),
            ("지은이: A.B. 로웰 ;그린이: 루미나 ;옮긴이: 정해솔", ["A.B. 로웰", "루미나"]),
            ("A.B. 로웰 지음 ;정해솔 옮김", ["A.B. 로웰"]),
            ("저자 : 투어라이브;저자 : 심연지;", ["투어라이브", "심연지"]),
            ("지은이：양관수；감수：김철수", ["양관수"]),
            ("저자: 김하나|이둘^김하나\n역자: 김셋;한가람", ["김하나", "이둘"]),
            ("옮긴이: 정해솔;지은이: A.B. 로웰", ["A.B. 로웰"]),
            ("저자: Haruno, Mizuki", ["Haruno, Mizuki"]),
            ("<b>저자:</b> 윤선경<br>역자: 김철수", ["윤선경"]),
            ("류도윤", ["류도윤"]),
            ("역자: 윤바다", []),
            ("윤바다 옮김", []),
            ("저자: ;역자: 윤바다", []),
            ("", []), (None, []), (123, []),
        ]
        for raw, expected in cases:
            with self.subTest(author=raw):
                metadata = normalize_metadata("national-library-korea", "book", {"AUTHOR": raw})
                self.assertEqual(creator_names(metadata), expected)

    def test_national_library_fresh_statement_wins_over_saved_names(self):
        saved = {"creators": ["저자: Mizuki Haruno ;역자: 윤바다"]}
        self.assertEqual(creator_names(normalize_metadata("national-library-korea", "book", {"AUTHOR": "역자: 윤바다"}, saved)), [])

    def test_national_library_statement_rules_leave_other_providers_alone(self):
        raw = {"authors": ["저자: Pen Name", "Haruno, Mizuki"]}
        self.assertEqual(creator_names(normalize_metadata("kakao-books", "book", raw)), raw["authors"])

    def test_yes24_response_maps_extended_book_fields(self):
        normalized = normalize_metadata(
            "yes24",
            "book",
            {
                "author": "Writer, Translator",
                "publisher": "Press",
                "isbn13": "9788900000016",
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
        self.assertEqual(normalized["isbn"], "9788900000016")
        self.assertEqual(normalized["release_date"], "2024-02-03")
        self.assertEqual(normalized["page_count"], 584)
        self.assertEqual(normalized["average_score"], 9.4)
        self.assertEqual(canonical_total("book", normalized), 584)

    def test_yes24_author_line_keeps_only_creators(self):
        # Author lines collected from the YES24 search API.
        cases = [
            ("하루노 미즈키 글,그림", ["하루노 미즈키"]),
            ("고토게 코요하루 글그림 ", ["고토게 코요하루"]),
            ("오토 베른 저/문서연 역", ["오토 베른"]),
            ("A.B. 로웰 저/톰 레인,벤 하버 그림/정해솔 역", ["A.B. 로웰", "톰 레인", "벤 하버"]),
            ("J.D. 샐린저 저/김욱동,염경숙 공역", ["J.D. 샐린저"]),
            ("이도현(STUDIO NOVA) 글그림/여름비 원저/남궁별 글", ["이도현", "여름비", "남궁별"]),
            ("슬리피-C 글그림/UMI 각색/싱숑 원저", ["슬리피-C", "UMI", "싱숑"]),
            ("다나카 요시키 원작,미츠하라 카츠미 글,그림", ["다나카 요시키", "미츠하라 카츠미"]),
            ("스티븐 기즈 저/구세희 역, 제임스 클리어 저/이한이 역", ["스티븐 기즈", "제임스 클리어"]),
            ("김난도,전미영 등저", ["김난도", "전미영"]),
            ("김민희 글/최우빈 그림/강대진 감수", ["김민희", "최우빈"]),
            ("전지은 글/유영근 그림/노규식 감수 외", ["전지은", "유영근"]),
            ("이광웅 외 글/그림수레 외 그림/조경철 외 감수", ["이광웅", "그림수레"]),
            ("새벽사상연구회 기획/박지후 글", ["박지후"]),
            ("세이노,데이비드 브룩스저", ["세이노", "데이비드 브룩스"]),
            ("조태정편저", ["조태정"]),
            ("제롬 데이비드 샐린저 저", ["제롬 데이비드 샐린저"]),
            ("칼 세이건", ["칼 세이건"]),
            ("Writer, Translator", ["Writer", "Translator"]),
            ("글 김민성 / 그림 김현정", ["김민성", "김현정"]),
            ("글 만화 김태원 / 컬러 이찬원", ["김태원"]),
            ("전재운  지음 | 이두원 그림 | 조욱 감수", ["전재운", "이두원"]),
            ("Gege Akutami 원저/Ballad Kitaguni 글/Hiroshi Seko 각본/유유리 역", ["Gege Akutami", "Ballad Kitaguni", "Hiroshi Seko"]),
            ("오세준,임태호 글/콩선생 그림/권도담 캐릭터", ["오세준", "임태호", "콩선생", "권도담"]),
            ("신카이 마코토 저/민경욱 등역", ["신카이 마코토"]),
            ("최은결 원저/강다인,하윤 공편", ["최은결", "강다인", "하윤"]),
            ("홍길동 글,그림,채색", ["홍길동"]),
            ("스토리 a. 글/홍종현 그림", ["스토리 a.", "홍종현"]),
            ("박태준 역", []),
            ("", []), (None, []), (123, []),
        ]
        for raw, expected in cases:
            with self.subTest(author=raw):
                self.assertEqual(creator_names(normalize_metadata("yes24", "book", {"author": raw})), expected)

    def test_yes24_zero_score_is_missing(self):
        normalized = normalize_metadata("yes24", "book", {"starScore": 0})
        self.assertIsNone(normalized["average_score"])


class MediaStateTests(SimpleTestCase):
    def test_release_status_sets_the_media_state(self):
        for provider, media_type, metadata, state in [
            ("tmdb", "tv", {"status": "Returning Series"}, "active"),
            ("tmdb", "tv", {"status": "Ended"}, "stable"),
            ("anilist", "anime", {"status": "NOT_YET_RELEASED"}, "upcoming"),
            ("open-library", "book", {}, "static"),
        ]:
            with self.subTest(provider=provider, metadata=metadata):
                self.assertEqual(classify_media_state(provider, media_type, metadata), state)

    def test_recently_finished_or_released_work_stays_active(self):
        from datetime import date, timedelta

        def finished(days_ago):
            ended = (date.today() - timedelta(days=days_ago)).isoformat()
            return classify_media_state("anilist", "anime", {"status": "FINISHED", "end_date": ended})

        self.assertEqual(finished(10), "active")
        self.assertEqual(finished(60), "stable")
        self.assertEqual(classify_media_state("tmdb", "movie", {"status": "Released", "release_date": date.today().isoformat()}), "active")
        self.assertEqual(classify_media_state("tmdb", "movie", {"status": "Released"}), "stable")


class ProviderCachePolicyTests(SimpleTestCase):
    @override_settings(PLOT_CACHE_ACTIVE_SECONDS=21_600, PLOT_DETAIL_STABLE_CACHE_SECONDS=15_552_000)
    def test_detail_cache_lasts_by_media_state(self):
        self.assertEqual(detail_cache_ttl("tmdb", "tv", {"status": "Returning Series"}), 21_600)
        self.assertEqual(detail_cache_ttl("tmdb", "tv", {"status": "Ended"}), 15_552_000)

    @override_settings(PLOT_CACHE_ACTIVE_SECONDS=21_600, TIME_ZONE="Asia/Seoul")
    def test_detail_cache_ends_when_its_next_episode_is_out(self):
        now = datetime(2027, 1, 3, 13, 0, tzinfo=dt_timezone.utc)
        airing = {"status": "RELEASING", "nextAiringEpisode": {"airingAt": int(now.timestamp()) + 3_600}}
        # 22:00 in Seoul, so the dated episode is out when the day ends two hours later.
        dated = {"status": "Returning Series", "next_episode_to_air": {"air_date": "2027-01-03"}}
        aired = {"status": "RELEASING", "nextAiringEpisode": {"airingAt": int(now.timestamp()) - 60}}
        with patch("apps.providers.cache_policy.django_timezone.now", return_value=now):
            self.assertEqual(detail_cache_ttl("anilist", "anime", airing), 3_600)
            self.assertEqual(detail_cache_ttl("tmdb", "tv", dated), 7_200)
            self.assertEqual(detail_cache_ttl("anilist", "anime", aired), 300)
            self.assertEqual(detail_cache_ttl("anilist", "anime", {"status": "RELEASING"}), 21_600)

    @override_settings(PLOT_METADATA_STABLE_REFRESH_SECONDS=15_552_000)
    def test_stable_work_refreshes_on_the_stable_interval(self):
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


LOCAL_CACHE = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}


def found(title, *, provider_key="cache-test", media_type="book"):
    return ProviderSearchResult(provider_key=provider_key, provider_name="Cache test", provider_id="1", media_type=media_type, title=title)


def status_error(status):
    request = httpx.Request("GET", "https://example.com")
    return httpx.HTTPStatusError("upstream error", request=request, response=httpx.Response(status, request=request))


class CacheTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.provider = ProviderConfig.objects.create(
            provider_key="cache-test",
            display_name="Cache test",
            media_types=["book"],
            capabilities=["search"],
        )


class SearchQueryTests(SimpleTestCase):
    def test_full_width_letters_and_extra_spaces_are_normalized(self):
        self.assertEqual(normalize_search_query("  Ｔｅｓｔ　 query\n"), "Test query")


@override_settings(CACHES=LOCAL_CACHE)
class SearchCacheTests(CacheTestCase):
    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_same_query_after_normalizing_is_asked_once(self, search_provider):
        first = search_provider_cached(self.provider, "  FOO　bar  ", ["book"])
        second = search_provider_cached(self.provider, "foo bar", ["book"])
        self.assertEqual([first.results[0].title, second.results[0].title], ["Cached", "Cached"])
        search_provider.assert_called_once_with(self.provider, "FOO bar", ["book"], page=1)

    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_other_media_types_are_asked_again(self, search_provider):
        search_provider_cached(self.provider, "foo bar", ["book"])
        search_provider_cached(self.provider, "foo bar", ["movie"])
        self.assertEqual(search_provider.call_count, 2)

    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_another_metadata_language_asks_only_providers_that_use_it(self, search_provider):
        open_library = ProviderConfig.objects.get(provider_key="open-library")
        for provider in (self.provider, open_library):
            search_provider_cached(provider, "foo bar", ["book"])
        CatalogSettings.objects.update_or_create(pk=1, defaults={"metadata_language": MetadataLanguage.JAPANESE})
        for provider in (self.provider, open_library):
            search_provider_cached(provider, "foo bar", ["book"])
        self.assertEqual([call.args[0] for call in search_provider.call_args_list], [self.provider, open_library, open_library])

    def test_users_who_never_refreshed_share_one_namespace(self):
        self.assertEqual(search_cache_namespace(101), search_cache_namespace(202))

    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_refreshing_moves_only_that_user_to_a_fresh_namespace(self, search_provider):
        cache.set("unrelated-cache-key", "keep", timeout=None)
        shared = search_cache_namespace(202)
        search_provider_cached(self.provider, "query", ["book"], cache_namespace=search_cache_namespace(101))

        invalidate_search_cache(101)
        search_provider_cached(self.provider, "query", ["book"], cache_namespace=search_cache_namespace(101))
        search_provider_cached(self.provider, "query", ["book"], cache_namespace=search_cache_namespace(202))

        self.assertEqual(search_provider.call_count, 2)
        self.assertEqual(search_cache_namespace(202), shared)
        self.assertEqual(cache.get("unrelated-cache-key"), "keep")

    def test_refreshing_again_within_the_cooldown_is_refused(self):
        invalidate_search_cache(101)
        with self.assertRaises(SearchCacheRateLimitError):
            invalidate_search_cache(101)
        # Another user's refresh is not held back.
        invalidate_search_cache(202)

    def test_cache_failure_while_refreshing_releases_the_cooldown(self):
        with patch.object(cache, "incr", side_effect=ConnectionError("cache down")):
            with self.assertRaises(SearchCacheError):
                invalidate_search_cache(101)
        invalidate_search_cache(101)


@override_settings(CACHES=LOCAL_CACHE)
class DiscoverCacheTests(CacheTestCase):
    def discover(self):
        return discover_section_cached(self.provider, "book", "popular", limit=10)

    @patch("apps.providers.discover._fetch_discover_section", return_value=[found("Discovered")])
    def test_section_is_fetched_once_while_cached(self, fetch_section):
        self.assertEqual([self.discover()[0].title, self.discover()[0].title], ["Discovered", "Discovered"])
        fetch_section.assert_called_once_with(self.provider, "book", "popular", limit=10)

    # The fresh copy is never kept, so every call after the first goes upstream.
    @override_settings(PLOT_DISCOVER_CACHE_SECONDS=0)
    @patch("apps.providers.discover._fetch_discover_section")
    def test_temporary_failure_serves_the_last_results(self, fetch_section):
        for error in [httpx.ReadTimeout("timed out"), status_error(503), ProviderUnavailableError("temporarily unavailable")]:
            with self.subTest(error=type(error).__name__):
                cache.clear()
                fetch_section.side_effect = [[found("Last good")], error]
                self.discover()
                self.assertEqual(self.discover()[0].title, "Last good")

    @override_settings(PLOT_DISCOVER_CACHE_SECONDS=0)
    @patch("apps.providers.discover._fetch_discover_section")
    def test_served_last_results_hold_off_the_next_fetch(self, fetch_section):
        fetch_section.side_effect = [[found("Last good")], httpx.ReadTimeout("timed out")]
        self.discover()
        self.discover()
        self.assertEqual(self.discover()[0].title, "Last good")
        self.assertEqual(fetch_section.call_count, 2)

    @override_settings(PLOT_DISCOVER_CACHE_SECONDS=0)
    @patch("apps.providers.discover._fetch_discover_section")
    def test_request_and_provider_errors_are_raised_not_hidden(self, fetch_section):
        for error in [status_error(401), ProviderSearchError("invalid request")]:
            with self.subTest(error=type(error).__name__):
                cache.clear()
                fetch_section.side_effect = [[found("Last good")], error]
                self.discover()
                with self.assertRaises(type(error)):
                    self.discover()


class DiscoverTests(TestCase):
    @patch("apps.providers.discover.discover_section_cached")
    def test_sections_are_fetched_at_once_and_kept_in_display_order(self, fetch_section):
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
    def test_failed_sections_are_reported_once_and_the_rest_kept(self, fetch_section):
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


@override_settings(CACHES=LOCAL_CACHE)
class TmdbPopularCacheTests(CacheTestCase):
    def popular(self):
        return popular_tmdb_cached(self.provider, ["movie"], limit=30)

    @patch("apps.providers.search.popular_tmdb", return_value=[found("Popular", provider_key="tmdb", media_type="movie")])
    def test_popular_is_fetched_once_while_cached(self, popular):
        self.assertEqual([self.popular()[0].title, self.popular()[0].title], ["Popular", "Popular"])
        popular.assert_called_once_with(self.provider, ["movie"], limit=30)

    # The fresh copy is never kept, so every call after the first goes upstream.
    @patch("apps.providers.search.TMDB_POPULAR_CACHE_SECONDS", 0)
    @patch("apps.providers.search.popular_tmdb")
    def test_temporary_failure_serves_the_last_results(self, popular):
        for error in [httpx.ReadTimeout("timed out"), status_error(503)]:
            with self.subTest(error=type(error).__name__):
                cache.clear()
                popular.side_effect = [[found("Last good", provider_key="tmdb", media_type="movie")], error]
                self.popular()
                self.assertEqual(self.popular()[0].title, "Last good")

    @patch("apps.providers.search.TMDB_POPULAR_CACHE_SECONDS", 0)
    @patch("apps.providers.search.popular_tmdb")
    def test_request_errors_are_raised_not_hidden(self, popular):
        popular.side_effect = [[found("Last good", provider_key="tmdb", media_type="movie")], status_error(401)]
        self.popular()
        with self.assertRaises(httpx.HTTPStatusError):
            self.popular()


@override_settings(CACHES=LOCAL_CACHE)
class AdapterTestCase(TestCase):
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
            },
        )
        if credentials is not None:
            provider.set_credentials(credentials)
            provider.save()
        return provider


class HttpClientTests(AdapterTestCase):
    def test_requests_name_the_app(self):
        from apps.providers import http_client
        with http_client.client(self.provider("anilist", ["anime"])) as client:
            self.assertEqual(client.headers["User-Agent"], "Plot/1.0")

    def test_request_timeout_shrinks_to_the_time_left_before_the_deadline(self):
        import time
        from apps.providers import http_client
        provider = self.provider("anilist", ["anime"])
        with http_client.deadline(time.monotonic() + 2), http_client.client(provider) as client:
            request = client.build_request("GET", "https://graphql.anilist.co")
            for hook in client.event_hooks["request"]:
                hook(request)
            # The provider's 8 seconds give way to the 2 left.
            self.assertTrue(all(0 < value <= 2 for value in request.extensions["timeout"].values()))

    def test_request_after_the_deadline_is_refused(self):
        import time
        from apps.providers import http_client
        provider = self.provider("anilist", ["anime"])
        with http_client.deadline(time.monotonic() - 1), http_client.client(provider) as client:
            request = client.build_request("GET", "https://graphql.anilist.co")
            with self.assertRaises(http_client.DeadlineExceeded):
                for hook in client.event_hooks["request"]:
                    hook(request)


class ProviderCredentialTests(AdapterTestCase):
    def test_keyless_providers_need_nothing_and_others_name_the_missing_key(self):
        self.assertEqual(missing_required_credentials(self.provider("anilist", ["anime"])), "")
        self.assertEqual(missing_required_credentials(self.provider("open-library", ["book"])), "")
        self.assertIn("certification key", missing_required_credentials(self.provider("national-library-korea", ["book"])))
        self.assertIn("API key", missing_required_credentials(self.provider("yes24", ["book"])))


class AniListAdapterTests(AdapterTestCase):
    request = httpx.Request("POST", "https://graphql.anilist.co")

    def test_retryable_status_is_raised_as_is(self):
        response = httpx.Response(503, json={"errors": [{"message": "Service unavailable"}]}, request=self.request)
        with self.assertRaises(httpx.HTTPStatusError):
            anilist_payload(response, "fallback")

    def test_unreadable_body_is_reported_unavailable(self):
        response = httpx.Response(200, content=b"not-json", request=self.request)
        with self.assertRaisesMessage(ProviderUnavailableError, "fallback"):
            anilist_payload(response, "fallback")

    def test_outage_message_in_errors_is_reported_as_an_outage(self):
        response = httpx.Response(
            200,
            json={"errors": [{"message": "Temporarily disabled due to severe stability issues"}]},
            request=self.request,
        )
        with self.assertRaisesMessage(ProviderUnavailableError, ANILIST_OUTAGE_MESSAGE):
            anilist_payload(response, "fallback")

    @patch("apps.providers.http_client.client")
    def test_search_during_an_outage_reports_the_outage_message(self, client):
        provider = self.provider("anilist", ["anime"])
        response = httpx.Response(
            403,
            request=self.request,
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
    def test_upcoming_section_asks_for_unreleased_non_adult_titles(self, client):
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
    def test_section_without_filters_sends_no_empty_variables(self, client):
        provider = self.provider("anilist", ["anime", "manga"])
        client.return_value = StubClient({"data": {"Page": {"media": []}}})

        discover_anilist_section(provider, "anime", "trending", limit=5)

        request = client.return_value.calls[0][2]["json"]
        self.assertNotIn("status", request["variables"])
        self.assertNotIn("startDateGreater", request["variables"])

    @patch("apps.providers.http_client.client")
    def test_details_ask_for_one_full_page_of_characters(self, client):
        from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE, fetch_anilist_detail
        client.return_value = StubClient({"data": {"Media": {"id": 5}}})
        fetch_anilist_detail(self.provider("anilist", ["anime", "manga"]), "5", "anime")
        detail = client.return_value.calls[0][2]["json"]
        self.assertEqual((ANILIST_CHARACTERS_PER_PAGE, detail["variables"]["charactersPerPage"]), (25, 25))

    @patch("apps.providers.http_client.client")
    def test_search_asks_for_no_characters(self, client):
        # Search results show only their cards.
        client.return_value = StubClient({"data": {"Page": {"media": []}}})
        search_anilist(self.provider("anilist", ["anime", "manga"]), "orbit", ["anime"])
        self.assertNotIn("characters", client.return_value.calls[0][2]["json"]["query"])

    @patch("apps.providers.http_client.client")
    def test_search_prefers_the_english_title(self, client):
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

    def test_character_dates_that_name_no_calendar_day_are_left_out(self):
        from apps.providers.characters import _anilist_date
        # February 29 is a birthday without a year; a date that never was is no date at all.
        self.assertEqual(_anilist_date({"year": None, "month": 2, "day": 29}), {"value": "--02-29", "precision": "month_day", "basis": "reported"})
        self.assertIsNone(_anilist_date({"year": None, "month": 2, "day": 30}))
        self.assertIsNone(_anilist_date({"year": 2023, "month": 2, "day": 29}))
        self.assertEqual(_anilist_date({"year": 1999, "month": None, "day": None}), {"value": "1999", "precision": "year", "basis": "reported"})

    @patch("apps.providers.characters.client")
    def test_character_detail_reads_height_and_keeps_spoiler_names(self, client):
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
        self.assertEqual(detail["appearances"][0]["classification"]["automatic"], detail["appearances"][0]["media_type"])


class TmdbAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_section_uses_its_endpoint_and_skips_adult_or_posterless_items(self, client):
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
    def test_popular_mixes_movies_and_tv_and_skips_unsafe_items(self, client):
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

    @patch("apps.providers.http_client.client")
    def test_popular_retries_a_transient_timeout(self, client):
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
    def test_tv_detail_asks_for_aggregate_credits(self, client):
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        stub = StubClient({"id": 7, "overview": "Overview", "number_of_episodes": 12})
        client.return_value = stub
        detail = fetch_tmdb_detail(provider, "7", "tv")
        self.assertEqual(detail["number_of_episodes"], 12)
        self.assertTrue(stub.calls[0][1].endswith("/tv/7"))
        self.assertEqual(stub.calls[0][2]["params"]["append_to_response"], "aggregate_credits")

    @patch("apps.providers.characters.client")
    def test_person_dates_keep_the_precision_tmdb_gives(self, client):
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

    person = {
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
    }

    @patch("apps.providers.characters.client")
    def test_person_detail_describes_the_person_not_the_role(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        client.return_value = StubClient(self.person)

        detail = fetch_character_detail("tmdb", entity_id="30")

        # The role in the opened work stays in the work's credits.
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
        self.assertEqual(detail["appearances"][0]["classification"]["automatic"], detail["appearances"][0]["media_type"])
        self.assertTrue(client.return_value.calls[0][1].endswith("/person/30"))

    @patch("apps.providers.characters.client")
    def test_person_detail_is_fetched_once_while_cached(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        stub = StubClient(self.person)
        client.return_value = stub
        detail = fetch_character_detail("tmdb", entity_id="30")
        self.assertEqual(fetch_character_detail("tmdb", entity_id="30"), detail)
        self.assertEqual(len(stub.calls), 1)


class IgdbAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_popular_section_keeps_popularity_order_and_skips_addons(self, client):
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
    def test_detail_asks_for_nested_fields_and_playtime(self, client):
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

    def with_secret(self):
        return self.provider("igdb", ["game"], {"client_id": "client", "client_secret": "secret"})

    @patch("apps.providers.http_client.client")
    def test_secret_without_a_token_fetches_one_and_sends_it(self, client):
        stub = StubClient({"access_token": "fetched", "expires_in": 3600}, [{"id": 9, "name": "Game"}], [])
        client.return_value = stub
        fetch_igdb_detail(self.with_secret(), "9")
        token_call, detail_call = stub.calls[0], stub.calls[1]
        self.assertEqual(token_call[1], "https://id.twitch.tv/oauth2/token")
        self.assertEqual(token_call[2]["params"], {"client_id": "client", "client_secret": "secret", "grant_type": "client_credentials"})
        self.assertEqual(detail_call[2]["headers"]["Authorization"], "Bearer fetched")

    @patch("apps.providers.http_client.client")
    def test_fetched_token_is_reused_while_cached(self, client):
        stub = StubClient({"access_token": "fetched", "expires_in": 3600})
        client.return_value = stub
        provider = self.with_secret()
        self.assertEqual(fetch_igdb_token(provider, "client", "secret"), "fetched")
        self.assertEqual(fetch_igdb_token(provider, "client", "secret"), "fetched")
        self.assertEqual(len(stub.calls), 1)

    @patch("apps.providers.http_client.client")
    def test_token_response_without_a_token_is_an_error(self, client):
        client.return_value = StubClient({"expires_in": 3600})
        with self.assertRaisesMessage(ProviderSearchError, "access_token"):
            fetch_igdb_token(self.with_secret(), "client", "secret")


class Yes24AdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_bestseller_section_uses_the_category_api_and_skips_adult_items(self, client):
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
    def test_search_asks_for_extended_data_and_maps_the_item(self, client):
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
    def test_search_without_results_returns_nothing(self, client):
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
    def test_other_http_errors_are_raised(self, client):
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
    def test_detail_looks_up_the_item_id_with_extended_data(self, client):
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


class NationalLibraryAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_search_maps_the_official_response(self, client):
        provider = self.provider("national-library-korea", ["book"], {"cert_key": "key"})
        client.return_value = StubClient(
            {
                "docs": [
                    {
                        "TITLE": "Book",
                        "AUTHOR": "Writer",
                        "PUBLISHER": "Press",
                        "EA_ISBN": "9788900000016",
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
    def test_search_keeps_the_whole_statement_for_contributors(self, client):
        provider = self.provider("national-library-korea", ["book"], {"cert_key": "key"})
        raw = {"TITLE": "가상 만화", "AUTHOR": "저자: Mizuki Haruno ;역자: 윤바다"}
        client.return_value = StubClient({"docs": [raw]})
        result = search_national_library_korea(provider, "가상만화").results[0]
        self.assertEqual(result.raw, raw)
        people = response_contributors("national-library-korea", "book", result.raw)["people"]["items"]
        self.assertEqual([(item["person"]["name"], item["roles"]) for item in people], [("Mizuki Haruno", ["author"]), ("윤바다", ["translator"])])


class OpenLibraryAdapterTests(AdapterTestCase):
    work = {"title": "Work", "authors": [{"author": {"key": "/authors/OL1A"}}]}

    @patch("apps.providers.http_client.client")
    def test_detail_picks_an_edition_with_a_page_count(self, client):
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
    def test_detail_reads_author_names_in_one_search_lookup(self, client):
        provider = self.provider("open-library", ["book"])
        found = {"docs": [{"key": "/works/OL1W", "author_name": ["First Author", "Second Author"]}]}
        stub = StubClient(self.work, found, {"entries": []})
        client.return_value = stub
        detail = fetch_open_library_detail(provider, "/works/OL1W")
        self.assertEqual(detail["author_name"], ["First Author", "Second Author"])
        self.assertEqual(stub.calls[1][2]["params"]["q"], "key:/works/OL1W")
        self.assertEqual(len(stub.calls), 3)  # one lookup, however many authors
        self.assertEqual(creator_names(normalize_metadata("open-library", "book", detail)), ["First Author", "Second Author"])

    @patch("apps.providers.http_client.client")
    def test_failed_or_ambiguous_author_lookup_keeps_the_stored_names(self, client):
        provider = self.provider("open-library", ["book"])
        for result in (httpx.ConnectError("down"), {"docs": []}, {"docs": [{"key": "/works/OL2W", "author_name": ["Other"]}]}):
            with self.subTest(result=result):
                client.return_value = StubClient(self.work, result, {"entries": []})
                self.assertNotIn("author_name", fetch_open_library_detail(provider, "/works/OL1W"))

    @patch("apps.providers.http_client.client")
    def test_edition_detail_looks_up_authors_by_its_edition_key(self, client):
        provider = self.provider("open-library", ["book"])
        stub = StubClient({"title": "Edition"}, {"docs": [{"key": "/works/OL1W", "author_name": ["Edition Author"]}]})
        client.return_value = stub
        self.assertEqual(fetch_open_library_detail(provider, "/books/OL1M")["author_name"], ["Edition Author"])
        self.assertEqual(stub.calls[1][2]["params"]["q"], "edition_key:OL1M")

    @patch("apps.providers.http_client.client")
    def test_work_the_index_lists_without_authors_has_none(self, client):
        provider = self.provider("open-library", ["book"])
        client.return_value = StubClient(self.work, {"docs": [{"key": "/works/OL1W"}]}, {"entries": []})
        self.assertEqual(fetch_open_library_detail(provider, "/works/OL1W")["author_name"], [])


class KakaoAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_search_keeps_the_official_book_fields(self, client):
        kakao = self.provider("kakao-books", ["book"], {"api_key": "key"})
        client.return_value = StubClient(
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
        result = search_kakao_books(kakao, "Book").results[0]
        self.assertEqual(result.raw["publisher"], "Press")


class StructureTests(AdapterTestCase):
    def test_season_runtime_is_set_only_when_its_episodes_agree(self):
        from apps.providers.structure import season_runtime
        episode = lambda minutes: {"duration_minutes": minutes}
        self.assertEqual(season_runtime([episode(24), episode(24), episode(None)]), {"minutes": 24, "scope": "episode", "basis": "reported"})
        self.assertIsNone(season_runtime([episode(48), episode(59)]))
        self.assertIsNone(season_runtime([episode(None), episode(0)]))

    @patch("apps.providers.structure.fetch_provider_detail")
    @patch("apps.providers.structure.client")
    def test_tmdb_returns_seasons_and_real_episodes(self, client, fetch_detail):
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
                        "vote_average": 7.6,
                    }
                ]
            },
            {"overview": "English season synopsis"},
            {"results": []},
        )
        structure = fetch_tmdb_structure(provider, "7", "tv")
        # The season's cast is read apart, so the structure asks nothing of it.
        self.assertFalse(any(call[1].endswith("/aggregate_credits") for call in client.return_value.calls))
        self.assertEqual(structure["selected_group"], "1")
        self.assertEqual(structure["items"][0]["title"], "Pilot")
        self.assertEqual((structure["items"][0]["season_number"], structure["items"][0]["number"]), (1, 1))
        self.assertEqual(structure["items"][0]["rating"], {"value": 7.6, "scale": 10})
        selected = next(group for group in structure["groups"] if group["id"] == "1")
        self.assertEqual(selected["title"], "두 번째 시즌")
        # The season has no Korean synopsis, so it takes its English one rather than the series' Korean one.
        self.assertEqual(selected["description"], "English season synopsis")
        self.assertEqual(selected["rating"], {"value": 8.4, "scale": 10})
        self.assertEqual(selected["runtime"], {"minutes": 52, "scope": "episode", "basis": "reported"})
        # One of two episodes has aired.
        self.assertEqual((selected["status"], selected["ended_at"]), ("ongoing", None))
        self.assertEqual(structure["items"][0]["released_at"], {"value": "2024-01-01", "precision": "day", "basis": "reported"})

    @patch("apps.providers.structure.fetch_provider_detail")
    @patch("apps.providers.structure.client")
    def test_tmdb_season_without_a_synopsis_does_not_take_the_series_synopsis(self, client, fetch_detail):
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        fetch_detail.return_value = {
            "overview": "한국어 시리즈 줄거리",
            "seasons": [{"season_number": 1, "name": "시즌 1", "episode_count": 1, "overview": ""}],
        }
        client.return_value = StubClient({"overview": "", "episodes": []}, {"overview": ""}, {"results": []})
        structure = fetch_tmdb_structure(provider, "7", "tv")
        self.assertEqual(structure["groups"][0]["description"], "")

    @patch("apps.providers.structure.fetch_provider_detail")
    @patch("apps.providers.structure.client")
    def test_tmdb_untranslated_episodes_take_the_fallback_language(self, client, fetch_detail):
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        fetch_detail.return_value = {"seasons": [{"season_number": 1, "name": "시즌 1", "episode_count": 3, "overview": "시즌 줄거리"}]}
        episode = lambda number, name, overview: {"id": 200 + number, "episode_number": number, "season_number": 1, "name": name, "overview": overview}
        client.return_value = StubClient(
            {"overview": "시즌 줄거리", "episodes": [
                episode(1, "에피소드 1", ""), episode(2, "두 번째 과제", "번역된 줄거리"), episode(3, "에피소드 3", ""),
            ]},
            {"overview": "Season synopsis", "episodes": [
                episode(1, "The Melon Task", "Five comedians face a melon."), episode(2, "The Second Task", "Translated."),
                episode(3, "Episode 3", ""),
            ]},
            {"results": []},
        )
        structure = fetch_tmdb_structure(provider, "7", "tv")
        # TMDB's placeholder title and missing synopsis take the English ones, from one more request for the season.
        self.assertEqual(
            [(item["title"], item["description"]) for item in structure["items"]],
            [("The Melon Task", "Five comedians face a melon."), ("두 번째 과제", "번역된 줄거리"), ("에피소드 3", "")],
        )
        self.assertEqual([call[2]["params"].get("language") for call in client.return_value.calls[:2]], ["ko-KR", "en-US"])
        self.assertEqual(structure["groups"][0]["description"], "시즌 줄거리")

    @patch("apps.providers.structure.fetch_provider_detail", return_value={})
    @patch("apps.providers.structure.client")
    def test_tmdb_season_cast_is_kept_until_its_work_is_refreshed(self, client, _detail):
        cache.clear()
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        cast = {"cast": [{"id": 31, "name": "배우", "roles": [{"character": "주인공", "episode_count": 2, "credit_id": "c1"}]}]}
        client.return_value = StubClient(cast, cast)
        credits = fetch_tmdb_season_credits(provider, "7", "1", cache_revision="before")
        # Everyone in the season's episodes, counted in them.
        self.assertTrue(client.return_value.calls[0][1].endswith("/tv/7/season/1/aggregate_credits"))
        self.assertEqual(credits["performances"]["items"][0]["episode_count"], 2)
        fetch_tmdb_season_credits(provider, "7", "1", cache_revision="before")
        self.assertEqual(len(client.return_value.calls), 1)
        # A refresh of the work changes its revision, and the cast is read again.
        fetch_tmdb_season_credits(provider, "7", "1", cache_revision="after")
        self.assertEqual(len(client.return_value.calls), 2)

    @patch("apps.providers.structure.client")
    def test_anilist_returns_relations_without_made_up_episodes(self, client):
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
        self.assertEqual(structure["related"][0]["classification"]["automatic"], structure["related"][0]["media_type"])
        self.assertEqual(structure["related"][1]["relation"], "RECOMMENDATION")

    @patch("apps.providers.structure.client")
    def test_open_library_returns_editions(self, client):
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
    def test_igdb_returns_collections_and_editions(self, client, fetch_detail):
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

    def staff_client(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.staff)
        client.get("/api/auth/csrf")
        return client, client.cookies["csrftoken"].value

    def patch_provider(self, client, payload, **headers):
        return client.patch("/api/providers/open-library", data=json.dumps(payload), content_type="application/json", **headers)

    def put_catalog_settings(self, client, language: str, country: str = "KR", **headers):
        payload = {"metadata_language": language, "metadata_country": country}
        return client.put("/api/providers/catalog-settings", data=json.dumps(payload), content_type="application/json", **headers)

    def test_catalog_settings_are_staff_only(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        client.get("/api/auth/csrf")
        csrf = client.cookies["csrftoken"].value
        self.assertEqual(client.get("/api/providers/catalog-settings").status_code, 403)
        self.assertEqual(self.put_catalog_settings(client, "en", HTTP_X_CSRFTOKEN=csrf).status_code, 403)

    def test_catalog_settings_keep_language_and_country_apart(self):
        client, csrf = self.staff_client()
        self.assertEqual(client.get("/api/providers/catalog-settings").json(), {"metadata_language": "ko", "metadata_country": "KR"})

        response = self.put_catalog_settings(client, "en", "KR", HTTP_X_CSRFTOKEN=csrf)

        self.assertEqual(response.json(), {"metadata_language": "en", "metadata_country": "KR"})
        self.assertEqual(client.get("/api/providers/catalog-settings").json(), response.json())

    def test_catalog_settings_outside_the_lists_or_without_csrf_are_refused(self):
        client, csrf = self.staff_client()
        self.assertEqual(self.put_catalog_settings(client, "fr", HTTP_X_CSRFTOKEN=csrf).status_code, 422)
        self.assertEqual(self.put_catalog_settings(client, "ko", "FR", HTTP_X_CSRFTOKEN=csrf).status_code, 422)
        self.assertEqual(self.put_catalog_settings(client, "en").status_code, 403)

    def test_provider_settings_are_staff_only(self):
        client = Client()
        client.force_login(self.user)
        self.assertEqual(client.get("/api/providers").status_code, 403)

        client.force_login(self.staff)
        self.assertEqual(client.get("/api/providers").status_code, 200)

    def test_update_without_csrf_is_refused(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.staff)
        self.assertEqual(self.patch_provider(client, {"settings": {"max_results": 10}}).status_code, 403)

    def test_oversized_settings_are_refused(self):
        client, csrf = self.staff_client()
        self.assertEqual(self.patch_provider(client, {"settings": {"value": "x" * 33_000}}, HTTP_X_CSRFTOKEN=csrf).status_code, 400)

    def test_credentials_are_merged_and_never_returned(self):
        self.provider.set_credentials({"api_key": "old", "access_token": "keep"})
        self.provider.save()
        client, csrf = self.staff_client()

        updated = self.patch_provider(client, {"credentials": {"api_key": "new"}}, HTTP_X_CSRFTOKEN=csrf)

        self.assertEqual(updated.status_code, 200)
        self.assertNotIn("credentials", updated.json())
        self.provider.refresh_from_db()
        self.assertEqual(self.provider.get_credentials(), {"api_key": "new", "access_token": "keep"})

    def test_credentials_can_be_cleared(self):
        self.provider.set_credentials({"api_key": "old"})
        self.provider.save()
        client, csrf = self.staff_client()

        cleared = self.patch_provider(client, {"clear_credentials": True}, HTTP_X_CSRFTOKEN=csrf)

        self.assertEqual(cleared.status_code, 200)
        self.provider.refresh_from_db()
        self.assertEqual(self.provider.get_credentials(), {})
