"""Exercise reading each provider's release schedule and saving it as release events."""

from datetime import UTC, date, datetime, timedelta
from unittest.mock import MagicMock, patch

import httpx

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.providers.models import CatalogSettings, MetadataCountry, MetadataLanguage, ProviderConfig

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry
from .publication import set_publication
from .release_dates import date_only_fields
from .release_events import release_name
from .release_types import ReleaseScheduleError
from .releases import (
    fetch_anilist_airing_schedules,
    latest_schedule_entries,
    refresh_stale_release_schedules,
    sync_anilist_release_events,
    sync_igdb_release_events,
    sync_metadata_release_events,
    sync_tmdb_release_events,
)


def publication_date_metadata():
    return set_publication({}, {"edition": {"published_at": {"value": "2027-09-03", "precision": "day", "basis": "reported"}}})


class ReleaseSyncTestCase(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="release-sync-user")
        self.media = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME, title="Calendar Anime", primary_provider="anilist", primary_provider_id="163793",
        )
        self.entry = TrackingEntry.objects.create(user=self.user, media=self.media, status=TrackingEntry.Status.IN_PROGRESS)


class AniListScheduleSyncTests(ReleaseSyncTestCase):
    @patch("apps.media.release_providers.anilist.fetch_anilist_airing_schedules")
    def test_sync_saves_the_schedule_and_removes_stale_future_events(self, fetch_schedules):
        now = timezone.now()
        stale = ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="9999",
            episode_number=99,
            airs_at=now + timedelta(days=10),
        )
        fetch_schedules.return_value = {
            163793: {
                "episodes": 1,
                "nodes": [
                    {"id": 1001, "episode": 1, "airingAt": int((now + timedelta(days=2)).timestamp())},
                    {"id": 1002, "episode": 2, "airingAt": int((now + timedelta(days=9)).timestamp())},
                ],
            }
        }

        result = sync_anilist_release_events([self.media])

        event = ReleaseEvent.objects.get(media=self.media)
        self.assertEqual(event.episode_number, 1)
        self.assertEqual(event.source_event_id, "1001")
        self.assertFalse(ReleaseEvent.objects.filter(id=stale.id).exists())
        self.assertEqual(result.media_count, 1)
        self.assertEqual(result.event_count, 1)
        self.assertEqual(result.removed_event_count, 1)
        self.assertTrue(ReleaseScheduleSync.objects.filter(media=self.media, source="anilist").exists())

    @patch("apps.media.release_providers.anilist.fetch_anilist_airing_schedules")
    def test_an_episode_whose_id_changed_is_kept_once(self, fetch_schedules):
        now = timezone.now()
        old = ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="old-episode-id",
            episode_number=1,
            airs_at=now + timedelta(days=2),
        )
        airing_at = now + timedelta(days=3)
        fetch_schedules.return_value = {
            163793: {
                "episodes": 1,
                "nodes": [{"id": 2001, "episode": 1, "airingAt": int(airing_at.timestamp())}],
            }
        }

        result = sync_anilist_release_events([self.media])

        events = list(ReleaseEvent.objects.filter(media=self.media))
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].source_event_id, "2001")
        self.assertEqual(events[0].episode_number, 1)
        self.assertEqual(events[0].airs_at, datetime.fromtimestamp(int(airing_at.timestamp()), tz=UTC))
        # The episode's own row took the new id, so nothing was removed.
        self.assertEqual(events[0].id, old.id)
        self.assertEqual(result.removed_event_count, 0)

    @patch("apps.media.release_providers.anilist.client")
    def test_schedule_pages_are_read_to_the_end(self, provider_client):
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={
                "display_name": "AniList",
                "enabled": True,
                "media_types": ["anime", "manga"],
                "capabilities": ["search", "details"],
            },
        )
        first_response = MagicMock()
        first_response.json.return_value = {
            "data": {
                "Page": {
                    "media": [
                        {
                            "id": 163793,
                            "episodes": 2,
                            "airingSchedule": {
                                "pageInfo": {"hasNextPage": True},
                                "nodes": [{"id": 1, "episode": 1, "airingAt": 1784708100}],
                            },
                        }
                    ]
                }
            }
        }
        second_response = MagicMock()
        second_response.json.return_value = {
            "data": {
                "Page": {
                    "media": [
                        {
                            "id": 163793,
                            "episodes": 2,
                            "airingSchedule": {
                                "pageInfo": {"hasNextPage": False},
                                "nodes": [{"id": 2, "episode": 2, "airingAt": 1785312900}],
                            },
                        }
                    ]
                }
            }
        }
        http = provider_client.return_value.__enter__.return_value
        http.post.side_effect = [first_response, second_response]

        result = fetch_anilist_airing_schedules([163793])

        self.assertEqual([node["episode"] for node in result[163793]["nodes"]], [1, 2])
        self.assertEqual(http.post.call_count, 2)
        self.assertEqual(http.post.call_args_list[1].kwargs["json"]["variables"]["airingPage"], 2)


class TmdbScheduleSyncTests(ReleaseSyncTestCase):
    @patch("apps.media.release_providers.tmdb.client")
    def test_a_movie_uses_its_local_theatrical_release(self, provider_client):
        provider, _created = ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        provider.set_credentials({"api_key": "tmdb-key"})
        provider.save()
        movie = MediaItem.objects.create(
            media_type=MediaItem.MediaType.MOVIE,
            title="Calendar Movie",
            primary_provider="tmdb",
            primary_provider_id="550",
        )
        response = MagicMock()
        response.json.return_value = {
            "release_date": "2027-02-01",
            "release_dates": {
                "results": [
                    {
                        "iso_3166_1": "KR",
                        "release_dates": [
                            {"type": 4, "release_date": "2027-03-01T00:00:00.000Z"},
                            {"type": 3, "release_date": "2027-02-12T00:00:00.000Z"},
                        ],
                    }
                ]
            },
        }
        provider_client.return_value.__enter__.return_value.get.return_value = response

        result = sync_tmdb_release_events([movie])

        event = ReleaseEvent.objects.get(media=movie)
        self.assertEqual(event.kind, ReleaseEvent.Kind.RELEASE)
        self.assertIsNone(event.episode_number)
        self.assertEqual(
            (event.label, event.release_type, event.region, event.platforms),
            ("", ReleaseEvent.ReleaseType.THEATRICAL, "KR", []),
        )
        self.assertEqual(release_name(event), "한국 극장 개봉")
        self.assertEqual(event.precision, ReleaseEvent.Precision.DATE)
        self.assertEqual(timezone.localtime(event.airs_at).date(), date(2027, 2, 12))
        self.assertEqual(result.event_count, 1)

    @patch("apps.media.release_providers.tmdb.client")
    def test_a_movie_uses_the_release_of_the_metadata_country(self, provider_client):
        CatalogSettings.objects.update_or_create(
            pk=1, defaults={"metadata_language": MetadataLanguage.ENGLISH, "metadata_country": MetadataCountry.JAPAN},
        )
        provider, _created = ProviderConfig.objects.update_or_create(
            provider_key="tmdb", defaults={"display_name": "TMDB", "enabled": True},
        )
        provider.set_credentials({"api_key": "tmdb-key"})
        provider.save()
        movie = MediaItem.objects.create(
            media_type=MediaItem.MediaType.MOVIE,
            title="Calendar Movie",
            primary_provider="tmdb",
            primary_provider_id="550",
        )
        response = MagicMock()
        response.json.return_value = {
            "release_date": "2027-02-01",
            "release_dates": {
                "results": [
                    {"iso_3166_1": "KR", "release_dates": [{"type": 3, "release_date": "2027-02-12T00:00:00.000Z"}]},
                    {"iso_3166_1": "JP", "release_dates": [{"type": 3, "release_date": "2027-03-05T00:00:00.000Z"}]},
                ]
            },
        }
        get = provider_client.return_value.__enter__.return_value.get
        get.return_value = response

        sync_tmdb_release_events([movie])

        event = ReleaseEvent.objects.get(media=movie)
        self.assertEqual(get.call_args.kwargs["params"]["language"], "en-US")
        self.assertEqual((event.release_type, event.region), (ReleaseEvent.ReleaseType.THEATRICAL, "JP"))
        self.assertEqual(timezone.localtime(event.airs_at).date(), date(2027, 3, 5))

    @patch("apps.media.release_providers.tmdb.client")
    def test_a_series_saves_the_dated_episodes_of_its_next_season(self, provider_client):
        provider, _created = ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        provider.set_credentials({"api_key": "tmdb-key"})
        provider.save()
        show = MediaItem.objects.create(
            media_type=MediaItem.MediaType.TV,
            title="Calendar Show",
            primary_provider="tmdb",
            primary_provider_id="1399",
        )
        detail_response = MagicMock()
        detail_response.json.return_value = {"next_episode_to_air": {"season_number": 3}}
        season_response = MagicMock()
        season_response.json.return_value = {
            "episodes": [
                {"id": 9001, "season_number": 3, "episode_number": 1, "name": "귀환", "air_date": "2027-04-01"},
                {"id": 9002, "season_number": 3, "episode_number": 2, "name": "두 번째 밤", "air_date": "2027-04-08"},
            ]
        }
        provider_client.return_value.__enter__.return_value.get.side_effect = [detail_response, season_response]

        result = sync_tmdb_release_events([show])

        events = list(ReleaseEvent.objects.filter(media=show).order_by("episode_number"))
        self.assertEqual([event.episode_number for event in events], [1, 2])
        self.assertTrue(all(event.season_number == 3 for event in events))
        self.assertTrue(all(event.precision == ReleaseEvent.Precision.DATE for event in events))
        self.assertEqual(result.event_count, 2)

    def two_movies_one_unavailable(self, provider_client):
        """A planned movie the provider no longer has, and another user's movie it still has."""
        self.entry.delete()
        provider, _ = ProviderConfig.objects.update_or_create(provider_key="tmdb", defaults={"display_name": "TMDB", "enabled": True})
        provider.set_credentials({"api_key": "tmdb-key"})
        provider.save()
        self.failed = MediaItem.objects.create(
            title="Unavailable movie", media_type=MediaItem.MediaType.MOVIE, primary_provider="tmdb", primary_provider_id="111",
        )
        self.healthy = MediaItem.objects.create(
            title="Available movie", media_type=MediaItem.MediaType.MOVIE, primary_provider="tmdb", primary_provider_id="222",
        )
        TrackingEntry.objects.create(user=self.user, media=self.failed, status=TrackingEntry.Status.PLANNED)
        other_user = get_user_model().objects.create_user(username="healthy-movie-user")
        TrackingEntry.objects.create(user=other_user, media=self.healthy, status=TrackingEntry.Status.PLANNED)
        self.old_time = timezone.now() - timedelta(days=2)
        self.state = ReleaseScheduleSync.objects.create(media=self.failed, source="tmdb", refreshed_at=self.old_time)
        self.requested = []

        def respond(url, **kwargs):
            self.requested.append(url)
            return httpx.Response(
                404 if url.endswith("/111") else 200,
                json={"release_date": "2027-02-01"}, request=httpx.Request("GET", url),
            )

        provider_client.return_value.__enter__.return_value.get.side_effect = respond

    @patch("apps.media.release_providers.tmdb.client")
    def test_a_failed_work_does_not_stop_the_others_or_count_as_fresh(self, provider_client):
        self.two_movies_one_unavailable(provider_client)
        event = ReleaseEvent.objects.create(
            media=self.failed, source="tmdb", source_event_id="existing-movie-release",
            kind=ReleaseEvent.Kind.RELEASE, **date_only_fields(timezone.localdate() + timedelta(days=1)),
        )

        # The failed work goes first, so stopping at the first failure would leave the other unsynced.
        with self.assertRaises(ReleaseScheduleError):
            sync_tmdb_release_events([self.failed, self.healthy])

        self.assertEqual(len(self.requested), 2)
        self.assertTrue(ReleaseEvent.objects.filter(media=self.healthy).exists())
        self.assertTrue(ReleaseScheduleSync.objects.filter(media=self.healthy).exists())
        self.assertTrue(ReleaseEvent.objects.filter(pk=event.pk).exists())
        self.state.refresh_from_db()
        self.assertEqual(self.state.refreshed_at, self.old_time)

    @patch("apps.media.release_providers.tmdb.client")
    def test_the_refresh_queue_counts_the_failure_against_the_failed_work_only(self, provider_client):
        self.two_movies_one_unavailable(provider_client)
        ReleaseScheduleSync.objects.create(media=self.healthy, source="tmdb", refreshed_at=timezone.now())

        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = refresh_stale_release_schedules(20, 120)

        self.assertEqual(self.requested, ["https://api.themoviedb.org/3/movie/111"])
        self.assertEqual((result.refreshed, result.failed), (0, 1))
        self.state.refresh_from_db()
        self.assertEqual((self.state.refreshed_at, self.state.failures), (self.old_time, 1))


class IgdbScheduleSyncTests(ReleaseSyncTestCase):
    @patch("apps.media.release_providers.igdb.client")
    def test_platforms_on_the_same_date_are_one_release(self, provider_client):
        provider, _created = ProviderConfig.objects.update_or_create(
            provider_key="igdb",
            defaults={
                "display_name": "IGDB",
                "enabled": True,
                "media_types": ["game"],
                "capabilities": ["search", "details"],
            },
        )
        provider.set_credentials({"client_id": "igdb-client", "access_token": "igdb-token"})
        provider.save()
        game = MediaItem.objects.create(
            media_type=MediaItem.MediaType.GAME,
            title="Calendar Game",
            primary_provider="igdb",
            primary_provider_id="1942",
        )
        release_at = datetime(2027, 6, 18, tzinfo=UTC)
        response = MagicMock()
        response.json.return_value = [
            {"id": 1, "game": 1942, "date": int(release_at.timestamp()), "date_format": 0, "platform": {"name": "PC"}},
            {"id": 2, "game": 1942, "date": int(release_at.timestamp()), "date_format": 0, "platform": {"name": "PlayStation 5"}},
        ]
        provider_client.return_value.__enter__.return_value.post.return_value = response

        result = sync_igdb_release_events([game])

        event = ReleaseEvent.objects.get(media=game)
        self.assertEqual(event.kind, ReleaseEvent.Kind.RELEASE)
        self.assertEqual((event.label, event.platforms), ("", ["PC", "PlayStation 5"]))
        self.assertEqual(release_name(event), "출시 · PC, PlayStation 5")
        self.assertEqual(result.event_count, 1)

    @patch("apps.media.release_providers.igdb.client")
    def test_releases_before_the_query_window_are_kept(self, provider_client):
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="igdb", defaults={"enabled": True},
        )
        provider.set_credentials({"client_id": "igdb-client", "access_token": "igdb-token"})
        provider.save()
        game = MediaItem.objects.create(
            media_type="game", title="Historical game",
            primary_provider="igdb", primary_provider_id="1942",
        )
        refreshed_at = datetime(2026, 9, 23, 15, tzinfo=UTC)
        cutoff_day = (refreshed_at - timedelta(days=370)).date()
        cutoff = int(datetime.combine(cutoff_day, datetime.min.time(), UTC).timestamp())
        http = provider_client.return_value.__enter__.return_value
        for zone in ("Asia/Seoul", "America/Los_Angeles"):
            for empty_response in (False, True):
                with self.subTest(zone=zone, empty_response=empty_response), override_settings(TIME_ZONE=zone):
                    ReleaseEvent.objects.filter(media=game).delete()
                    events = []
                    for day in (cutoff_day - timedelta(days=1), cutoff_day, cutoff_day + timedelta(days=1)):
                        events.append(ReleaseEvent.objects.create(
                            media=game, source="igdb", source_event_id=f"game:1942:{day.isoformat()}",
                            kind="release", **date_only_fields(day),
                        ))
                    http.post.return_value.json.return_value = [] if empty_response else [{
                        "id": 1, "game": 1942, "date": cutoff, "date_format": 0,
                    }]
                    with patch("apps.media.release_providers.igdb.timezone.now", return_value=refreshed_at):
                        result = sync_igdb_release_events([game])

                    self.assertIn(f"date >= {cutoff};", http.post.call_args.kwargs["content"])
                    self.assertTrue(ReleaseEvent.objects.filter(pk=events[0].pk).exists())
                    self.assertEqual(ReleaseEvent.objects.filter(pk=events[1].pk).exists(), not empty_response)
                    self.assertFalse(ReleaseEvent.objects.filter(pk=events[2].pk).exists())
                    self.assertEqual(result.removed_event_count, 2 if empty_response else 1)

    @patch("apps.media.release_providers.igdb.client")
    def test_sync_stops_at_the_page_limit_without_touching_saved_releases(self, provider_client):
        from .release_providers.igdb import IGDB_MAX_RELEASE_PAGES, IGDB_RELEASE_PAGE_SIZE

        provider, _ = ProviderConfig.objects.update_or_create(provider_key="igdb", defaults={"enabled": True})
        provider.set_credentials({"client_id": "igdb-client", "access_token": "igdb-token"})
        provider.save()
        game = MediaItem.objects.create(media_type=MediaItem.MediaType.GAME, title="출시일이 끝없는 게임", primary_provider="igdb", primary_provider_id="1")
        event = ReleaseEvent.objects.create(
            media=game, source="igdb", source_event_id="game:1:2027-01-01", kind="release",
            **date_only_fields(timezone.localdate() + timedelta(days=30)),
        )
        http = provider_client.return_value.__enter__.return_value
        http.post.return_value.json.return_value = [{"id": 1, "game": 1}] * IGDB_RELEASE_PAGE_SIZE
        with self.assertRaises(ReleaseScheduleError):
            sync_igdb_release_events([game])
        self.assertEqual(http.post.call_count, IGDB_MAX_RELEASE_PAGES)
        self.assertTrue(ReleaseEvent.objects.filter(pk=event.pk).exists())
        self.assertFalse(ReleaseScheduleSync.objects.filter(media=game).exists())


class MetadataScheduleSyncTests(ReleaseSyncTestCase):
    def test_an_exact_publication_date_is_a_release(self):
        book = MediaItem.objects.create(
            media_type=MediaItem.MediaType.BOOK,
            title="Calendar Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL1W",
            metadata=publication_date_metadata(),
        )
        TrackingEntry.objects.create(
            user=self.user,
            media=book,
            status=TrackingEntry.Status.PLANNED,
            playthrough=1,
        )

        result = sync_metadata_release_events([book])

        event = ReleaseEvent.objects.get(media=book)
        self.assertEqual((event.label, event.release_type, event.region), ("", "", ""))
        self.assertEqual(release_name(event), "출간")
        self.assertEqual(event.kind, ReleaseEvent.Kind.RELEASE)
        self.assertIn(book.id, latest_schedule_entries(self.user))
        self.assertEqual(result.event_count, 1)
