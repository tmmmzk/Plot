from datetime import UTC, date, datetime, timedelta
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.providers.models import ProviderConfig

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry
from .release_dates import _date_only_datetime
from .releases import (
    ReleaseSyncResult,
    fetch_anilist_airing_schedules,
    latest_schedule_entries,
    sync_anilist_release_events,
    sync_igdb_release_events,
    sync_metadata_release_events,
    sync_tmdb_release_events,
)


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
                metadata={"normalized": {"release_date": "2027-09-03"}},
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

        response = self.client.get(f"/api/media/library/{self.entry.id}")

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

        for status in ("NOT_YET_RELEASED", "Planned", "In Production", "UPCOMING", "PILOT"):
            with self.subTest(status=status):
                self.media.metadata = {"raw": {"status": status}}
                self.media.save(update_fields=["metadata"])
                response = self.client.get(f"/api/media/library/{self.entry.id}")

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
            self.assertEqual(by_id[self.entry.id]["next_release"]["episode_number"], 5)
            self.assertEqual(by_id[planned.id]["next_release"]["episode_number"], 5)
            self.assertIsNone(by_id[paused.id]["next_release"])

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
        from .release_types import ReleaseScheduleError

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
            kind=ReleaseEvent.Kind.RELEASE, precision=ReleaseEvent.Precision.DATE,
            airs_at=timezone.now() + timedelta(days=1),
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
        with self.assertRaises(ReleaseScheduleError):
            refresh_stale_release_schedules()
        self.assertEqual(requested, ["https://api.themoviedb.org/3/movie/111"])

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
                            kind="release", precision="date", airs_at=_date_only_datetime(day),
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
            metadata={"normalized": {"release_date": "2027-09-03"}},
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
                metadata={"normalized": {"release_date": "2027-09-03"}},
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

        response = self.client.get("/api/media/calendar?start=2026-07-01&end=2026-08-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertFalse(payload["stale"])
        self.assertEqual(payload["eligible_media_count"], 1)
        self.assertEqual(payload["events"][0]["id"], event.id)
        self.assertEqual(payload["events"][0]["entry_id"], self.entry.id)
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

        response = self.client.get("/api/media/calendar?start=2026-07-01&end=2026-08-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        events = [item for item in payload["events"] if item["media_id"] == self.media.id]
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["id"], latest_event.id)
        self.assertNotEqual(events[0]["id"], old_event.id)

    @patch("apps.media.releases.refresh_release_events_for_user")
    def test_calendar_refresh_api_returns_sync_summary(self, refresh):
        refreshed_at = timezone.now()
        refresh.return_value = ReleaseSyncResult(
            media_count=1,
            event_count=12,
            removed_event_count=2,
            refreshed_at=refreshed_at,
        )
        self.client.force_login(self.user)

        response = self.client.post("/api/media/calendar/refresh")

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

    def test_release_events_matches_calendar_and_excludes_untracked_media(self):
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
        legacy = self.client.get("/api/media/calendar", params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), legacy.json())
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

    def refresh(self):
        from .releases import refresh_stale_release_schedules
        return refresh_stale_release_schedules()

    @patch("apps.media.release_providers.anilist.fetch_anilist_airing_schedules")
    def test_refresh_without_calendar_or_notifications_saves_schedule_once(self, fetch):
        other = get_user_model().objects.create_user(username="another-schedule-user")
        TrackingEntry.objects.create(user=other, media=self.media, status=TrackingEntry.Status.IN_PROGRESS)
        fetch.return_value = {123: {"episodes": 12, "nodes": [
            {"id": 999, "episode": 1, "airingAt": int((timezone.now() + timedelta(days=1)).timestamp())}
        ]}}
        first = self.refresh()
        second = self.refresh()
        self.assertEqual(first.media_count, 1)
        self.assertEqual(second.media_count, 0)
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
        from .release_types import ReleaseScheduleError
        sync.side_effect = ReleaseScheduleError("provider unavailable")
        event = ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="existing", episode_number=1,
            airs_at=timezone.now() + timedelta(days=1),
        )
        previous = timezone.now() - timedelta(days=2)
        state = ReleaseScheduleSync.objects.create(media=self.media, source="anilist", refreshed_at=previous)
        book = MediaItem.objects.create(
            title="Book", media_type=MediaItem.MediaType.BOOK, primary_provider="open-library",
            primary_provider_id="book", metadata={"normalized": {"release_date": "2027-09-03"}},
        )
        TrackingEntry.objects.create(user=self.user, media=book, status=TrackingEntry.Status.PLANNED)
        with self.assertRaises(ReleaseScheduleError):
            self.refresh()
        self.assertTrue(ReleaseEvent.objects.filter(pk=event.pk).exists())
        state.refresh_from_db()
        self.assertEqual(state.refreshed_at, previous)
        self.assertTrue(ReleaseEvent.objects.filter(media=book).exists())
        self.assertTrue(ReleaseScheduleSync.objects.filter(media=book).exists())
