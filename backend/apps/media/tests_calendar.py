from datetime import UTC, date, datetime, timedelta
from unittest.mock import MagicMock, patch

import httpx

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.providers.models import ProviderConfig

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry
from .release_dates import date_only_fields
from .publication import set_publication
from .release_types import ReleaseScheduleError
from .releases import (
    ReleaseSyncResult,
    ScheduleRefreshResult,
    fetch_anilist_airing_schedules,
    latest_schedule_entries,
    sync_anilist_release_events,
    sync_igdb_release_events,
    sync_metadata_release_events,
    sync_tmdb_release_events,
)


def publication_date_metadata():
    return set_publication({}, {"edition": {"published_at": {"value": "2027-09-03", "precision": "day", "basis": "reported"}}})


class ReleaseCalendarTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="calendar-user",
            email="calendar@example.com",
            password="test-password",
        )
        self.media = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME,
            title="Calendar Anime",
            primary_provider="anilist",
            primary_provider_id="163793",
        )
        self.entry = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.IN_PROGRESS,
            playthrough=1,
        )

    def test_latest_schedule_entries_respects_latest_playthrough_status(self):
        paused = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PAUSED,
            playthrough=2,
        )
        self.assertEqual(latest_schedule_entries(self.user), {})

        paused.status = TrackingEntry.Status.PLANNED
        paused.save(update_fields=["status", "updated_at"])
        self.assertEqual(latest_schedule_entries(self.user)[self.media.id].id, paused.id)

    def test_latest_schedule_entries_reads_metadata_without_per_work_queries(self):
        expected_ids = {self.media.id}
        for index in range(3):
            media = MediaItem.objects.create(
                media_type=MediaItem.MediaType.BOOK,
                title=f"Calendar Book {index}",
                primary_provider="open-library",
                primary_provider_id=f"/works/OL{index}W",
                metadata=publication_date_metadata(),
            )
            TrackingEntry.objects.create(
                user=self.user,
                media=media,
                status=TrackingEntry.Status.PLANNED,
            )
            expected_ids.add(media.id)

        with self.assertNumQueries(1):
            entries = latest_schedule_entries(self.user)
            self.assertEqual(set(entries), expected_ids)

        self.assertIn("notes", entries[self.media.id].get_deferred_fields())

    @patch("apps.media.release_providers.anilist.fetch_anilist_airing_schedules")
    def test_sync_saves_valid_schedule_and_removes_stale_future_events(self, fetch_schedules):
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
    def test_anilist_sync_reconciles_provider_id_changes(self, fetch_schedules):
        now = timezone.now()
        ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="old-episode-id",
            episode_number=1,
            airs_at=now + timedelta(days=2),
        )
        ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="another-old-episode-id",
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
        self.assertEqual(result.removed_event_count, 1)

    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_library_detail_includes_next_release_for_airing_anime(self, enrich_detail):
        self.media.metadata = {"raw": {"status": "RELEASING"}}
        self.media.save(update_fields=["metadata"])
        airing_at = timezone.now() + timedelta(days=2)
        ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="next-episode",
            episode_number=4,
            airs_at=airing_at,
        )
        self.client.force_login(self.user)

        response = self.client.get(f"/api/media/items/{self.media.id}")

        self.assertEqual(response.status_code, 200)
        next_release = response.json()["next_release"]
        self.assertEqual(next_release["episode_number"], 4)
        self.assertEqual(next_release["precision"], "datetime")
        enrich_detail.assert_called_once()

    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_library_detail_includes_first_release_for_upcoming_anime(self, enrich_detail):
        airing_at = timezone.now() + timedelta(days=10)
        ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="first-episode",
            episode_number=1,
            airs_at=airing_at,
        )
        self.client.force_login(self.user)

        for status in ("NOT_YET_RELEASED", "Planned", "In Production", "Post Production", "PILOT"):
            with self.subTest(status=status):
                self.media.metadata = {"raw": {"status": status}}
                self.media.save(update_fields=["metadata"])
                response = self.client.get(f"/api/media/items/{self.media.id}")

                self.assertEqual(response.status_code, 200)
                next_release = response.json()["next_release"]
                self.assertEqual(next_release["episode_number"], 1)
                self.assertEqual(next_release["precision"], "datetime")

    def test_library_summaries_include_next_release_for_active_and_planned_entries(self):
        self.media.metadata = {"raw": {"status": "RELEASING"}}
        self.media.save(update_fields=["metadata"])
        planned = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PLANNED,
            playthrough=2,
        )
        paused = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PAUSED,
            playthrough=3,
        )
        ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="summary-next-episode",
            episode_number=5,
            airs_at=timezone.now() + timedelta(days=2),
        )
        self.client.force_login(self.user)

        for path in ("/api/media/library", "/api/bootstrap"):
            response = self.client.get(path)

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            items = payload if isinstance(payload, list) else payload["library"]
            by_id = {item["id"]: item for item in items}
            # The next episode is the work's; the screen shows it only on records waiting for it.
            self.assertEqual(by_id[self.entry.id]["item"]["next_release"]["episode_number"], 5)
            self.assertEqual(by_id[planned.id]["item"]["next_release"]["episode_number"], 5)
            self.assertEqual(by_id[paused.id]["status"], "paused")

    @override_settings(TIME_ZONE="Asia/Seoul")
    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_date_only_episode_stays_next_for_the_whole_of_its_day(self, enrich_detail):
        self.media.metadata = {"raw": {"status": "RELEASING"}}
        self.media.save(update_fields=["metadata"])
        schedule = [
            (6, date_only_fields(date(2026, 9, 29))),
            (7, {"airs_at": datetime(2026, 9, 30, 12, 0, tzinfo=UTC)}),
            (8, date_only_fields(date(2026, 9, 30))),
            (9, date_only_fields(date(2026, 10, 7))),
        ]
        for number, fields in schedule:
            ReleaseEvent.objects.create(
                media=self.media, source="tmdb", source_event_id=f"episode-{number}", episode_number=number, **fields,
            )
        self.client.force_login(self.user)

        # 22:00 in Seoul on the 30th: episode 7 has aired, but episode 8 airs today and is still next.
        with patch("django.utils.timezone.now", return_value=datetime(2026, 9, 30, 13, 0, tzinfo=UTC)):
            detail = self.client.get(f"/api/media/items/{self.media.id}").json()["next_release"]
            library = self.client.get("/api/media/library").json()
        summary = next(item for item in library if item["id"] == self.entry.id)["item"]["next_release"]
        for next_release in (detail, summary):
            self.assertEqual(
                (next_release["episode_number"], next_release["precision"], next_release["release_date"]),
                (8, "date", "2026-09-30"),
            )

    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_date_only_episode_keeps_its_day_after_the_server_time_zone_changes(self, enrich_detail):
        self.media.metadata = {"raw": {"status": "RELEASING"}}
        self.media.save(update_fields=["metadata"])
        # Saved in Kiritimati (UTC+14); in Honolulu (UTC-10) the stored time reads 09:00 on the 27th.
        with override_settings(TIME_ZONE="Pacific/Kiritimati"):
            ReleaseEvent.objects.create(
                media=self.media, source="tmdb", source_event_id="moved-zone", episode_number=8,
                **date_only_fields(date(2028, 2, 28)),
            )
        self.client.force_login(self.user)

        # 22:00 on the 28th in Honolulu: the episode airs today there too.
        with (
            override_settings(TIME_ZONE="Pacific/Honolulu"),
            patch("django.utils.timezone.now", return_value=datetime(2028, 2, 29, 8, 0, tzinfo=UTC)),
        ):
            detail = self.client.get(f"/api/media/items/{self.media.id}").json()["next_release"]
            library = self.client.get("/api/media/library").json()
        summary = next(item for item in library if item["id"] == self.entry.id)["item"]["next_release"]
        for next_release in (detail, summary):
            self.assertEqual((next_release["episode_number"], next_release["release_date"]), (8, "2028-02-28"))

    @patch("apps.media.release_providers.anilist.client")
    def test_fetch_anilist_schedule_reads_nested_pages(self, provider_client):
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

    @patch("apps.media.release_providers.tmdb.client")
    def test_tmdb_movie_sync_uses_local_theatrical_release(self, provider_client):
        provider, _created = ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
                "settings": {"locale": "ko-KR"},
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
        self.assertEqual(event.label, "한국 극장 개봉")
        self.assertEqual(event.precision, ReleaseEvent.Precision.DATE)
        self.assertEqual(timezone.localtime(event.airs_at).date(), date(2027, 2, 12))
        self.assertEqual(result.event_count, 1)

    @patch("apps.media.release_providers.tmdb.client")
    def test_tmdb_failure_does_not_block_other_users_or_mark_failed_work_fresh(self, provider_client):
        import httpx
        from .releases import refresh_stale_release_schedules

        self.entry.delete()
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="tmdb", defaults={"display_name": "TMDB", "enabled": True},
        )
        provider.set_credentials({"api_key": "tmdb-key"})
        provider.save()
        failed = MediaItem.objects.create(
            title="Unavailable movie", media_type=MediaItem.MediaType.MOVIE,
            primary_provider="tmdb", primary_provider_id="111",
        )
        healthy = MediaItem.objects.create(
            title="Available movie", media_type=MediaItem.MediaType.MOVIE,
            primary_provider="tmdb", primary_provider_id="222",
        )
        other_user = get_user_model().objects.create_user(username="healthy-movie-user")
        TrackingEntry.objects.create(user=self.user, media=failed, status=TrackingEntry.Status.PLANNED)
        TrackingEntry.objects.create(user=other_user, media=healthy, status=TrackingEntry.Status.PLANNED)
        old_time = timezone.now() - timedelta(days=2)
        state = ReleaseScheduleSync.objects.create(media=failed, source="tmdb", refreshed_at=old_time)
        event = ReleaseEvent.objects.create(
            media=failed, source="tmdb", source_event_id="existing-movie-release",
            kind=ReleaseEvent.Kind.RELEASE, **date_only_fields(timezone.localdate() + timedelta(days=1)),
        )
        requested = []

        def respond(url, **kwargs):
            requested.append(url)
            return httpx.Response(
                404 if url.endswith("/111") else 200,
                json={"release_date": "2027-02-01"}, request=httpx.Request("GET", url),
            )

        provider_client.return_value.__enter__.return_value.get.side_effect = respond
        # Force the failed work first so the old early-exit behavior cannot pass.
        with self.assertRaises(ReleaseScheduleError):
            sync_tmdb_release_events([failed, healthy])
        self.assertEqual(len(requested), 2)
        self.assertTrue(ReleaseEvent.objects.filter(media=healthy).exists())
        self.assertTrue(ReleaseScheduleSync.objects.filter(media=healthy).exists())
        event.refresh_from_db()
        state.refresh_from_db()
        self.assertEqual(state.refreshed_at, old_time)

        requested.clear()
        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = refresh_stale_release_schedules(20, 120)
        self.assertEqual(requested, ["https://api.themoviedb.org/3/movie/111"])
        self.assertEqual((result.refreshed, result.failed), (0, 1))
        state.refresh_from_db()
        self.assertEqual(state.refreshed_at, old_time)
        self.assertEqual(state.failures, 1)

    @patch("apps.media.release_providers.tmdb.client")
    def test_tmdb_tv_sync_saves_dated_season_episodes(self, provider_client):
        provider, _created = ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
                "settings": {"locale": "ko-KR"},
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

    @patch("apps.media.release_providers.igdb.client")
    def test_igdb_sync_groups_platforms_on_the_same_release_date(self, provider_client):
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
        self.assertIn("PC", event.label)
        self.assertIn("PlayStation 5", event.label)
        self.assertEqual(result.event_count, 1)

    @patch("apps.media.release_providers.igdb.client")
    def test_igdb_sync_preserves_events_before_query_window(self, provider_client):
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

    def test_exact_metadata_release_date_is_schedulable(self):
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
        self.assertEqual(event.label, "출간")
        self.assertEqual(event.kind, ReleaseEvent.Kind.RELEASE)
        self.assertIn(book.id, latest_schedule_entries(self.user))
        self.assertEqual(result.event_count, 1)

    def test_comic_and_boardgame_metadata_dates_are_not_schedulable(self):
        for media_type in (MediaItem.MediaType.COMIC, MediaItem.MediaType.BOARDGAME):
            item = MediaItem.objects.create(
                media_type=media_type,
                title=f"Unsupported {media_type}",
                primary_provider="metadata-provider",
                primary_provider_id=f"{media_type}-1",
                metadata=publication_date_metadata(),
            )
            TrackingEntry.objects.create(
                user=self.user,
                media=item,
                status=TrackingEntry.Status.PLANNED,
                playthrough=1,
            )

        result = sync_metadata_release_events(
            list(MediaItem.objects.filter(media_type__in=[MediaItem.MediaType.COMIC, MediaItem.MediaType.BOARDGAME]))
        )

        self.assertEqual(result.media_count, 0)
        self.assertFalse(ReleaseEvent.objects.filter(media__media_type__in=["comic", "boardgame"]).exists())
        self.assertNotIn(
            "comic",
            {entry.media.media_type for entry in latest_schedule_entries(self.user).values()},
        )
        self.assertNotIn(
            "boardgame",
            {entry.media.media_type for entry in latest_schedule_entries(self.user).values()},
        )

    @override_settings(PLOT_RELEASE_SCHEDULE_REFRESH_SECONDS=86_400)
    def test_calendar_api_returns_user_events_and_freshness(self):
        airs_at = datetime(2026, 7, 22, 12, 30, tzinfo=UTC)
        event = ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="415969",
            episode_number=11,
            airs_at=airs_at,
        )
        ReleaseScheduleSync.objects.create(
            media=self.media,
            source="anilist",
            refreshed_at=timezone.now(),
        )
        self.client.force_login(self.user)

        response = self.client.get("/api/media/release-events?start=2026-07-01&end=2026-08-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertFalse(payload["stale"])
        self.assertEqual(payload["eligible_media_count"], 1)
        self.assertEqual(payload["events"][0]["id"], event.id)
        # The event names its work by summary, and the provider whose schedule gave it.
        self.assertEqual((payload["events"][0]["item"]["id"], payload["events"][0]["item"]["slug"]), (self.media.id, self.media.slug))
        self.assertEqual(payload["events"][0]["provider"], "anilist")
        self.assertNotIn("entry_id", payload["events"][0])
        self.assertEqual(payload["events"][0]["kind"], "episode")
        self.assertEqual(payload["events"][0]["episode_number"], 11)

    def test_calendar_api_deduplicates_episode_rows(self):
        old_event = ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="old-episode-id",
            episode_number=1,
            airs_at=datetime(2026, 7, 22, 12, 30, tzinfo=UTC),
        )
        latest_event = ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="latest-episode-id",
            episode_number=1,
            airs_at=datetime(2026, 7, 22, 13, 30, tzinfo=UTC),
        )
        ReleaseScheduleSync.objects.create(
            media=self.media,
            source="anilist",
            refreshed_at=timezone.now(),
        )
        self.client.force_login(self.user)

        response = self.client.get("/api/media/release-events?start=2026-07-01&end=2026-08-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        events = [item for item in payload["events"] if item["item"]["id"] == self.media.id]
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["id"], latest_event.id)
        self.assertNotEqual(events[0]["id"], old_event.id)

    @patch("apps.media.releases.refresh_release_events_for_user")
    def test_release_schedules_refresh_returns_sync_summary(self, refresh):
        refreshed_at = timezone.now()
        refresh.return_value = ReleaseSyncResult(
            media_count=1,
            event_count=12,
            removed_event_count=2,
            refreshed_at=refreshed_at,
        )
        self.client.force_login(self.user)

        response = self.client.post("/api/media/release-schedules/refresh")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["media_count"], 1)
        self.assertEqual(payload["event_count"], 12)
        self.assertEqual(payload["removed_event_count"], 2)
        serialized = datetime.fromisoformat(payload["refreshed_at"].replace("Z", "+00:00"))
        self.assertLess(abs((serialized - refreshed_at).total_seconds()), 0.001)

    def test_release_events_requires_authentication(self):
        response = self.client.get("/api/media/release-events?start=2026-07-01&end=2026-08-01")
        self.assertEqual(response.status_code, 401)
        response = self.client.post("/api/media/release-schedules/refresh")
        self.assertEqual(response.status_code, 401)

    def test_release_events_validates_range(self):
        self.client.force_login(self.user)
        for start, end in [("2026-07-01", "2026-07-01"), ("2026-08-01", "2026-07-01"),
                           ("2026-01-01", "2028-01-01")]:
            with self.subTest(start=start, end=end):
                response = self.client.get("/api/media/release-events", {"start": start, "end": end})
                self.assertEqual(response.status_code, 400)

    def test_release_events_exclude_untracked_media(self):
        event = ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="shared-feed",
            episode_number=1, airs_at=datetime(2026, 7, 22, 12, 30, tzinfo=UTC),
        )
        other_media = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME, title="Other user's anime",
            primary_provider="anilist", primary_provider_id="999",
        )
        other_user = get_user_model().objects.create_user(username="other-schedule-user")
        TrackingEntry.objects.create(
            user=other_user, media=other_media, status=TrackingEntry.Status.IN_PROGRESS,
        )
        ReleaseEvent.objects.create(
            media=other_media, source="anilist", source_event_id="private-feed",
            episode_number=1, airs_at=event.airs_at,
        )
        self.client.force_login(self.user)
        params = {"start": "2026-07-01", "end": "2026-08-01"}
        response = self.client.get("/api/media/release-events", params)
        self.assertEqual(response.status_code, 200)
        # The old alias of this feed is gone with its old shape.
        self.assertEqual(self.client.get("/api/media/calendar", params).status_code, 404)
        self.assertEqual([row["id"] for row in response.json()["events"]], [event.id])

    @patch("apps.media.releases.refresh_release_events_for_user")
    def test_release_schedules_refresh_uses_current_user(self, refresh):
        refresh.return_value = ReleaseSyncResult(1, 12, 2, timezone.now())
        self.client.force_login(self.user)
        response = self.client.post("/api/media/release-schedules/refresh")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["event_count"], 12)
        refresh.assert_called_once_with(self.user)


class SharedScheduleRefreshTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="schedule-user")
        self.media = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME, title="Shared anime",
            primary_provider="anilist", primary_provider_id="123",
        )
        self.entry = TrackingEntry.objects.create(
            user=self.user, media=self.media, status=TrackingEntry.Status.PLANNED,
        )
        ProviderConfig.objects.update_or_create(provider_key="anilist", defaults={"enabled": True})

    def refresh(self):
        from .releases import refresh_stale_release_schedules
        return refresh_stale_release_schedules(20, 120)

    @patch("apps.media.release_providers.anilist.fetch_anilist_airing_schedules")
    def test_refresh_without_calendar_or_notifications_saves_schedule_once(self, fetch):
        other = get_user_model().objects.create_user(username="another-schedule-user")
        TrackingEntry.objects.create(user=other, media=self.media, status=TrackingEntry.Status.IN_PROGRESS)
        fetch.return_value = {123: {"episodes": 12, "nodes": [
            {"id": 999, "episode": 1, "airingAt": int((timezone.now() + timedelta(days=1)).timestamp())}
        ]}}
        first = self.refresh()
        second = self.refresh()
        self.assertEqual(first.refreshed, 1)
        self.assertEqual(second.refreshed, 0)
        self.assertEqual(ReleaseEvent.objects.get(media=self.media).episode_number, 1)
        fetch.assert_called_once_with([123])

    @patch("apps.media.releases.sync_anilist_release_events")
    def test_only_stale_works_are_sent_to_provider(self, sync):
        fresh = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME, title="Fresh anime",
            primary_provider="anilist", primary_provider_id="456",
        )
        TrackingEntry.objects.create(user=self.user, media=fresh, status=TrackingEntry.Status.IN_PROGRESS)
        ReleaseScheduleSync.objects.create(media=fresh, source="anilist", refreshed_at=timezone.now())
        ReleaseScheduleSync.objects.create(
            media=self.media, source="anilist", refreshed_at=timezone.now() - timedelta(days=2),
        )
        sync.return_value = ReleaseSyncResult(1, 0, 0, timezone.now())
        self.refresh()
        self.assertEqual([item.id for item in sync.call_args.args[0]], [self.media.id])

    @patch("apps.media.releases.sync_anilist_release_events")
    def test_sync_for_old_source_does_not_make_current_source_fresh(self, sync):
        ReleaseScheduleSync.objects.create(media=self.media, source="metadata", refreshed_at=timezone.now())
        sync.return_value = ReleaseSyncResult(1, 0, 0, timezone.now())
        self.refresh()
        sync.assert_called_once()

    def test_latest_tracking_and_active_user_determine_eligibility(self):
        for status in (TrackingEntry.Status.PAUSED, TrackingEntry.Status.DROPPED):
            with self.subTest(status=status):
                latest = TrackingEntry.objects.create(
                    user=self.user, media=self.media, status=status, playthrough=2,
                )
                self.assertEqual(latest_schedule_entries(), {})
                latest.delete()
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])
        self.assertEqual(latest_schedule_entries(), {})

    def test_other_active_user_keeps_shared_work_eligible(self):
        self.entry.status = TrackingEntry.Status.DROPPED
        self.entry.save(update_fields=["status"])
        other = get_user_model().objects.create_user(username="active-schedule-user")
        other_entry = TrackingEntry.objects.create(
            user=other, media=self.media, status=TrackingEntry.Status.IN_PROGRESS,
        )
        self.assertEqual(latest_schedule_entries()[self.media.id].id, other_entry.id)
        self.assertEqual(latest_schedule_entries(self.user), {})

    def test_season_only_and_unsupported_tracking_are_excluded(self):
        self.entry.season_number = 1
        self.entry.save(update_fields=["season_number"])
        self.assertEqual(latest_schedule_entries(), {})
        self.entry.season_number = None
        self.entry.save(update_fields=["season_number"])
        self.media.primary_provider = "open-library"
        self.media.media_type = MediaItem.MediaType.BOOK
        self.media.save(update_fields=["primary_provider", "media_type"])
        self.assertEqual(latest_schedule_entries(), {})

    @patch("apps.media.releases.sync_anilist_release_events")
    def test_failure_preserves_events_and_other_sources_still_refresh(self, sync):
        sync.side_effect = ReleaseScheduleError("provider unavailable")
        event = ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="existing", episode_number=1,
            airs_at=timezone.now() + timedelta(days=1),
        )
        previous = timezone.now() - timedelta(days=2)
        state = ReleaseScheduleSync.objects.create(media=self.media, source="anilist", refreshed_at=previous)
        book = MediaItem.objects.create(
            title="Book", media_type=MediaItem.MediaType.BOOK, primary_provider="open-library",
            primary_provider_id="book", metadata=publication_date_metadata(),
        )
        TrackingEntry.objects.create(user=self.user, media=book, status=TrackingEntry.Status.PLANNED)
        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = self.refresh()
        self.assertEqual((result.refreshed, result.failed), (1, 1))
        self.assertTrue(ReleaseEvent.objects.filter(pk=event.pk).exists())
        state.refresh_from_db()
        self.assertEqual(state.refreshed_at, previous)
        self.assertTrue(ReleaseEvent.objects.filter(media=book).exists())
        self.assertTrue(ReleaseScheduleSync.objects.filter(media=book).exists())


class ScheduleRefreshLimitTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="schedule-limit-user")

    def track(self, media_type, title, provider, provider_id, *, refreshed_days_ago=None, **fields):
        media = MediaItem.objects.create(
            media_type=media_type, title=title, primary_provider=provider, primary_provider_id=provider_id,
            **fields,
        )
        TrackingEntry.objects.create(user=self.user, media=media, status=TrackingEntry.Status.PLANNED)
        if refreshed_days_ago is not None:
            ReleaseScheduleSync.objects.create(
                media=media, source=provider, refreshed_at=timezone.now() - timedelta(days=refreshed_days_ago),
            )
        return media

    def book(self, title, **kwargs):
        # A book with an exact date is refreshed from its own metadata, without a provider request.
        return self.track(
            MediaItem.MediaType.BOOK, title, "open-library", f"/works/{title}",
            metadata=publication_date_metadata(), **kwargs,
        )

    def movie(self, title, provider_id):
        return self.track(MediaItem.MediaType.MOVIE, title, "tmdb", provider_id)

    def tmdb(self, credentials):
        provider, _ = ProviderConfig.objects.update_or_create(provider_key="tmdb", defaults={"enabled": True})
        provider.set_credentials(credentials)
        provider.save()

    def refresh(self, limit=20, time_budget=120, clock=None):
        from .releases import refresh_stale_release_schedules
        return refresh_stale_release_schedules(limit, time_budget, **({"clock": clock} if clock else {}))

    def refreshed(self, *media):
        return [
            ReleaseScheduleSync.objects.filter(media=item, refreshed_at__gte=timezone.now() - timedelta(minutes=1)).exists()
            for item in media
        ]

    def test_never_refreshed_then_oldest_schedules_go_first_up_to_the_limit(self):
        two_days = self.book("이틀 지난 책", refreshed_days_ago=2)
        three_days = self.book("사흘 지난 책", refreshed_days_ago=3)
        new = self.book("처음 담은 책")
        result = self.refresh(limit=2)
        self.assertEqual(result, ScheduleRefreshResult(refreshed=2, deferred=1))
        self.assertEqual(self.refreshed(new, three_days, two_days), [True, True, False])

    def test_time_budget_stops_new_groups_but_lets_a_running_group_finish(self):
        books = [self.book(f"기다리는 책 {index}") for index in range(7)]
        # Start, the check before the first group, then the check before the second after the budget ran out.
        clock = iter([0, 0, 500]).__next__
        result = self.refresh(clock=clock)
        self.assertEqual(result, ScheduleRefreshResult(refreshed=5, deferred=2))
        self.assertEqual(self.refreshed(*books).count(True), 5)

    @patch("apps.media.release_providers.tmdb.client")
    def test_provider_without_credentials_does_not_hold_the_front_of_the_queue(self, provider_client):
        self.tmdb({})
        movies = [self.movie(f"인증 없는 영화 {index}", str(index + 1)) for index in range(4)]
        books = [self.book(f"뒤에 있는 책 {index}", refreshed_days_ago=2) for index in range(2)]
        result = self.refresh(limit=3)
        self.assertEqual(result, ScheduleRefreshResult(refreshed=2, blocked=4))
        self.assertEqual(self.refreshed(*books), [True, True])
        provider_client.assert_not_called()
        # A provider problem is not the works' failure, so none of them waits for a retry.
        self.assertFalse(ReleaseScheduleSync.objects.filter(media__in=movies).exists())

    @patch("apps.media.release_providers.tmdb.client")
    def test_switched_off_provider_is_left_out_without_requests_or_reports(self, provider_client):
        ProviderConfig.objects.filter(provider_key="tmdb").update(enabled=False)
        self.movie("꺼둔 제공처의 영화", "1")
        self.assertEqual(self.refresh(), ScheduleRefreshResult())
        provider_client.assert_not_called()
        self.assertFalse(ReleaseScheduleSync.objects.exists())

    @patch("apps.media.release_providers.tmdb.client")
    def test_rejected_tmdb_credentials_stop_the_remaining_requests(self, provider_client):
        self.tmdb({"api_key": "expired-key"})
        for index in range(3):
            self.movie(f"거절된 영화 {index}", str(index + 1))
        http = provider_client.return_value.__enter__.return_value
        http.get.side_effect = lambda url, **kwargs: httpx.Response(401, request=httpx.Request("GET", url))
        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = self.refresh()
        self.assertEqual(result, ScheduleRefreshResult(blocked=3))
        self.assertEqual(http.get.call_count, 1)
        self.assertFalse(ReleaseScheduleSync.objects.exists())

    @patch("apps.media.release_providers.tmdb.client")
    def test_rejected_tmdb_season_request_blocks_the_provider(self, provider_client):
        self.tmdb({"api_key": "expired-key"})
        for index in range(2):
            self.track(MediaItem.MediaType.TV, f"시즌에서 거절된 드라마 {index}", "tmdb", str(index + 1))

        def respond(url, **kwargs):
            if "/season/" in url:
                return httpx.Response(401, request=httpx.Request("GET", url))
            return httpx.Response(
                200, json={"next_episode_to_air": {"season_number": 1}}, request=httpx.Request("GET", url),
            )

        http = provider_client.return_value.__enter__.return_value
        http.get.side_effect = respond
        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = self.refresh()
        self.assertEqual(result, ScheduleRefreshResult(blocked=2))
        self.assertEqual(http.get.call_count, 2)
        self.assertFalse(ReleaseScheduleSync.objects.exists())

    @patch("apps.media.release_providers.tmdb.client")
    def test_work_that_failed_before_the_credentials_were_rejected_still_waits_for_a_retry(self, provider_client):
        self.tmdb({"api_key": "expired-key"})
        missing = self.movie("사라진 영화", "1")
        for index in range(2):
            self.movie(f"거절된 영화 {index}", str(index + 2))
        http = provider_client.return_value.__enter__.return_value
        http.get.side_effect = lambda url, **kwargs: httpx.Response(
            404 if url.endswith("/1") else 401, request=httpx.Request("GET", url),
        )
        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = self.refresh()
        self.assertEqual(result, ScheduleRefreshResult(failed=1, blocked=2))
        self.assertEqual(list(ReleaseScheduleSync.objects.values_list("media_id", "failures")), [(missing.id, 1)])

    @patch("apps.media.release_providers.igdb.client")
    def test_rejected_igdb_token_blocks_the_provider(self, provider_client):
        provider, _ = ProviderConfig.objects.update_or_create(provider_key="igdb", defaults={"enabled": True})
        provider.set_credentials({"client_id": "igdb-client", "access_token": "expired-token"})
        provider.save()
        for index in range(6):
            self.track(MediaItem.MediaType.GAME, f"토큰이 만료된 게임 {index}", "igdb", str(index + 1))
        http = provider_client.return_value.__enter__.return_value
        http.post.side_effect = lambda url, **kwargs: httpx.Response(401, request=httpx.Request("POST", url))
        with self.assertLogs("apps.media.releases", level="WARNING"):
            result = self.refresh()
        self.assertEqual(result, ScheduleRefreshResult(blocked=6))
        self.assertEqual(http.post.call_count, 1)
        self.assertFalse(ReleaseScheduleSync.objects.exists())

    @patch("apps.media.release_providers.anilist.fetch_anilist_airing_schedules")
    def test_failed_work_waits_for_a_growing_retry_and_success_resets_it(self, fetch):
        ProviderConfig.objects.update_or_create(provider_key="anilist", defaults={"enabled": True})
        anime = self.track(MediaItem.MediaType.ANIME, "불러오지 못한 애니", "anilist", "7")
        book = self.book("뒤에 있는 책", refreshed_days_ago=2)
        fetch.side_effect = ReleaseScheduleError("AniList 일정을 불러오지 못했습니다")
        with self.assertLogs("apps.media.releases", level="WARNING"):
            self.assertEqual(self.refresh(limit=1), ScheduleRefreshResult(failed=1, deferred=1))
        state = ReleaseScheduleSync.objects.get(media=anime)
        self.assertIsNone(state.refreshed_at)
        self.assertEqual(state.failures, 1)
        self.assertAlmostEqual(state.retry_at - timezone.now(), timedelta(minutes=5), delta=timedelta(seconds=30))

        # While it waits, the next work takes its place.
        self.assertEqual(self.refresh(limit=1), ScheduleRefreshResult(refreshed=1))
        self.assertEqual(self.refreshed(book), [True])

        ReleaseScheduleSync.objects.filter(pk=state.pk).update(retry_at=timezone.now())
        with self.assertLogs("apps.media.releases", level="WARNING"):
            self.refresh()
        state.refresh_from_db()
        self.assertEqual(state.failures, 2)
        self.assertAlmostEqual(state.retry_at - timezone.now(), timedelta(minutes=10), delta=timedelta(seconds=30))

        ReleaseScheduleSync.objects.filter(pk=state.pk).update(retry_at=timezone.now())
        fetch.side_effect = None
        fetch.return_value = {}
        self.assertEqual(self.refresh(), ScheduleRefreshResult(refreshed=1))
        state.refresh_from_db()
        self.assertEqual((state.failures, state.retry_at), (0, None))
        self.assertIsNotNone(state.refreshed_at)

    def test_calendar_treats_a_work_that_never_refreshed_as_stale(self):
        anime = self.track(MediaItem.MediaType.ANIME, "한 번도 못 불러온 애니", "anilist", "7")
        ReleaseScheduleSync.objects.create(
            media=anime, source="anilist", refreshed_at=None, failures=1, retry_at=timezone.now() + timedelta(minutes=5),
        )
        self.client.force_login(self.user)
        response = self.client.get("/api/media/release-events?start=2026-07-01&end=2026-08-01")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["stale"])
        self.assertIsNone(response.json()["refreshed_at"])

    @patch("apps.media.release_providers.igdb.client")
    def test_igdb_stops_at_the_page_limit_without_touching_saved_events(self, provider_client):
        from .release_providers.igdb import IGDB_MAX_RELEASE_PAGES, IGDB_RELEASE_PAGE_SIZE

        provider, _ = ProviderConfig.objects.update_or_create(provider_key="igdb", defaults={"enabled": True})
        provider.set_credentials({"client_id": "igdb-client", "access_token": "igdb-token"})
        provider.save()
        game = self.track(MediaItem.MediaType.GAME, "출시일이 끝없는 게임", "igdb", "1")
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
