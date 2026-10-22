"""A provider's score in detail: reading AniList's answer, and asking it at most once a day per work."""

import json
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import httpx
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase

from apps.providers.models import ProviderConfig
from apps.providers.ratings import anilist_rating, provider_rating
from apps.providers.tests import StubClient, StubResponse

# AniList's answers to the rating query, trimmed to its fields (2026-10-23): a finished TV anime and an unaired one.
SAMPLES = json.loads(Path(__file__).with_name("anilist_rating.fixture.json").read_text())


class AniListRatingTests(SimpleTestCase):
    def test_finished_work_reads_averages_spread_and_counts(self):
        rating = anilist_rating(SAMPLES["released"])
        self.assertEqual((rating["score"], rating["mean_score"]), ({"value": 91.0, "scale": 100}, {"value": 91.0, "scale": 100}))
        self.assertEqual([item["score"] for item in rating["distribution"]], list(range(10, 101, 10)))
        self.assertEqual(rating["distribution"][-1], {"score": 100, "count": 106581})
        self.assertEqual((rating["popularity"], rating["favourites"]), (492119, 56458))
        self.assertEqual(rating["url"], "https://anilist.co/anime/154587")

    def test_rankings_name_their_period(self):
        rankings = anilist_rating(SAMPLES["released"])["rankings"]
        self.assertIn({"rank": 1, "kind": "rated", "format": "TV", "year": None, "season": None}, rankings)
        self.assertIn({"rank": 50, "kind": "popular", "format": "TV", "year": None, "season": None}, rankings)
        self.assertIn({"rank": 1, "kind": "rated", "format": "TV", "year": 2023, "season": "FALL"}, rankings)

    def test_unaired_work_has_no_average_but_keeps_its_spread(self):
        rating = anilist_rating(SAMPLES["unreleased"])
        self.assertEqual((rating["score"], rating["mean_score"]), (None, None))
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
        self.assertEqual((rating["url"], rating["score"]), (None, None))


class ProviderRatingTests(TestCase):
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
        first = provider_rating("anilist", "154587", "anime")
        second = provider_rating("anilist", "154587", "anime")
        self.assertEqual(first, second)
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
                self.assertIsNone(provider_rating("anilist", "999999999", "anime"))
                self.assertIsNone(provider_rating("anilist", "999999999", "anime"))
                self.assertEqual(len(client.return_value.calls), 1)

    @patch("apps.providers.http_client.client")
    def test_providers_without_ratings_are_not_asked(self, client):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={"display_name": "TMDB", "enabled": True, "media_types": ["movie"]},
        )
        self.assertIsNone(provider_rating("tmdb", "603", "movie"))
        self.anilist.enabled = False
        self.anilist.save()
        self.assertIsNone(provider_rating("anilist", "154587", "anime"))
        client.assert_not_called()
