import json
from datetime import UTC, date, datetime, timedelta
from itertools import count
from unittest.mock import patch

import httpx

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from plot.test_client import CatalogClient, addition_request

from apps.providers.models import ProviderConfig

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry
from .release_dates import date_only_fields
from .publication import set_publication
from .release_types import ReleaseScheduleError
from .releases import ReleaseSyncResult, ScheduleRefreshResult, latest_schedule_entries
from .serializers import next_release_payload


def publication_date_metadata():
    return set_publication({}, {"edition": {"published_at": {"value": "2027-09-03", "precision": "day", "basis": "reported"}}})


class CalendarTestCase(TestCase):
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


class ScheduleEligibilityTests(CalendarTestCase):
    def test_the_latest_playthrough_decides_whether_a_work_is_followed(self):
        dropped = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.DROPPED,
            playthrough=2,
        )
        self.assertEqual(latest_schedule_entries(self.user), {})

        dropped.status = TrackingEntry.Status.PLANNED
        dropped.save(update_fields=["status", "updated_at"])
        self.assertEqual(latest_schedule_entries(self.user)[self.media.id].id, dropped.id)

    def test_paused_work_stays_followed(self):
        paused = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PAUSED,
            playthrough=2,
        )
        self.assertEqual(latest_schedule_entries(self.user)[self.media.id].id, paused.id)

    def test_followed_works_are_read_in_one_query_without_notes(self):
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

    def test_latest_tracking_and_active_user_determine_eligibility(self):
        latest = TrackingEntry.objects.create(
            user=self.user, media=self.media, status=TrackingEntry.Status.DROPPED, playthrough=2,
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

    def test_unsupported_tracking_is_excluded(self):
        self.media.primary_provider = "open-library"
        self.media.media_type = MediaItem.MediaType.BOOK
        self.media.save(update_fields=["primary_provider", "media_type"])
        self.assertEqual(latest_schedule_entries(), {})


class NextReleaseApiTests(CalendarTestCase):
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

        # A provider status code, and TMDB's wording of one.
        for status in ("NOT_YET_RELEASED", "In Production"):
            with self.subTest(status=status):
                self.media.metadata = {"raw": {"status": status}}
                self.media.save(update_fields=["metadata"])
                response = self.client.get(f"/api/media/items/{self.media.id}")

                self.assertEqual(response.status_code, 200)
                next_release = response.json()["next_release"]
                self.assertEqual(next_release["episode_number"], 1)
                self.assertEqual(next_release["precision"], "datetime")

    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_a_finished_work_has_no_next_release(self, enrich_detail):
        self.media.metadata = {"raw": {"status": "FINISHED"}}
        self.media.save(update_fields=["metadata"])
        ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="leftover-episode", episode_number=13,
            airs_at=timezone.now() + timedelta(days=2),
        )
        self.client.force_login(self.user)

        response = self.client.get(f"/api/media/items/{self.media.id}")

        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["next_release"])

    def test_library_summaries_include_next_release_for_active_and_planned_entries(self):
        self.media.metadata = {"raw": {"status": "RELEASING"}}
        self.media.save(update_fields=["metadata"])
        paused = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PAUSED,
            playthrough=2,
        )
        planned = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PLANNED,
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
            # The latest playthrough is the card that waits for it.
            self.assertEqual(by_id[planned.id]["item"]["next_release"]["episode_number"], 5)
            self.assertIsNone(by_id[self.entry.id]["item"]["next_release"])
            self.assertIsNone(by_id[paused.id]["item"]["next_release"])

    def test_next_release_names_every_episode_released_together(self):
        self.media.metadata = {"raw": {"status": "RELEASING"}}
        self.media.save(update_fields=["metadata"])
        airs_at = timezone.now() + timedelta(days=2)
        for episode in (7, 5, 6):
            ReleaseEvent.objects.create(
                media=self.media, source="anilist", source_event_id=f"batch-{episode}", episode_number=episode, airs_at=airs_at,
            )
        ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="batch-8", episode_number=8, airs_at=airs_at + timedelta(days=7),
        )
        self.client.force_login(self.user)

        library = {item["id"]: item for item in self.client.get("/api/media/library").json()}
        expected = {"episode_number": 5, "episode_numbers": [5, 6, 7]}
        next_release = library[self.entry.id]["item"]["next_release"]
        self.assertEqual({key: next_release[key] for key in expected}, expected)
        single = next_release_payload(self.entry, "ongoing")
        self.assertEqual({key: single[key] for key in expected}, expected)

    def test_a_tv_work_gives_its_next_episode_to_one_card(self):
        works = count()

        def card(records, episode_season):
            """The record, by season and playthrough, that shows an episode of the season; none for the series."""
            media = MediaItem.objects.create(
                media_type="tv", title="Seasons", primary_provider="tmdb", primary_provider_id=f"cards-{next(works)}",
                metadata={"raw": {"status": "Returning Series"}},
            )
            series = TrackingEntry.objects.create(user=self.user, media=media, status="in_progress")
            for (number, playthrough), status in records.items():
                TrackingEntry.objects.create(
                    user=self.user, media=media, parent_entry=series, season_number=number, playthrough=playthrough, status=status,
                )
            ReleaseEvent.objects.create(
                media=media, source="tmdb", source_event_id=f"next-{media.id}", season_number=episode_season, episode_number=1,
                airs_at=timezone.now() + timedelta(days=2),
            )
            rows = self.client.get("/api/media/library").json()
            return [
                (row["scope"]["season_number"], row["scope"]["playthrough"]) for row in rows
                if row["item"]["id"] == media.id and row["item"]["next_release"]
            ]

        self.client.force_login(self.user)
        for name, records, season, expected in (
            ("its season", {(1, 1): "completed", (2, 1): "in_progress"}, 2, [(2, 1)]),
            ("an earlier season still airing", {(1, 1): "in_progress", (2, 1): "planned"}, 1, [(1, 1)]),
            ("a season not recorded goes on the last one", {(1, 1): "in_progress", (2, 1): "in_progress"}, 3, [(2, 1)]),
            ("the last season finished waits for nothing", {(1, 1): "in_progress", (2, 1): "completed"}, 3, []),
            ("only the latest playthrough", {(1, 1): "paused", (1, 2): "in_progress"}, 1, [(1, 2)]),
            ("a special with a record", {(0, 1): "planned", (1, 1): "in_progress"}, 0, [(0, 1)]),
            ("a special without one", {(1, 1): "in_progress"}, 0, [(1, 1)]),
            ("no regular season", {(0, 1): "planned"}, 1, [(None, 1)]),
            ("no season", {}, 1, [(None, 1)]),
        ):
            with self.subTest(name):
                self.assertEqual(card(records, season), expected)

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


class DetailNextReleaseTests(TestCase):
    """A work's next episode from the provider's details, before its schedule is stored."""

    def setUp(self):
        self.user = get_user_model().objects.create_user(username="detail-next-user")
        self.client = CatalogClient()
        self.client.force_login(self.user)
        self.airs_at = timezone.now().replace(microsecond=0) + timedelta(days=2)

    def anilist_detail(self, airs_at):
        return {"status": "RELEASING", "episodes": 12, "nextAiringEpisode": {
            "id": 880001, "episode": 4, "airingAt": int(airs_at.timestamp()),
        }}

    def catalog_detail(self, provider_key, media_type, detail):
        with patch("apps.providers.search.fetch_provider_detail", return_value=detail):
            response = self.client.get("/api/media/catalog/detail", {
                "provider_key": provider_key, "provider_id": "880", "media_type": media_type,
            })
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["next_release"]

    def add_anime(self, detail):
        payload = {"provider_key": "anilist", "provider_id": "880", "media_type": "anime", "title": "Lantern Harbor"}
        with patch("apps.media.library_service.fetch_provider_detail", return_value=detail):
            response = self.client.post(
                "/api/media/library", json.dumps(addition_request(payload)), content_type="application/json",
            )
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["item"]

    def test_catalog_detail_shows_the_next_airing_episode(self):
        next_release = self.catalog_detail("anilist", "anime", self.anilist_detail(self.airs_at))
        self.assertEqual(
            (next_release["episode_number"], next_release["precision"], next_release["airs_at"]),
            (4, "datetime", self.airs_at.isoformat().replace("+00:00", "Z")),
        )

    def test_catalog_detail_shows_a_tmdb_episode_by_its_day(self):
        day = timezone.localdate() + timedelta(days=3)
        detail = {"next_episode_to_air": {
            "id": 990001, "season_number": 2, "episode_number": 5, "air_date": day.isoformat(), "name": "Low Tide",
        }}
        next_release = self.catalog_detail("tmdb", "tv", detail)
        self.assertEqual(
            (next_release["season_number"], next_release["episode_number"], next_release["precision"],
             next_release["release_date"]),
            (2, 5, "date", day.isoformat()),
        )

    def test_catalog_detail_leaves_out_an_episode_cached_details_name_after_it_aired(self):
        aired = self.anilist_detail(timezone.now() - timedelta(minutes=5))
        self.assertIsNone(self.catalog_detail("anilist", "anime", aired))

    def test_added_work_shows_its_next_episode_and_still_waits_for_its_schedule(self):
        item = self.add_anime(self.anilist_detail(self.airs_at))

        self.assertEqual(item["next_release"]["episode_number"], 4)
        event = ReleaseEvent.objects.get(media_id=item["id"])
        self.assertEqual((event.source, event.source_event_id), ("anilist", "880001"))
        self.assertFalse(ReleaseScheduleSync.objects.filter(media_id=item["id"], refreshed_at__isnull=False).exists())

    def test_work_stored_with_its_facts_still_shows_its_next_episode_when_added(self):
        # Only on a list so far: its facts are collected, so adding would otherwise skip the details.
        MediaItem.objects.create(
            title="Lantern Harbor", media_type="anime", primary_provider="anilist", primary_provider_id="880",
        )
        with (
            patch("apps.media.library_service.titles_resolved", return_value=True),
            patch("apps.media.library_service.credits_collected", return_value=True),
            patch("apps.media.library_service.contributors_collected", return_value=True),
        ):
            item = self.add_anime(self.anilist_detail(self.airs_at))

        self.assertEqual(item["next_release"]["episode_number"], 4)

    def test_work_tracked_again_after_its_schedule_went_stale_shows_its_next_episode(self):
        media = MediaItem.objects.create(
            title="Lantern Harbor", media_type="anime", primary_provider="anilist", primary_provider_id="880",
        )
        ReleaseScheduleSync.objects.create(media=media, source="anilist", refreshed_at=timezone.now() - timedelta(days=40))

        item = self.add_anime(self.anilist_detail(self.airs_at))

        self.assertEqual(item["next_release"]["episode_number"], 4)

    def test_synced_schedule_is_kept_over_cached_details(self):
        media = MediaItem.objects.create(
            title="Lantern Harbor", media_type="anime", primary_provider="anilist", primary_provider_id="880",
        )
        synced = ReleaseEvent.objects.create(
            media=media, source="anilist", source_event_id="880001", episode_number=4,
            airs_at=self.airs_at + timedelta(hours=1),
        )
        ReleaseScheduleSync.objects.create(media=media, source="anilist", refreshed_at=timezone.now())

        self.add_anime(self.anilist_detail(self.airs_at))

        synced.refresh_from_db()
        self.assertEqual(synced.airs_at, self.airs_at + timedelta(hours=1))


class ReleaseEventsApiTests(CalendarTestCase):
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

    def test_episodes_released_together_come_as_one_event(self):
        airs_at = datetime(2026, 7, 22, 12, 30, tzinfo=UTC)
        first = None
        for episode in (1, 2, 3):
            event = ReleaseEvent.objects.create(
                media=self.media, source="anilist", source_event_id=f"drop-{episode}", episode_number=episode, airs_at=airs_at,
            )
            first = first or event
        later = ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="drop-4", episode_number=4, airs_at=airs_at + timedelta(days=7),
        )
        self.client.force_login(self.user)

        events = self.client.get("/api/media/release-events?start=2026-07-01&end=2026-08-01").json()["events"]

        self.assertEqual(
            [(event["id"], event["episode_number"], event["episode_numbers"]) for event in events],
            [(first.id, 1, [1, 2, 3]), (later.id, 4, [4])],
        )

    @patch("apps.media.releases.refresh_release_events_for_user")
    def test_refreshing_syncs_the_users_works_and_returns_a_summary(self, refresh):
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
        refresh.assert_called_once_with(self.user)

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
