import json
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.test import TestCase
from plot.test_client import addition_request

from apps.providers.classification import classified_summary, classify, isbn_identifiers, page_count
from apps.providers.models import ProviderConfig
from apps.providers.normalization import normalize_metadata
from apps.providers.search_sources import matches_search_category
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

from .models import MediaItem, TrackingEntry
from .publication import ingest_publication
from apps.providers.contributors import is_creative
from .test_support import library_list


def creator_names(payload):
    """Creative people in a response, as the creator filter reads them."""
    return [person["person"]["name"] for person in payload["catalog"]["contributors"]["people"]["items"] if is_creative(person)]


def changed_record(data: dict) -> dict:
    return next(record for record in data["trackings"] if record["id"] == data["entry_id"])


class ClassificationTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="classification")
        self.other = get_user_model().objects.create_user(username="other-classification")
        self.client.force_login(self.user)
        ProviderConfig.objects.update_or_create(provider_key="yes24", defaults={
            "display_name": "YES24", "enabled": True, "media_types": ["book"], "capabilities": ["search", "details"],
        })

    def test_yes24_manga_keeps_book_identity_pages_and_user_category(self):
        payload = {"provider_key": "yes24", "provider_id": "100001", "media_type": "book", "title": "바다의 지도 1"}
        with patch("apps.media.library_service.fetch_provider_detail", return_value={"goodsType": "만화", "pages": 207}):
            response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        item = response.json()["item"]
        self.assertEqual((item["media_type"], item["classification"]["effective"], item["progress_unit"], changed_record(response.json())["progress"]["total"]),
                         ("book", "manga", "page", 207))
        media = MediaItem.objects.get(pk=item["id"])
        TrackingEntry.objects.create(user=self.other, media=media)
        response = self.client.patch(f'/api/media/items/{item["id"]}', json.dumps({"library_category_override": "book"}), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["item"]["classification"]["effective"], "book")
        self.assertEqual([(summary["item"]["classification"]["effective"], summary["progress"]["total"]) for summary in response.json()["library"]], [("book", 207)])
        self.assertEqual(MediaItem.objects.filter(primary_provider="yes24", primary_provider_id="100001").count(), 1)
        self.client.force_login(self.other)
        self.assertEqual(library_list(self.client, self.user)[0]["item"]["classification"]["effective"], "manga")

    def test_a_title_saved_without_a_category_keeps_following_its_automatic_one(self):
        payload = {"provider_key": "yes24", "provider_id": "70001", "media_type": "book", "title": "재분류될 책"}
        # The category comes from the server's details, not from the client.
        with patch("apps.media.library_service.fetch_provider_detail", return_value={"goodsType": "만화", "pages": 180}):
            added = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json").json()
        self.assertEqual(added["item"]["classification"]["effective"], "manga")
        self.assertIsNone(added["item"]["classification"]["override"])
        # Saving a record leaves the category alone; it is the work's, not the record's.
        response = self.client.patch(f'/api/media/trackings/{added["entry_id"]}', json.dumps({"score": 8, "library_category_override": "book"}), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(TrackingEntry.objects.get(pk=added["entry_id"]).library_category, "")

        media = MediaItem.objects.get(pk=added["item"]["id"])
        media.metadata = {**media.metadata, "raw": {"pages": 180}}
        media.save()
        self.assertEqual(self.client.get(f'/api/media/items/{media.id}').json()["classification"]["effective"], "book")

    def test_adding_can_explicitly_follow_automatic_or_pin_the_same_category(self):
        def add(provider_id, raw, category):
            payload = {"provider_key": "yes24", "provider_id": provider_id, "media_type": "book", "title": "추가할 책",
                       "library_category_override": category}
            with patch("apps.media.library_service.fetch_provider_detail", return_value=raw):
                response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
            return response.json()["item"], TrackingEntry.objects.get(pk=response.json()["entry_id"]).library_category

        item, stored = add("70101", {"goodsType": "만화"}, None)
        self.assertEqual((item["classification"]["effective"], stored), ("manga", ""))
        item, stored = add("70103", {"goodsType": "만화"}, "manga")
        self.assertEqual((item["classification"]["automatic"], item["classification"]["override"], stored), ("manga", "manga", "manga"))
        # A tab the user searched from for a result that could not be classified.
        item, stored = add("70102", {}, "manga")
        self.assertEqual((item["classification"]["effective"], stored), ("manga", "manga"))

    def test_adding_again_with_explicit_auto_drops_an_earlier_choice_instead_of_passing_it_on(self):
        media = MediaItem.objects.create(media_type="book", title="다시 담는 책", primary_provider="yes24", primary_provider_id="70301",
                                         metadata={"raw": {"goodsType": "도서"}})
        earlier = TrackingEntry.objects.create(user=self.user, media=media, library_category="manga")
        # Explicit auto clears the user's title-wide choice, including earlier playthroughs.
        payload = {"provider_key": "yes24", "provider_id": "70301", "media_type": "book", "title": "다시 담는 책",
                   "library_category_override": None}
        response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["item"]["classification"]["effective"], "book")
        self.assertEqual(
            list(TrackingEntry.objects.filter(user=self.user, media=media).values_list("library_category", flat=True)), ["", ""],
        )
        earlier.refresh_from_db()
        self.assertEqual(earlier.library_category, "")

    def test_adding_a_title_someone_added_before_compares_with_its_stored_classification(self):
        media = MediaItem.objects.create(media_type="book", title="이미 있는 책", primary_provider="yes24", primary_provider_id="70201",
                                         metadata={"raw": {"goodsType": "도서"}})
        TrackingEntry.objects.create(user=self.other, media=media)
        self.assertEqual(MediaItem.objects.get(pk=media.pk).library_category or media.media_type, "book")
        # The new search result said manga, so the dialog showed manga; the server keeps the stored metadata.
        payload = {"provider_key": "yes24", "provider_id": "70201", "media_type": "book", "title": "이미 있는 책",
                   "library_category_override": "manga"}
        added = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json").json()
        self.assertEqual(added["item"]["classification"]["effective"], "manga")
        self.assertEqual(TrackingEntry.objects.get(pk=added["entry_id"]).library_category, "manga")

    def test_tmdb_animation_still_uses_tv_and_episode_progress(self):
        media = MediaItem.objects.create(media_type="tv", title="애니", primary_provider="tmdb", primary_provider_id="1429",
                                         metadata={"raw": {"genres": [{"id": 16}], "number_of_episodes": 87}})
        TrackingEntry.objects.create(user=self.user, media=media)
        item = library_list(self.client, self.user)[0]
        self.assertEqual((item["item"]["media_type"], item["item"]["classification"]["effective"], item["progress"]["unit"]), ("tv", "anime", "episode"))

    def test_repeated_category_moves_preserve_native_identity_and_progress(self):
        media = MediaItem.objects.create(media_type="book", title="바다의 지도", primary_provider="yes24", primary_provider_id="100001",
                                         metadata={"raw": {"goodsType": "만화", "pages": 207}})
        entry = TrackingEntry.objects.create(user=self.user, media=media, total=207, progress=35)
        for category in ["manga", "book", "manga", "book", "manga"]:
            response = self.client.patch(f"/api/media/items/{media.id}", json.dumps({"library_category_override": category}), content_type="application/json")
            self.assertEqual(response.status_code, 200)
            item, summary = response.json()["item"], response.json()["library"][0]
            self.assertEqual((item["classification"]["effective"], item["source"]["id"], item["progress_unit"], summary["progress"]["total"]),
                             (category, "100001", "page", 207))
            entry.refresh_from_db()
            self.assertEqual(entry.progress, 35)
        self.assertEqual(MediaItem.objects.filter(primary_provider="yes24", primary_provider_id="100001").count(), 1)

    @patch("apps.providers.search.fetch_provider_detail")
    def test_failed_refresh_preserves_saved_record(self, fetch_detail):
        media = MediaItem.objects.create(media_type="book", title="기존 제목", primary_provider="kakao-books",
                                         primary_provider_id="8900000012 9788900000016", metadata={"raw": {"contents": "소개"}})
        entry = TrackingEntry.objects.create(user=self.user, media=media, library_category="manga", total=300, progress=12)
        for error in [httpx.ReadTimeout("timeout"), ValueError("invalid JSON")]:
            fetch_detail.side_effect = error
            response = self.client.post(f"/api/media/items/{media.id}/refresh")
            self.assertEqual(response.status_code, 502)
            media.refresh_from_db()
            entry.refresh_from_db()
            self.assertEqual((media.title, media.metadata["raw"], entry.library_category, entry.total, entry.progress),
                             ("기존 제목", {"contents": "소개"}, "manga", 300, 12))

    def test_search_preserves_native_type_and_supplies_classification(self):
        result = ProviderSearchResult("yes24", "YES24", "100001", "book", "바다의 지도", raw={"goodsType": "만화", "pages": 207})
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
            response = self.client.get("/api/media/search", {"query": "바다의 지도", "media_type": "manga"})
        item = response.json()["results"][0]
        self.assertEqual((item["media_type"], item["classification"]), ("book", {"automatic": "manga", "basis": "goodsType"}))
        self.assertEqual(item["progress_unit"], "page")

    def test_light_novel_and_ebook_paths_are_not_substring_classified(self):
        for raw, expected in [
            ({"goodsType": "도서", "goodsSortNm": "국내도서-만화/라이트노벨-라이트노벨"}, "book"),
            ({"goodsType": "eBook", "goodsSortNm": "eBook-만화-판타지/SF"}, "manga"),
        ]:
            self.assertEqual(classify("yes24", "book", raw)["library_category"], expected)
            result = ProviderSearchResult("yes24", "YES24", "1", "book", "제목", raw=raw)
            self.assertEqual(matches_search_category("manga", result), expected == "manga")

    def test_anilist_novel_and_ambiguous_open_library_subjects(self):
        novel = ProviderSearchResult("anilist", "AniList", "1", "manga", "Novel", raw={"format": "NOVEL"})
        self.assertTrue(matches_search_category("book", novel))
        self.assertFalse(matches_search_category("manga", novel))
        self.assertEqual(classify("open-library", "book", {"subject": ["Graphic novels", "Fantasy"]})["classification_basis"], "unknown")
        self.assertEqual(classify("open-library", "book", {"subject": ["form:manga"]})["library_category"], "manga")

    def test_bibliographic_pages_isbns_and_explicit_score_scale(self):
        self.assertEqual(page_count("276 p."), 276)
        for value in ["xii, 276 p.", "2권", "0", True, None]:
            self.assertIsNone(page_count(value))
        self.assertEqual(isbn_identifiers("8900000012 9788900000016"), ["9788900000016", "8900000012"])
        self.assertEqual(isbn_identifiers("9788900000017"), [])
        self.assertEqual(normalize_metadata("national-library-korea", "book", {"PAGE": "301 p."})["page_count"], 301)
        self.assertEqual(normalize_metadata("igdb", "game", {"rating": 8})["score_scale"], 100)

    def test_invalid_category_and_export_roundtrip_field(self):
        media = MediaItem.objects.create(media_type="book", title="책")
        entry = TrackingEntry.objects.create(user=self.user, media=media, library_category="manga")
        response = self.client.patch(f"/api/media/items/{media.id}", json.dumps({"library_category_override": "invalid"}), content_type="application/json")
        self.assertEqual(response.status_code, 422)
        exported = self.client.get("/api/auth/data/export").json()
        self.assertIn('"library_category": "manga"', json.dumps(exported))

    def test_category_change_updates_seasons_without_changing_other_users(self):
        media = MediaItem.objects.create(media_type="tv", title="시리즈")
        parent = TrackingEntry.objects.create(user=self.user, media=media)
        season = TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=1)
        other = TrackingEntry.objects.create(user=self.other, media=media)
        response = self.client.patch(f"/api/media/items/{media.id}", json.dumps({"library_category_override": "anime"}), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        parent.refresh_from_db()
        season.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual((parent.library_category, season.library_category, other.library_category), ("anime", "anime", ""))
        self.assertEqual(media.media_type, "tv")

    def test_refresh_does_not_replace_existing_open_library_edition(self):
        from .metadata import metadata_from_media, update_media_from_detail
        raw = {"_edition": {"key": "/books/OL1M", "number_of_pages": 207}}
        year, metadata = ingest_publication({"raw": raw}, "open-library", "book", raw, release_year=None)
        media = MediaItem.objects.create(media_type="book", title="책", primary_provider="open-library", primary_provider_id="/works/OL1W",
            metadata=metadata, release_year=year)
        update_media_from_detail(media, {"_edition": {"key": "/books/OL2M", "number_of_pages": 300}})
        self.assertEqual(metadata_from_media(media)["page_count"], 207)
        self.assertEqual(media.metadata["raw"]["_edition"]["key"], "/books/OL1M")
        self.assertIsNone(normalize_metadata("yes24", "book", {"pages": 0})["page_count"])

    @patch("apps.media.api_routes.items.fetch_structure", return_value={})
    @patch("apps.providers.search.fetch_provider_detail")
    def test_isbn_refresh_preserves_identity_category_and_custom_total(self, fetch_detail, refresh_structure):
        for provider, identifier, detail in [
            ("kakao-books", "8900000012 9788900000016", {"title": "하얀 정원", "isbn": "9788900000016"}),
            ("national-library-korea", "9788900000016", {"TITLE": "하얀 정원", "EA_ISBN": "9788900000016", "PAGE": "276 p.", "FORM": "종이책"}),
        ]:
            with self.subTest(provider=provider):
                media = MediaItem.objects.create(media_type="book", title="책", primary_provider=provider, primary_provider_id=identifier)
                entry = TrackingEntry.objects.create(user=self.user, media=media, library_category="manga", total=300, progress=12)
                fetch_detail.return_value = detail
                response = self.client.post(f"/api/media/items/{media.id}/refresh")
                self.assertEqual(response.status_code, 200, response.content)
                item = response.json()["item"]
                self.assertEqual((item["source"]["id"], item["classification"]["effective"], response.json()["library"][0]["progress"]["total"], item["progress_unit"]),
                                 (identifier, "manga", 300, "page"))
                self.assertEqual(item["catalog"]["publication"]["edition"]["isbns"], ["9788900000016"])
                entry.refresh_from_db()
                self.assertEqual(entry.progress, 12)

    @patch("apps.media.api_routes.items.fetch_structure", return_value={})
    @patch("apps.providers.search.fetch_provider_detail")
    def test_national_library_refresh_cleans_author_credits(self, fetch_detail, refresh_structure):
        media = MediaItem.objects.create(media_type="book", title="책", primary_provider="national-library-korea",
                                         primary_provider_id="9788900000016", original_title="기존 저자")
        entry = TrackingEntry.objects.create(user=self.user, media=media, library_category="manga")
        for detail, expected in [
            ({"AUTHOR": "저자 : FUJIMOTO Tatsuki"}, "FUJIMOTO Tatsuki"),
            ({"TITLE": "책"}, "FUJIMOTO Tatsuki"),
            ({"AUTHOR": "저자: Mizuki Haruno ;역자: 윤바다"}, "Mizuki Haruno"),
            ({"AUTHOR": "역자: 윤바다"}, ""),
        ]:
            with self.subTest(detail=detail):
                fetch_detail.return_value = detail
                response = self.client.post(f"/api/media/items/{media.id}/refresh")
                self.assertEqual(response.status_code, 200, response.content)
                self.assertIsNone(response.json()["item"]["original_title"])
                self.assertEqual(creator_names(response.json()["item"]), [expected] if expected else [])
                media.refresh_from_db()
                self.assertEqual(media.original_title, "")
                if "AUTHOR" in detail:
                    self.assertEqual(media.metadata["raw"]["AUTHOR"], detail["AUTHOR"])


class ClassifiedSummaryTests(TestCase):
    def test_summary_says_how_the_work_would_be_filed(self):
        fields = {"provider_id": "1", "url": "", "title": "Night City", "original_title": None, "release_year": None, "poster_url": ""}
        for provider, media_type, raw, category in (
            ("tmdb", "tv", {"genre_ids": [16]}, "anime"),
            ("tmdb", "tv", {"genre_ids": [18]}, "tv"),
            ("anilist", "manga", {"format": "NOVEL"}, "book"),
            ("igdb", "game", {}, "game"),
        ):
            with self.subTest(provider=provider, category=category):
                work = classified_summary(raw, provider=provider, media_type=media_type, **fields)
                self.assertEqual((work["media_type"], work["classification"]["automatic"]), (media_type, category))
