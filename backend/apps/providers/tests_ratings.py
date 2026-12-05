"""A work's scores at rating sites: reading their answers, linking works, and asking a site at most once a day per work."""

import json
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import httpx
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase

from apps.providers.models import ProviderConfig
from apps.providers.ratings import rating_sources, source_rating
from apps.providers.ratings.outages import RatingSourceDown
from apps.providers.ratings.sources.anilist import anilist_rating
from apps.providers.ratings.sources.myanimelist import myanimelist_rating
from apps.providers.search import fetch_provider_detail
from apps.providers.test_support import StubClient, StubResponse

# AniList's answers to the rating query, trimmed to its fields (2026-10-23, statuses 2026-10-25): a finished TV anime
# and an unaired one.
SAMPLES = json.loads(Path(__file__).with_name("anilist_rating.fixture.json").read_text())
# MAL's answers to the rating fields, without their pictures (2026-10-25): a finished TV anime and an unaired one.
MAL_SAMPLES = json.loads(Path(__file__).with_name("myanimelist_rating.fixture.json").read_text())


class AniListRatingTests(SimpleTestCase):
    def test_finished_work_reads_averages_spread_and_counts(self):
        rating = anilist_rating(SAMPLES["released"])
        self.assertEqual((rating["score"], rating["mean"]), ({"value": 91.0, "scale": 100}, {"value": 91.0, "scale": 100}))
        self.assertEqual([item["score"] for item in rating["distribution"]], list(range(10, 101, 10)))
        self.assertEqual(rating["distribution"][-1], {"score": 100, "count": 106581})
        self.assertEqual((rating["listed"], rating["favourites"]), (492119, 56458))
        self.assertEqual(rating["url"], "https://anilist.co/anime/154587")

    def test_statuses_read_as_plots(self):
        self.assertEqual(anilist_rating(SAMPLES["released"])["statuses"], {
            "planned": 93675, "in_progress": 74036, "completed": 304608, "paused": 12875, "dropped": 7547,
        })

    def test_statuses_missing_one_are_left_out(self):
        raw = deepcopy(SAMPLES["released"])
        raw["stats"]["statusDistribution"] = [item for item in raw["stats"]["statusDistribution"] if item["status"] != "PAUSED"]
        raw["stats"]["statusDistribution"].append({"status": "REPEATING", "amount": 3})
        self.assertIsNone(anilist_rating(raw)["statuses"])

    def test_how_many_scored_is_the_spread_total(self):
        rating = anilist_rating(SAMPLES["released"])
        self.assertEqual(rating["scored"], sum(item["count"] for item in rating["distribution"]))
        self.assertIsNone(anilist_rating({**SAMPLES["released"], "stats": {"scoreDistribution": []}})["scored"])

    def test_rankings_name_their_period(self):
        rankings = anilist_rating(SAMPLES["released"])["rankings"]
        self.assertIn({"rank": 1, "kind": "rated", "format": "TV", "year": None, "season": None}, rankings)
        self.assertIn({"rank": 50, "kind": "popular", "format": "TV", "year": None, "season": None}, rankings)
        self.assertIn({"rank": 1, "kind": "rated", "format": "TV", "year": 2023, "season": "FALL"}, rankings)

    def test_unaired_work_has_no_average_but_keeps_its_spread(self):
        rating = anilist_rating(SAMPLES["unreleased"])
        self.assertEqual((rating["score"], rating["mean"]), (None, None))
        self.assertEqual(len(rating["distribution"]), 10)
        self.assertEqual(rating["rankings"], [{"rank": 1, "kind": "popular", "format": "TV", "year": 2027, "season": None}])

    def test_malformed_parts_are_left_out(self):
        raw = deepcopy(SAMPLES["released"])
        raw["stats"]["scoreDistribution"] += [{"score": 15, "amount": 3}, {"score": 20, "amount": -1}, "100"]
        raw["rankings"] += [{"rank": 3, "type": "RATED", "format": "TV", "year": None, "season": None, "allTime": False}]
        raw["rankings"] += [{"rank": 0, "type": "RATED", "format": "TV", "year": 2023, "season": None, "allTime": False}]
        raw["siteUrl"] = "https://example.com/anime/1"
        raw["averageScore"] = 0
        rating = anilist_rating(raw)
        self.assertEqual(rating["distribution"], anilist_rating(SAMPLES["released"])["distribution"])
        self.assertEqual(len(rating["rankings"]), 6)
        self.assertEqual(rating["url"], None)
        self.assertEqual((rating["score"], rating["mean"]), (None, {"value": 91.0, "scale": 100}))


class SourceRatingTests(TestCase):
    def setUp(self):
        cache.clear()
        self.anilist, _ = ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={
                "display_name": "AniList", "enabled": True, "media_types": ["anime", "manga"],
                "capabilities": ["search", "details"],
            },
        )

    @patch("apps.providers.http_client.client")
    def test_a_work_is_asked_once_a_day(self, client):
        client.return_value = StubClient({"data": {"Media": SAMPLES["released"]}})
        first = source_rating("anilist", "anilist", "154587", "anime")
        second = source_rating("anilist", "anilist", "154587", "anime")
        self.assertEqual(first, second)
        self.assertEqual((first["source"], first["score"]), ("anilist", {"value": 91.0, "scale": 100}))
        self.assertEqual(len(client.return_value.calls), 1)
        self.assertEqual(client.return_value.calls[0][2]["json"]["variables"], {"id": 154587, "type": "ANIME"})

    @patch("apps.providers.http_client.client")
    def test_a_work_the_provider_does_not_know_is_asked_once_a_day(self, client):
        request = httpx.Request("POST", "https://graphql.anilist.co")
        answers = {
            "no work": StubResponse({"data": {"Media": None}}),
            "404": httpx.Response(404, json={"errors": [{"message": "Not Found.", "status": 404}], "data": {"Media": None}}, request=request),
        }
        for name, answer in answers.items():
            with self.subTest(name):
                cache.clear()
                client.return_value = StubClient()
                client.return_value.responses.append(answer)
                self.assertIsNone(source_rating("anilist", "anilist", "999999999", "anime"))
                self.assertIsNone(source_rating("anilist", "anilist", "999999999", "anime"))
                self.assertEqual(len(client.return_value.calls), 1)

    @patch("apps.providers.http_client.client")
    def test_works_a_source_cannot_be_asked_about_are_not_asked(self, client):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={"display_name": "TMDB", "enabled": True, "media_types": ["movie"]},
        )
        self.assertIsNone(source_rating("anilist", "tmdb", "603", "movie"))
        self.assertIsNone(source_rating("unknown", "anilist", "154587", "anime"))
        self.anilist.enabled = False
        self.anilist.save()
        self.assertIsNone(source_rating("anilist", "anilist", "154587", "anime"))
        client.assert_not_called()


class MyAnimeListRatingTests(SimpleTestCase):
    def test_finished_work_reads_mean_rankings_and_list_count(self):
        rating = myanimelist_rating({**MAL_SAMPLES["released"], "url": "https://myanimelist.net/anime/33352"})
        self.assertEqual((rating["score"], rating["scored"]), ({"value": 8.69, "scale": 10}, 1112719))
        self.assertEqual([(ranking["kind"], ranking["rank"]) for ranking in rating["rankings"]], [("rated", 75), ("popular", 47)])
        self.assertEqual(rating["listed"], 2039017)
        self.assertEqual(rating["url"], "https://myanimelist.net/anime/33352")

    def test_statuses_written_as_strings_read_as_counts(self):
        self.assertEqual(myanimelist_rating(MAL_SAMPLES["released"])["statuses"], {
            "planned": 454252, "in_progress": 142348, "completed": 1315682, "paused": 65496, "dropped": 60602,
        })

    def test_manga_without_statuses_has_none(self):
        # MAL's manga answers carry no statistics, and a count that is not one leaves them all out.
        self.assertIsNone(myanimelist_rating({**MAL_SAMPLES["released"], "statistics": None})["statuses"])
        broken = deepcopy(MAL_SAMPLES["released"])
        broken["statistics"]["status"]["dropped"] = "-1"
        self.assertIsNone(myanimelist_rating(broken)["statuses"])

    def test_unaired_work_has_no_average_or_score_rank(self):
        # MAL leaves out the mean and the rank of a work it has not ranked yet.
        rating = myanimelist_rating(MAL_SAMPLES["unreleased"])
        self.assertEqual((rating["score"], [ranking["kind"] for ranking in rating["rankings"]]), (None, ["popular"]))

class RatingSourceLinkTests(TestCase):
    def setUp(self):
        cache.clear()
        for key, capabilities in (("anilist", ["search", "details"]), ("myanimelist", ["rating"])):
            provider, _ = ProviderConfig.objects.update_or_create(
                provider_key=key,
                defaults={"display_name": key, "enabled": True, "media_types": ["anime", "manga"], "capabilities": capabilities},
            )
            if key == "myanimelist":
                provider.set_credentials({"client_id": "client"})
                provider.save()

    def test_anilist_works_offer_mal_beside_their_own(self):
        for media_type in ("anime", "manga"):
            with self.subTest(media_type):
                self.assertEqual(rating_sources("anilist", media_type), ["anilist", "myanimelist"])

    @patch("apps.providers.http_client.client")
    @patch("apps.providers.ratings.links.fetch_provider_detail", return_value={"id": 1, "idMal": 2})
    def test_an_anilist_work_is_read_at_mal_by_the_id_anilist_keeps(self, fetch_detail, client):
        client.return_value = StubClient(MAL_SAMPLES["released"], MAL_SAMPLES["released"])
        for media_type in ("anime", "manga"):
            with self.subTest(media_type):
                rating = source_rating("myanimelist", "anilist", "1", media_type)
                self.assertEqual(rating["source"], "myanimelist")
                method, url, kwargs = client.return_value.calls[-1]
                self.assertEqual((method, url), ("GET", f"https://api.myanimelist.net/v2/{media_type}/2"))
                self.assertEqual(kwargs["headers"], {"X-MAL-CLIENT-ID": "client"})
                fetch_detail.assert_called_with("anilist", "1", media_type)

    @patch("apps.providers.http_client.client")
    def test_the_link_comes_from_the_details_a_screen_already_read(self, client):
        client.return_value = StubClient({"data": {"Media": {"id": 1, "idMal": 2}}}, MAL_SAMPLES["released"])
        fetch_provider_detail("anilist", "1", "anime")
        self.assertIsNotNone(source_rating("myanimelist", "anilist", "1", "anime"))
        anilist_calls = [call for call in client.return_value.calls if call[1] == "https://graphql.anilist.co"]
        self.assertEqual(len(anilist_calls), 1)
        self.assertIn("idMal", anilist_calls[0][2]["json"]["query"])

    @patch("apps.providers.http_client.client")
    @patch("apps.providers.ratings.links.fetch_provider_detail")
    def test_a_work_whose_provider_is_off_offers_no_linked_source(self, fetch_detail, client):
        ProviderConfig.objects.filter(provider_key="anilist").update(enabled=False)
        self.assertEqual(rating_sources("anilist", "anime"), [])
        self.assertIsNone(source_rating("myanimelist", "anilist", "1", "anime"))
        fetch_detail.assert_not_called()
        client.assert_not_called()

    @patch("apps.providers.http_client.client")
    @patch("apps.providers.ratings.links.fetch_provider_detail", return_value={"id": 1, "idMal": None})
    def test_a_work_anilist_keeps_no_mal_id_for_is_not_asked_at_mal(self, fetch_detail, client):
        self.assertIsNone(source_rating("myanimelist", "anilist", "1", "anime"))
        client.assert_not_called()


class BrokenAnswerTests(TestCase):
    """An answer that cannot be read fails, so it is not kept as a work the site does not know."""

    def setUp(self):
        cache.clear()
        mal, _ = ProviderConfig.objects.update_or_create(
            provider_key="myanimelist",
            defaults={"display_name": "MyAnimeList", "enabled": True, "media_types": ["anime", "manga"]},
        )
        mal.set_credentials({"client_id": "client"})
        mal.save()

    @staticmethod
    def broken(url: str) -> httpx.Response:
        return httpx.Response(200, text="<html>점검 중</html>", request=httpx.Request("GET", url))

    @patch("apps.providers.http_client.client")
    def test_a_broken_mal_answer_is_not_kept_as_no_rating(self, client):
        client.return_value = StubClient(MAL_SAMPLES["released"])
        client.return_value.responses.insert(0, self.broken("https://api.myanimelist.net/v2/anime/1"))
        with self.assertRaises(ValueError):
            source_rating("myanimelist", "myanimelist", "1", "anime")
        self.assertIsNotNone(source_rating("myanimelist", "myanimelist", "1", "anime"))

class RatingSourceListTests(TestCase):
    def setUp(self):
        self.mal, _ = ProviderConfig.objects.update_or_create(
            provider_key="myanimelist",
            defaults={"display_name": "MyAnimeList", "enabled": True, "media_types": ["anime", "manga"]},
        )
        self.mal.set_credentials({"client_id": "client"})
        self.mal.save()

    def test_sources_need_a_switched_on_provider_with_its_key(self):
        self.assertEqual(rating_sources("myanimelist", "manga"), ["myanimelist"])
        self.mal.set_credentials({})
        self.mal.save()
        self.assertEqual(rating_sources("myanimelist", "manga"), [])
        self.mal.set_credentials({"client_id": "client"})
        self.mal.enabled = False
        self.mal.save()
        self.assertEqual(rating_sources("myanimelist", "manga"), [])

class RatingOutageTests(TestCase):
    def setUp(self):
        cache.clear()
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={"display_name": "AniList", "enabled": True, "media_types": ["anime", "manga"]},
        )

    @patch("apps.providers.http_client.client")
    def test_a_source_that_fails_is_left_alone_for_a_while(self, client):
        request = httpx.Request("POST", "https://graphql.anilist.co")
        answers = {
            "server error": httpx.Response(503, request=request),
            "refusal": httpx.Response(429, request=request),
            "timeout": httpx.ReadTimeout("slow", request=request),
        }
        for name, answer in answers.items():
            with self.subTest(name):
                cache.clear()
                client.return_value = StubClient()
                client.return_value.responses.append(answer)
                with self.assertRaises(httpx.HTTPError):
                    source_rating("anilist", "anilist", "1", "anime")
                with self.assertRaises(RatingSourceDown):
                    source_rating("anilist", "anilist", "1", "anime")
                self.assertEqual(len(client.return_value.calls), 1)
