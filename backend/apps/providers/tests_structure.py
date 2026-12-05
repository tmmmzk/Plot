"""Seasons, volumes and other structure fetched from providers."""

from unittest.mock import patch

from django.core.cache import cache

from .structure import (
    fetch_anilist_structure,
    fetch_igdb_structure,
    fetch_open_library_structure,
    fetch_tmdb_season_credits,
    fetch_tmdb_structure,
)
from .test_support import AdapterTestCase, StubClient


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
