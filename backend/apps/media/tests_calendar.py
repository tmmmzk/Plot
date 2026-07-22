from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.providers.models import ProviderConfig

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync, TrackingEntry
from .releases import (
    ReleaseSyncResult,
    fetch_anilist_airing_schedules,
    latest_calendar_entries,
    sync_anilist_release_events,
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

    def test_latest_calendar_entries_respects_latest_playthrough_status(self):
        paused = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PAUSED,
            playthrough=2,
        )
        self.assertEqual(latest_calendar_entries(self.user), {})

        paused.status = TrackingEntry.Status.PLANNED
        paused.save(update_fields=["status", "updated_at"])
        self.assertEqual(latest_calendar_entries(self.user)[self.media.id].id, paused.id)

    @patch("apps.media.releases.fetch_anilist_airing_schedules")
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

    @patch("apps.media.releases.client")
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

    @override_settings(PLOT_RELEASE_CALENDAR_REFRESH_SECONDS=86_400)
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
        self.assertEqual(payload["events"][0]["episode_number"], 11)

    @patch("apps.media.api.refresh_release_events_for_user")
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
