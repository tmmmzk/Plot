import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from threading import Barrier
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import close_old_connections, connections
from django.db.models.query import QuerySet
from django.test import Client, RequestFactory
from plot.test_client import CatalogClient as Client
from django.test import TestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.utils import timezone
from icalendar import Calendar

from apps.core.messages import MESSAGES
from apps.core.models import UserPreferences, get_user_preferences

from .icalendar_service import calendar_bytes
from .models import CalendarSubscription, MediaItem, ReleaseEvent, TrackingEntry
from .release_dates import date_only_fields
from .release_store import persist_release_definitions


@override_settings(DEBUG=True, TIME_ZONE="Asia/Seoul")
class ICalendarTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="calendar-one", password="test-password")
        self.other = get_user_model().objects.create_user(username="calendar-two", password="test-password")
        self.media = MediaItem.objects.create(
            media_type="anime", title="긴 작품 🗓️,;\\\n제목", slug="달력-작품",
            primary_provider="anilist", primary_provider_id="123",
        )
        TrackingEntry.objects.create(user=self.user, media=self.media, status="planned")
        self.event = ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="123:3", kind="episode",
            season_number=1, episode_number=3, label="제목,;\\\n줄바꿈",
            **date_only_fields(date(2028, 2, 29)),
        )

    def parsed(self, user=None, start=date(2028, 2, 1), end=date(2028, 3, 1), zone="Asia/Seoul"):
        contents = calendar_bytes(user or self.user, start, end, zone, request=RequestFactory().get("/"))
        return contents, Calendar.from_ical(contents).walk("VEVENT")

    def test_all_day_round_trip_and_user_isolation(self):
        contents, events = self.parsed()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].decoded("dtstart"), date(2028, 2, 29))
        self.assertEqual(events[0].decoded("dtend"), date(2028, 3, 1))
        self.assertEqual(str(events[0]["SUMMARY"]), "긴 작품 🗓️,;\\\n제목 - S01E03")
        self.assertEqual(str(events[0]["DESCRIPTION"]), "제목,;\\\n줄바꿈\n제공자: anilist")
        self.assertIn("/anime/%EB%8B%AC%EB%A0%A5-%EC%9E%91%ED%92%88", str(events[0]["URL"]))
        self.assertEqual(self.parsed(self.other)[1], [])
        self.assertIn(b"BEGIN:VCALENDAR", contents)

    @patch.dict(MESSAGES["en"], {"calendar.name": "Plot schedule", "calendar.provider": "Provider: {source}"})
    def test_an_english_reader_gets_the_feed_in_english(self):
        preferences = get_user_preferences(self.user)
        preferences.language = UserPreferences.Language.ENGLISH
        preferences.save(update_fields=["language"])

        contents, events = self.parsed()

        self.assertEqual(str(Calendar.from_ical(contents)["X-WR-CALNAME"]), "Plot schedule")
        self.assertEqual(str(events[0]["DESCRIPTION"]), "제목,;\\\n줄바꿈\nProvider: anilist")

    def test_episodes_released_together_are_one_event_known_by_the_first(self):
        uid = str(self.parsed()[1][0]["UID"])
        ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="123:4", kind="episode",
            season_number=1, episode_number=4, label="다음 회차", **date_only_fields(date(2028, 2, 29)),
        )
        events = self.parsed()[1]
        self.assertEqual(len(events), 1)
        self.assertEqual(str(events[0]["SUMMARY"]), "긴 작품 🗓️,;\\\n제목 - S01E03–E04")
        self.assertEqual(str(events[0]["DESCRIPTION"]), "제목,;\\\n줄바꿈\n다음 회차\n제공자: anilist")
        self.assertEqual(str(events[0]["UID"]), uid)

    def test_link_follows_the_category_the_user_chose(self):
        TrackingEntry.objects.filter(user=self.user, media=self.media).update(library_category="tv")
        self.assertIn("/tv/%EB%8B%AC%EB%A0%A5-%EC%9E%91%ED%92%88", str(self.parsed()[1][0]["URL"]))

    def test_exact_time_uses_browser_zone_at_month_boundary(self):
        self.event.precision = "datetime"
        self.event.airs_at = datetime(2028, 3, 1, 0, 30, tzinfo=UTC)
        self.event.release_date = None
        self.event.save()
        self.assertEqual(len(self.parsed(zone="America/Los_Angeles")[1]), 1)
        self.assertEqual(len(self.parsed(zone="Asia/Seoul")[1]), 0)
        self.assertEqual(self.parsed(zone="America/Los_Angeles")[1][0].decoded("dtstart"), self.event.airs_at)

    def test_an_episode_moved_across_the_months_edge_shows_only_on_its_new_day(self):
        # The provider replaces the episode's ID and moves it to March 1; the episode keeps its one row.
        persist_release_definitions(self.media, "anilist", [{
            "source_event_id": "123:3:new", "kind": "episode", "season_number": 1, "episode_number": 3,
            "label": "", **date_only_fields(date(2028, 3, 1)),
        }], timezone.now())
        self.assertEqual(self.parsed()[1], [])
        march = self.parsed(start=date(2028, 3, 1), end=date(2028, 4, 1))[1]
        self.assertEqual([event.decoded("dtstart") for event in march], [date(2028, 3, 1)])

    def test_date_only_day_stays_when_the_server_time_zone_changes(self):
        # Saved in Kiritimati (UTC+14) and read after the server moved to Honolulu (UTC-10): the stored
        # time is 09:00 in both, a day apart, so only the stored day can tell which day it was.
        with override_settings(TIME_ZONE="Pacific/Kiritimati"):
            for field, value in date_only_fields(date(2028, 2, 28)).items():
                setattr(self.event, field, value)
            self.event.save()
        with override_settings(TIME_ZONE="Pacific/Honolulu"):
            self.assertEqual(timezone.localtime(self.event.airs_at).hour, 9)
            events = self.parsed()[1]
        self.assertEqual(events[0].decoded("dtstart"), date(2028, 2, 28))

    def test_uid_survives_title_date_and_token_changes(self):
        first = str(self.parsed()[1][0]["UID"])
        self.media.title = "새 제목"
        self.media.save()
        for field, value in date_only_fields(date(2028, 2, 28)).items():
            setattr(self.event, field, value)
        self.event.save()
        second = str(self.parsed()[1][0]["UID"])
        self.assertEqual(first, second)

    def test_unchanged_provider_sync_preserves_modified_time_and_bytes(self):
        definition = {
            "source_event_id": self.event.source_event_id,
            "kind": self.event.kind,
            "season_number": self.event.season_number,
            "episode_number": self.event.episode_number,
            "label": self.event.label,
            "precision": self.event.precision,
            "airs_at": self.event.airs_at,
        }
        first, _ = self.parsed()
        modified = self.event.updated_at
        persist_release_definitions(self.media, "anilist", [definition], timezone.now())
        self.event.refresh_from_db()
        self.assertEqual(self.event.updated_at, modified)
        self.assertEqual(self.parsed()[0], first)

    def test_subscription_lifecycle_and_etag(self):
        self.client.force_login(self.user)
        created = self.client.post("/api/media/calendar/subscription")
        self.assertEqual(created.status_code, 200)
        url = created.json()["url"]
        path = url.removeprefix("http://testserver")
        self.assertEqual(self.client.post("/api/media/calendar/subscription").json()["url"], url)
        self.client.logout()
        feed = self.client.get(path)
        self.assertEqual(feed.status_code, 200)
        self.assertEqual(len(Calendar.from_ical(feed.content).walk("VEVENT")), 0)  # 2028 is outside today's window.
        self.assertEqual(self.client.get(path, HTTP_IF_NONE_MATCH=feed["ETag"]).status_code, 304)
        self.client.force_login(self.user)
        rotated = self.client.post("/api/media/calendar/subscription/rotate")
        self.assertEqual(rotated.status_code, 200)
        self.assertNotEqual(rotated.json()["url"], url)
        self.assertEqual(self.client.get(path, HTTP_IF_NONE_MATCH=feed["ETag"]).status_code, 404)
        new_path = rotated.json()["url"].removeprefix("http://testserver")
        self.assertEqual(self.client.get(new_path).status_code, 200)
        self.assertEqual(self.client.delete("/api/media/calendar/subscription").status_code, 204)
        self.assertEqual(self.client.get(new_path).status_code, 404)
        self.assertFalse(CalendarSubscription.objects.filter(user=self.user).exists())

    def test_feed_snapshot_changes_when_tracking_is_dropped(self):
        subscription = CalendarSubscription.objects.create(user=self.user)
        path = f"/api/calendar/feeds/{subscription.token}.ics"
        with patch("apps.media.calendar_views.timezone.now", return_value=datetime(2028, 2, 10, tzinfo=UTC)):
            original = self.client.get(path)
            self.assertEqual(len(Calendar.from_ical(original.content).walk("VEVENT")), 1)
            TrackingEntry.objects.filter(user=self.user, media=self.media).update(status="dropped")
            changed = self.client.get(path, HTTP_IF_NONE_MATCH=original["ETag"])
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(len(Calendar.from_ical(changed.content).walk("VEVENT")), 0)
        self.assertNotEqual(changed["ETag"], original["ETag"])

    def test_manage_api_requires_session_and_csrf(self):
        anonymous = Client(enforce_csrf_checks=True)
        self.assertIn(anonymous.get("/api/media/calendar/subscription").status_code, {401, 403})
        anonymous.force_login(self.user)
        self.assertEqual(anonymous.post("/api/media/calendar/subscription").status_code, 403)

    def test_download_and_inactive_user(self):
        self.client.force_login(self.user)
        download = self.client.get("/api/media/calendar/export.ics", {
            "start": "2028-02-01", "end": "2028-03-01", "tz": "Asia/Seoul",
        })
        self.assertEqual(download.status_code, 200)
        self.assertEqual(len(Calendar.from_ical(download.content).walk("VEVENT")), 1)
        self.assertIn("plot-2028-02.ics", download["Content-Disposition"])
        path = self.client.post("/api/media/calendar/subscription").json()["url"].removeprefix("http://testserver")
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])
        self.assertEqual(self.client.get(path).status_code, 404)

    def test_invalid_range_and_zone(self):
        self.client.force_login(self.user)
        for params in [
            {"start": "2028-03-01", "end": "2028-02-01", "tz": "Asia/Seoul"},
            {"start": "2028-02-01", "end": "2028-03-01", "tz": "Invalid/Zone"},
        ]:
            self.assertEqual(self.client.get("/api/media/calendar/export.ics", params).status_code, 400)

    def test_json_and_download_select_same_month(self):
        self.client.force_login(self.user)
        params = {"start": "2028-02-01", "end": "2028-03-01", "tz": "America/Los_Angeles"}
        json_events = self.client.get("/api/media/release-events", params).json()["events"]
        ics_events = Calendar.from_ical(self.client.get("/api/media/calendar/export.ics", params).content).walk("VEVENT")
        self.assertEqual(len(json_events), len(ics_events))
        self.assertEqual(json_events[0]["release_date"], "2028-02-29")

    def test_igdb_date_replacement_removes_old_event(self):
        game = MediaItem.objects.create(
            media_type="game", title="게임", primary_provider="igdb", primary_provider_id="77",
        )
        TrackingEntry.objects.create(user=self.user, media=game, status="planned")
        old = ReleaseEvent.objects.create(
            media=game, source="igdb", source_event_id="game:77:2028-02-15", kind="release",
            episode_number=None, label="출시 · PC", **date_only_fields(date(2028, 2, 15)),
        )
        old_uid = str(next(item for item in self.parsed()[1] if "게임" in str(item["SUMMARY"]))["UID"])
        persist_release_definitions(game, "igdb", [{
            "source_event_id": "game:77:2028-02-20", "kind": "release", "episode_number": None,
            "season_number": None, "label": "출시 · PC, Switch", **date_only_fields(date(2028, 2, 20)),
        }], timezone.now())
        self.assertFalse(ReleaseEvent.objects.filter(pk=old.pk).exists())
        game_events = [item for item in self.parsed()[1] if "게임" in str(item["SUMMARY"])]
        self.assertEqual(len(game_events), 1)
        self.assertEqual(str(game_events[0]["SUMMARY"]), "게임 - 출시 · PC, Switch")
        self.assertEqual(str(game_events[0]["DESCRIPTION"]), "제공자: igdb")
        self.assertNotEqual(str(game_events[0]["UID"]), old_uid)

    def test_request_origin_is_used(self):
        self.client.force_login(self.user)
        created = self.client.post("/api/media/calendar/subscription")
        download = self.client.get("/api/media/calendar/export.ics", {
            "start": "2028-02-01", "end": "2028-03-01", "tz": "Asia/Seoul",
        })
        self.assertEqual(created.status_code, 200)
        self.assertTrue(created.json()["url"].startswith("http://testserver/api/calendar/feeds/"))
        self.assertEqual(download.status_code, 200)
        event = Calendar.from_ical(download.content).walk("VEVENT")[0]
        self.assertTrue(str(event["URL"]).startswith("http://testserver/anime/"))

    def test_existing_feed_uses_request_origin(self):
        subscription = CalendarSubscription.objects.create(user=self.user)
        with patch("apps.media.calendar_views.timezone.now", return_value=datetime(2028, 2, 10, tzinfo=UTC)):
            response = self.client.get(f"/api/calendar/feeds/{subscription.token}.ics")
        self.assertEqual(response.status_code, 200)
        event = Calendar.from_ical(response.content).walk("VEVENT")[0]
        self.assertTrue(str(event["URL"]).startswith("http://testserver/anime/"))

    @override_settings(DEBUG=False, ALLOWED_HOSTS=["calendar.example.test"])
    def test_forwarded_https_and_host_are_used_for_subscription_and_feed(self):
        self.client.force_login(self.user)
        headers = {"HTTP_HOST": "calendar.example.test:8443", "HTTP_X_FORWARDED_PROTO": "https"}
        response = self.client.post("/api/media/calendar/subscription", **headers)
        self.assertEqual(response.status_code, 200)
        base = "https://calendar.example.test:8443"
        self.assertTrue(response.json()["url"].startswith(f"{base}/api/calendar/feeds/"))
        path = response.json()["url"].removeprefix(base)
        self.client.logout()
        with patch("apps.media.calendar_views.timezone.now", return_value=datetime(2028, 2, 10, tzinfo=UTC)):
            feed = self.client.get(path, **headers)
        self.assertEqual(feed.status_code, 200)
        event = Calendar.from_ical(feed.content).walk("VEVENT")[0]
        self.assertTrue(str(event["URL"]).startswith(f"{base}/anime/"))


class CalendarSubscriptionConcurrencyTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_concurrent_creation_returns_same_subscription(self):
        from .api_routes.calendar import create_calendar_subscription

        user = get_user_model().objects.create_user(username="concurrent-calendar")
        inserting = Barrier(2)
        original_create = QuerySet.create

        def simultaneous_create(queryset, **kwargs):
            if queryset.model is CalendarSubscription:
                inserting.wait(timeout=10)
            return original_create(queryset, **kwargs)

        def create_subscription():
            close_old_connections()
            try:
                request = RequestFactory().post("/api/media/calendar/subscription")
                request.user = user
                return create_calendar_subscription(request).content
            finally:
                connections.close_all()

        with patch.object(QuerySet, "create", simultaneous_create):
            with ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(lambda _: create_subscription(), range(2)))

        self.assertEqual(results[0], results[1])
        self.assertEqual(CalendarSubscription.objects.filter(user=user).count(), 1)


class CalendarFeedLogTests(TestCase):
    def test_a_feed_token_is_kept_out_of_the_request_log(self):
        token = str(uuid.uuid4())
        with self.assertLogs("django.request", level="WARNING") as logs:
            self.assertEqual(self.client.get(f"/api/calendar/feeds/{token}.ics").status_code, 404)
        output = "\n".join(logs.output)
        self.assertNotIn(token, output)
        self.assertIn("/api/calendar/feeds/[redacted].ics", output)

