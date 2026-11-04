"""Exercise which release notifications go out, when, and how often."""

from datetime import date, datetime, time, timedelta
from unittest.mock import patch

from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.media.models import MediaItem, ReleaseEvent, TrackingEntry
from apps.media.release_dates import date_only_fields
from apps.media.releases import latest_schedule_entries

from . import delivery as delivery_module
from .delivery import dispatch_due_release_notifications
from .models import DigestNotificationDelivery, NotificationChannel, NotificationRule, ReleaseNotificationDelivery
from .test_support import NotificationTestCase


class DeliveryTests(NotificationTestCase):
    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_due_release_is_sent_once(self, send):
        channel = self.create_discord_channel(lead_minutes=30)

        first = dispatch_due_release_notifications(now=self.now)
        second = dispatch_due_release_notifications(now=self.now + timedelta(minutes=1))

        self.assertEqual(first.discovered_count, 1)
        self.assertEqual(first.sent_count, 1)
        self.assertEqual(second.sent_count, 0)
        delivery = ReleaseNotificationDelivery.objects.get(channel=channel, release_event=self.event)
        self.assertEqual(delivery.status, ReleaseNotificationDelivery.Status.SENT)
        self.assertEqual(delivery.attempt_count, 1)
        self.assertEqual(send.call_args.kwargs["title"], "🔔 방영 예정 알림 - Notification Anime")
        self.assertEqual(
            send.call_args.kwargs["body"],
            "**Notification Anime**의 에피소드 4가 오늘 23:56에 방영될 예정이에요.",
        )
        self.assertEqual(
            send.call_args.kwargs["image_url"],
            "https://images.example.com/notification-anime.jpg",
        )
        self.assertEqual(send.call_count, 1)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_dispatch_does_not_load_media_metadata(self, send):
        channel = self.create_discord_channel(lead_minutes=30)
        excluded = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME,
            title="Excluded Anime",
            primary_provider="anilist",
            primary_provider_id="excluded",
            metadata={"raw": {"payload": "x" * 10_000}},
        )
        channel.rules.get().excluded_media.add(excluded)

        with CaptureQueriesContext(connection) as queries:
            result = dispatch_due_release_notifications(now=self.now)

        metadata_queries = [
            query["sql"] for query in queries
            if '"metadata"' in query["sql"]
        ]
        # Schedule selection reads the derived release_date column instead of the JSON payload.
        self.assertEqual(metadata_queries, [])
        self.assertEqual(result.sent_count, 1)
        self.assertEqual(send.call_args.kwargs["image_url"], self.media.poster_url)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_rules_for_same_user_share_schedule_entry_query(self, send):
        channel = self.create_discord_channel(lead_minutes=30)
        NotificationRule.objects.create(
            channel=channel,
            name="두 번째 일정 알림",
            lead_minutes=30,
        )
        self.settle(channel)

        with patch(
            "apps.notifications.delivery.latest_schedule_entries",
            wraps=latest_schedule_entries,
        ) as load_entries:
            result = dispatch_due_release_notifications(now=self.now)

        self.assertEqual(load_entries.call_count, 1)
        self.assertEqual(result.sent_count, 2)
        self.assertEqual(send.call_count, 2)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_generic_release_notification_uses_release_label_without_fake_time(self, send):
        channel = self.create_discord_channel(lead_minutes=60)
        rule = channel.rules.get()
        local_date = timezone.localdate()
        now = timezone.make_aware(datetime.combine(local_date, time(8, 0)))
        rule.date_only_time = time(8, 5)
        rule.save(update_fields=["date_only_time"])
        self.event.delete()
        release = ReleaseEvent.objects.create(
            media=self.media,
            source="tmdb",
            source_event_id="movie:170001:release",
            kind=ReleaseEvent.Kind.RELEASE,
            episode_number=None,
            label="한국 극장 개봉",
            **date_only_fields(local_date),
        )

        before = dispatch_due_release_notifications(now=now)
        due = dispatch_due_release_notifications(now=now + timedelta(minutes=5))

        self.assertEqual(before.sent_count, 0)
        self.assertEqual(due.sent_count, 1)
        self.assertTrue(ReleaseNotificationDelivery.objects.filter(channel=channel, release_event=release).exists())
        self.assertEqual(send.call_args.kwargs["body"], "**Notification Anime**의 한국 극장 개봉 일정은 오늘 예정되어 있어요.")

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_rule_filters_and_excluded_media_are_applied(self, send):
        channel = self.create_discord_channel(lead_minutes=30)
        rule = channel.rules.get()
        rule.event_kinds = [ReleaseEvent.Kind.RELEASE]
        rule.save(update_fields=["event_kinds"])

        result = dispatch_due_release_notifications(now=self.now)
        self.assertEqual(result.sent_count, 0)

        rule.event_kinds = [ReleaseEvent.Kind.EPISODE]
        rule.excluded_media.add(self.media)
        rule.save(update_fields=["event_kinds"])
        result = dispatch_due_release_notifications(now=self.now)

        self.assertEqual(result.sent_count, 0)
        self.assertFalse(ReleaseNotificationDelivery.objects.exists())
        send.assert_not_called()

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_rule_follows_the_category_the_work_is_filed_under(self, send):
        channel = self.create_discord_channel(lead_minutes=30)
        rule = channel.rules.get()
        self.media.library_category = "anime"
        self.media.save(update_fields=["library_category"])
        entry = TrackingEntry.objects.get(media=self.media, season_number__isnull=True)
        for chosen, override, sent in (
            (["tv"], "", 0),
            (["anime"], "tv", 0),
            (["tv"], "tv", 1),
            (["anime"], "", 1),
        ):
            with self.subTest(chosen=chosen, override=override):
                ReleaseNotificationDelivery.objects.all().delete()
                entry.library_category = override
                entry.save(update_fields=["library_category"])
                rule.media_types = chosen
                rule.save(update_fields=["media_types"])
                result = dispatch_due_release_notifications(now=self.now)
                self.assertEqual(result.sent_count, sent)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_daily_digest_groups_matching_events_and_sends_once(self, send):
        local_now = timezone.make_aware(datetime.combine(timezone.localdate(), time(9, 5)))
        now = local_now
        self.event.airs_at = now.replace(hour=13, minute=0)
        self.event.save(update_fields=["airs_at", "updated_at"])
        channel = self.create_discord_channel(delivery_mode=NotificationRule.DeliveryMode.DAILY_DIGEST)
        rule = channel.rules.get()
        rule.digest_time = time(9, 0)
        rule.save(update_fields=["digest_time", "updated_at"])
        ReleaseEvent.objects.create(
            media=self.media,
            source="tmdb",
            source_event_id="digest-date-only",
            kind=ReleaseEvent.Kind.RELEASE,
            episode_number=None,
            label="한국 극장 개봉",
            **date_only_fields(local_now.date()),
        )

        first = dispatch_due_release_notifications(now=now)
        second = dispatch_due_release_notifications(now=now + timedelta(minutes=1))

        self.assertEqual(first.sent_count, 1)
        self.assertEqual(second.sent_count, 0)
        self.assertEqual(DigestNotificationDelivery.objects.count(), 1)
        body = send.call_args.kwargs["body"]
        self.assertIn("13:00", body)
        self.assertIn("한국 극장 개봉", body)
        self.assertNotIn("09:00 · Notification Anime · 한국 극장 개봉", body)
        self.assertNotIn("알림 규칙", body)
        self.assertEqual(send.call_count, 1)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_latest_paused_tracking_does_not_send(self, send):
        self.create_discord_channel()
        TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.PAUSED,
            playthrough=2,
        )

        result = dispatch_due_release_notifications(now=self.now)

        self.assertEqual(result.sent_count, 0)
        self.assertFalse(ReleaseNotificationDelivery.objects.exists())
        send.assert_not_called()

    @override_settings(PLOT_NOTIFICATION_RETRY_SECONDS=30, PLOT_NOTIFICATION_MAX_ATTEMPTS=3)
    @patch("apps.notifications.delivery.send_notification", return_value=(False, "전송 실패"))
    def test_failed_delivery_retries_after_delay(self, send):
        channel = self.create_discord_channel(lead_minutes=30)

        first = dispatch_due_release_notifications(now=self.now)
        too_soon = dispatch_due_release_notifications(now=self.now + timedelta(seconds=20))
        retry = dispatch_due_release_notifications(now=self.now + timedelta(seconds=31))

        self.assertEqual(first.failed_count, 1)
        self.assertEqual(too_soon.failed_count, 0)
        self.assertEqual(retry.failed_count, 1)
        delivery = ReleaseNotificationDelivery.objects.get(channel=channel)
        self.assertEqual(delivery.attempt_count, 2)
        self.assertEqual(delivery.status, ReleaseNotificationDelivery.Status.FAILED)
        self.assertEqual(send.call_count, 2)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_an_episode_message_names_its_season_with_the_right_josa(self, send):
        self.create_discord_channel(lead_minutes=30)
        self.event.season_number = 2
        self.event.episode_number = 3
        self.event.save(update_fields=["season_number", "episode_number"])

        dispatch_due_release_notifications(now=self.now)

        self.assertEqual(
            send.call_args.kwargs["body"],
            "**Notification Anime**의 시즌 2 에피소드 3이 오늘 23:56에 방영될 예정이에요.",
        )

    def add_episode(self, episode_number):
        return ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id=f"notification-event-{episode_number}",
            episode_number=episode_number,
            airs_at=self.event.airs_at,
        )

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_episodes_released_together_go_out_as_one_message(self, send):
        channel = self.create_discord_channel(lead_minutes=30)
        self.add_episode(5)
        self.add_episode(6)

        first = dispatch_due_release_notifications(now=self.now)

        self.assertEqual((first.discovered_count, first.sent_count), (3, 1))
        self.assertEqual(
            send.call_args.kwargs["body"],
            "**Notification Anime**의 에피소드 4–6이 오늘 23:56에 방영될 예정이에요.",
        )
        self.assertEqual(
            set(ReleaseNotificationDelivery.objects.filter(channel=channel).values_list("status", flat=True)),
            {ReleaseNotificationDelivery.Status.SENT},
        )

        # An episode the provider adds to the batch later goes out alone, without naming those already sent.
        self.add_episode(7)
        later = dispatch_due_release_notifications(now=self.now + timedelta(minutes=1))

        self.assertEqual(later.sent_count, 1)
        self.assertEqual(
            send.call_args.kwargs["body"],
            "**Notification Anime**의 에피소드 7이 오늘 23:56에 방영될 예정이에요.",
        )
        self.assertEqual(send.call_count, 2)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_worker_stopped_while_claiming_a_batch_claims_none_of_it(self, send):
        self.create_discord_channel(lead_minutes=30)
        self.add_episode(5)
        claim = delivery_module._claim_delivery
        calls = []

        def stop_on_second(*args, **kwargs):
            calls.append(args)
            if len(calls) == 2:
                raise RuntimeError("worker stopped")
            return claim(*args, **kwargs)

        with patch("apps.notifications.delivery._claim_delivery", side_effect=stop_on_second):
            with self.assertRaises(RuntimeError):
                dispatch_due_release_notifications(now=self.now)
        self.assertFalse(ReleaseNotificationDelivery.objects.exists())

        # The next pass finds the whole batch unclaimed and sends it as one.
        result = dispatch_due_release_notifications(now=self.now + timedelta(minutes=1))
        self.assertEqual(result.sent_count, 1)
        self.assertEqual(
            send.call_args.kwargs["body"],
            "**Notification Anime**의 에피소드 4–5가 오늘 23:56에 방영될 예정이에요.",
        )

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_digest_gives_episodes_released_together_one_line(self, send):
        now = timezone.make_aware(datetime.combine(timezone.localdate(), time(9, 5)))
        self.event.airs_at = now.replace(hour=13, minute=0)
        self.event.save(update_fields=["airs_at", "updated_at"])
        self.add_episode(5)
        self.create_discord_channel(delivery_mode=NotificationRule.DeliveryMode.DAILY_DIGEST)

        dispatch_due_release_notifications(now=now)

        self.assertEqual(send.call_args.kwargs["body"], "• 13:00 · Notification Anime · 에피소드 4–5")

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_late_notification_is_sent_until_the_release_but_not_after(self, send):
        self.create_discord_channel(lead_minutes=60)
        aired = ReleaseEvent.objects.create(
            media=self.media, source="anilist", source_event_id="already-aired-episode",
            episode_number=3, airs_at=self.now - timedelta(minutes=20),
        )
        # Both were due over fifteen minutes ago; only the one still ahead is worth sending.
        result = dispatch_due_release_notifications(now=self.now)
        self.assertEqual((result.discovered_count, result.sent_count), (1, 1))
        self.assertEqual(
            list(ReleaseNotificationDelivery.objects.values_list("release_event_id", flat=True)), [self.event.id],
        )
        self.assertFalse(ReleaseNotificationDelivery.objects.filter(release_event=aired).exists())

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_short_lead_keeps_the_grace_after_its_time_even_past_the_release(self, send):
        for lead, sent_until in ((0, 15), (10, 5)):
            with self.subTest(lead=lead):
                ReleaseNotificationDelivery.objects.all().delete()
                NotificationChannel.objects.all().delete()
                self.create_discord_channel(lead_minutes=lead)
                after_release = lambda minutes: self.event.airs_at + timedelta(minutes=minutes)
                too_late = dispatch_due_release_notifications(now=after_release(sent_until + 1))
                in_time = dispatch_due_release_notifications(now=after_release(sent_until - 1))
                self.assertEqual((too_late.sent_count, in_time.sent_count), (0, 1))

    def a_release_with_only_a_day(self, day):
        self.event.delete()
        return ReleaseEvent.objects.create(
            media=self.media, source="tmdb", source_event_id="release-day-only", kind=ReleaseEvent.Kind.RELEASE,
            episode_number=None, label="극장 개봉", **date_only_fields(day),
        )

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_release_with_only_a_day_is_sent_until_the_end_of_that_day(self, send):
        self.create_discord_channel(lead_minutes=60)
        release_day = timezone.localdate()
        self.a_release_with_only_a_day(release_day)
        midnight = timezone.make_aware(datetime.combine(release_day + timedelta(days=1), time.min))

        next_day = dispatch_due_release_notifications(now=midnight)
        last_minute = dispatch_due_release_notifications(now=midnight - timedelta(minutes=1))

        self.assertEqual((next_day.sent_count, last_minute.sent_count), (0, 1))

    @override_settings(PLOT_NOTIFICATION_RETRY_SECONDS=30, PLOT_NOTIFICATION_MAX_ATTEMPTS=3)
    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_notification_time_just_before_midnight_gets_no_grace_past_it(self, send):
        channel = self.create_discord_channel(lead_minutes=60)
        release_day = timezone.localdate()
        self.a_release_with_only_a_day(release_day)
        NotificationRule.objects.filter(channel=channel).update(date_only_time=time(23, 55))
        midnight = timezone.make_aware(datetime.combine(release_day + timedelta(days=1), time.min))

        # Neither a new delivery nor a retry of a failed one goes out after midnight.
        after_midnight = dispatch_due_release_notifications(now=midnight + timedelta(minutes=5))
        send.return_value = (False, "전송 실패")
        failed = dispatch_due_release_notifications(now=midnight - timedelta(minutes=4))
        retry = dispatch_due_release_notifications(now=midnight + timedelta(minutes=5))

        self.assertEqual([after_midnight.discovered_count, failed.failed_count, retry.failed_count], [0, 1, 0])
        self.assertEqual(ReleaseNotificationDelivery.objects.get().attempt_count, 1)

    def a_release_day_saved_in_another_zone(self):
        """A release day saved in Kiritimati (UTC+14), where Honolulu (UTC-10) reads its stored time as 09:00 the day before."""
        self.event.delete()
        self.release_day = date(2028, 2, 28)
        with override_settings(TIME_ZONE="Pacific/Kiritimati"):
            ReleaseEvent.objects.create(
                media=self.media, source="tmdb", source_event_id="moved-zone", kind=ReleaseEvent.Kind.RELEASE,
                episode_number=None, label="극장 개봉", **date_only_fields(self.release_day),
            )

    def at(self, day, hour, minute=0):
        return timezone.make_aware(datetime.combine(day, time(hour, minute)))

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_release_day_keeps_its_day_for_a_notification_after_the_server_zone_changes(self, send):
        self.a_release_day_saved_in_another_zone()
        with override_settings(TIME_ZONE="Pacific/Honolulu"):
            day_before = self.release_day - timedelta(days=1)
            # Settled before the fixed dates below, not before the real today, so the test runs on any date.
            self.settle(self.create_discord_channel(), at=self.at(day_before, 0))
            self.assertEqual(dispatch_due_release_notifications(now=self.at(day_before, 10)).sent_count, 0)
            self.assertEqual(dispatch_due_release_notifications(now=self.at(self.release_day, 10)).sent_count, 1)
        self.assertIn("오늘", send.call_args.kwargs["body"])

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_release_day_keeps_its_day_for_a_digest_after_the_server_zone_changes(self, send):
        self.a_release_day_saved_in_another_zone()
        with override_settings(TIME_ZONE="Pacific/Honolulu"):
            day_before = self.release_day - timedelta(days=1)
            digest = self.create_discord_channel(delivery_mode=NotificationRule.DeliveryMode.DAILY_DIGEST)
            self.settle(digest, at=self.at(day_before, 0))
            self.assertEqual(dispatch_due_release_notifications(now=self.at(day_before, 9, 30)).sent_count, 0)
            self.assertEqual(dispatch_due_release_notifications(now=self.at(self.release_day, 9, 30)).sent_count, 1)
        self.assertIn("극장 개봉", send.call_args.kwargs["body"])

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_a_rule_or_channel_change_holds_back_notifications_that_were_already_due(self, send):
        channel = self.create_discord_channel(lead_minutes=60)
        # Due half an hour ago, but one of them changed ten minutes ago, so it would come as a late surprise.
        for changed in (NotificationChannel.objects.filter(pk=channel.pk), NotificationRule.objects.filter(channel=channel)):
            with self.subTest(changed=changed.model.__name__):
                self.settle(channel)
                changed.update(updated_at=self.now - timedelta(minutes=10))
                result = dispatch_due_release_notifications(now=self.now)
                self.assertEqual((result.sent_count, ReleaseNotificationDelivery.objects.count()), (0, 0))
        self.settle(channel)
        self.assertEqual(dispatch_due_release_notifications(now=self.now).sent_count, 1)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_notifications_already_sent_do_not_add_queries_on_each_pass(self, send):
        channel = self.create_discord_channel(lead_minutes=10_080)
        rule = channel.rules.get()
        self.event.delete()

        def queries_with_sent(count):
            for index in range(count):
                event = ReleaseEvent.objects.create(
                    media=self.media, source="anilist", source_event_id=f"week-ahead-episode-{count}-{index}",
                    episode_number=index + 1, airs_at=self.now + timedelta(days=1, minutes=index),
                )
                ReleaseNotificationDelivery.objects.create(
                    channel=channel, rule=rule, release_event=event, tracking_entry=self.entry,
                    scheduled_for=event.airs_at - timedelta(days=7), status=ReleaseNotificationDelivery.Status.SENT,
                )
            with CaptureQueriesContext(connection) as queries:
                result = dispatch_due_release_notifications(now=self.now)
            self.assertEqual(result.sent_count, 0)
            ReleaseNotificationDelivery.objects.all().delete()
            ReleaseEvent.objects.filter(media=self.media).delete()
            return len(queries)

        self.assertEqual(queries_with_sent(2), queries_with_sent(6))
        send.assert_not_called()

    @override_settings(PLOT_NOTIFICATION_RETRY_SECONDS=30, PLOT_NOTIFICATION_MAX_ATTEMPTS=3)
    @patch("apps.notifications.delivery.send_notification", return_value=(False, "전송 실패"))
    def test_failed_delivery_retries_after_a_settings_change_until_the_release(self, send):
        channel = self.create_discord_channel(lead_minutes=30)
        first = dispatch_due_release_notifications(now=self.now)
        self.settle(channel, at=self.now + timedelta(minutes=1))
        # Past the old fifteen-minute window and after the change, but still before the release.
        retry = dispatch_due_release_notifications(now=self.now + timedelta(minutes=20))
        after_release = dispatch_due_release_notifications(now=self.event.airs_at + timedelta(minutes=1))
        self.assertEqual([first.failed_count, retry.failed_count, after_release.failed_count], [1, 1, 0])
        self.assertEqual(ReleaseNotificationDelivery.objects.get().attempt_count, 2)
