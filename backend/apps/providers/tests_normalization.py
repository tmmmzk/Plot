"""Provider responses normalized into Plot's metadata."""

from django.test import SimpleTestCase

from .cache_policy import classify_media_state
from .normalization import canonical_total, clean_localized_title, normalize_metadata
from .test_support import company_names, creator_names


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
