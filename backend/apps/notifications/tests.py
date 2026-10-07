from datetime import date, datetime, time, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.media.models import MediaItem, ReleaseEvent, TrackingEntry
from apps.media.release_dates import date_only_fields
from apps.media.releases import latest_schedule_entries
from apps.providers.crypto import decrypt_json, encrypt_json

from .config import (
    CHANNEL_CONFIG_KEYS,
    DIRECT_PROVIDERS,
    NotificationConfigurationError,
    build_apprise_url,
    validate_channel_config,
)
from .delivery import dispatch_due_release_notifications
from .models import (
    DigestNotificationDelivery,
    NotificationChannel,
    NotificationRule,
    ReleaseNotificationDelivery,
)
from .sender import DIRECT_SENDERS, send_apprise_url, send_notification


class NotificationTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="notification-user",
            email="notification@example.com",
            password="test-password",
        )
        self.media = MediaItem.objects.create(
            media_type=MediaItem.MediaType.ANIME,
            title="Notification Anime",
            poster_url="https://images.example.com/notification-anime.jpg",
            primary_provider="anilist",
            primary_provider_id="170001",
        )
        self.entry = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            status=TrackingEntry.Status.IN_PROGRESS,
            playthrough=1,
        )
        self.now = timezone.make_aware(datetime.combine(timezone.localdate(), time(23, 26)))
        self.event = ReleaseEvent.objects.create(
            media=self.media,
            source="anilist",
            source_event_id="notification-event-1",
            episode_number=4,
            airs_at=self.now + timedelta(minutes=30),
        )

    def create_discord_channel(
        self,
        *,
        lead_minutes=60,
        delivery_mode=NotificationRule.DeliveryMode.BEFORE,
    ):
        config, label = validate_channel_config(
            NotificationChannel.Provider.DISCORD,
            {"webhook_url": "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz_123456"},
        )
        channel = NotificationChannel(
            user=self.user,
            name="Discord",
            provider=NotificationChannel.Provider.DISCORD,
            enabled=True,
            destination_label=label,
        )
        channel.set_config(config)
        channel.save()
        NotificationRule.objects.create(
            channel=channel,
            name="기본 일정 알림",
            delivery_mode=delivery_mode,
            lead_minutes=lead_minutes,
        )
        self.settle(channel)
        return channel

    def settle(self, channel, at=None):
        """Date the channel's settings well before the test's clock, as if configured long ago."""
        at = at or self.now - timedelta(days=30)
        NotificationChannel.objects.filter(pk=channel.pk).update(updated_at=at)
        NotificationRule.objects.filter(channel=channel).update(updated_at=at)
        channel.refresh_from_db()

    def test_create_channel_api_encrypts_secrets_and_creates_default_rule(self):
        self.client.force_login(self.user)
        webhook = "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz_123456"

        response = self.client.post(
            "/api/notifications/channels",
            data={
                "name": "거실 Discord",
                "provider": "discord",
                "enabled": True,
                "config": {"webhook_url": webhook},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        channel = NotificationChannel.objects.get(user=self.user)
        self.assertNotIn(webhook, channel.encrypted_config)
        self.assertEqual(channel.get_config()["webhook_url"], webhook)
        payload = response.json()
        self.assertNotIn(webhook, response.content.decode())
        self.assertEqual(payload["rule_count"], 1)
        rule = channel.rules.get()
        self.assertEqual(rule.delivery_mode, NotificationRule.DeliveryMode.BEFORE)
        self.assertEqual(rule.lead_minutes, 60)

    def test_channel_api_is_scoped_to_current_user(self):
        channel = self.create_discord_channel()
        other = get_user_model().objects.create_user(username="other-notification-user")
        self.client.force_login(other)

        list_response = self.client.get("/api/notifications/channels")
        update_response = self.client.patch(
            f"/api/notifications/channels/{channel.id}",
            data={"enabled": False},
            content_type="application/json",
        )

        self.assertEqual(list_response.status_code, 200)
        self.assertEqual(list_response.json(), [])
        self.assertEqual(update_response.status_code, 404)

    def test_telegram_patch_preserves_hidden_bot_token(self):
        config, label = validate_channel_config(
            NotificationChannel.Provider.TELEGRAM,
            {"bot_token": "123456789:abcdefghijklmnopqrstuvwxyz", "chat_id": "-100123456789"},
        )
        channel = NotificationChannel(
            user=self.user,
            name="Telegram",
            provider=NotificationChannel.Provider.TELEGRAM,
            destination_label=label,
        )
        channel.set_config(config)
        channel.save()
        self.client.force_login(self.user)

        response = self.client.patch(
            f"/api/notifications/channels/{channel.id}",
            data={"config": {"bot_token": "", "chat_id": "-100987654321"}},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        channel.refresh_from_db()
        self.assertEqual(channel.get_config()["bot_token"], "123456789:abcdefghijklmnopqrstuvwxyz")
        self.assertEqual(channel.get_config()["chat_id"], "-100987654321")
        self.assertNotIn("abcdefghijklmnopqrstuvwxyz", response.content.decode())

    @patch("apps.notifications.api.send_test_notification", return_value=(True, ""))
    def test_channel_test_api_records_result(self, send_test):
        channel = self.create_discord_channel()
        self.client.force_login(self.user)

        response = self.client.post(f"/api/notifications/channels/{channel.id}/test")

        self.assertEqual(response.status_code, 200)
        channel.refresh_from_db()
        self.assertTrue(channel.last_test_success)
        self.assertIsNotNone(channel.last_tested_at)
        send_test.assert_called_once_with(channel)

    def test_rule_api_validates_filters_and_scopes_exclusions(self):
        channel = self.create_discord_channel()
        excluded = MediaItem.objects.create(
            media_type=MediaItem.MediaType.MOVIE,
            title="Excluded Movie",
            primary_provider="tmdb",
            primary_provider_id="550",
        )
        TrackingEntry.objects.create(user=self.user, media=excluded, status=TrackingEntry.Status.PLANNED)
        other_media = MediaItem.objects.create(
            media_type=MediaItem.MediaType.MOVIE,
            title="Other Movie",
            primary_provider="tmdb",
            primary_provider_id="551",
        )
        self.client.force_login(self.user)

        response = self.client.post(
            "/api/notifications/rules",
            data={
                "name": "영화 요약",
                "channel_id": channel.id,
                "delivery_mode": "daily_digest",
                "digest_time": "08:30",
                "digest_days_ahead": 1,
                "media_types": ["movie"],
                "event_kinds": ["release"],
                "tracking_statuses": ["planned"],
                "excluded_media_ids": [excluded.id],
            },
            content_type="application/json",
        )
        invalid = self.client.post(
            "/api/notifications/rules",
            data={
                "name": "잘못된 규칙",
                "channel_id": channel.id,
                "media_types": ["comic"],
                "event_kinds": ["release"],
                "tracking_statuses": ["planned"],
                "excluded_media_ids": [other_media.id],
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["delivery_mode"], "daily_digest")
        self.assertEqual(payload["digest_time"], "08:30")
        self.assertEqual(payload["excluded_media_ids"], [excluded.id])
        self.assertEqual(invalid.status_code, 400)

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
        self.assertIn("한국 극장 개봉", send.call_args.kwargs["body"])
        self.assertNotIn("09:00", send.call_args.kwargs["body"])
        self.assertNotIn("시간 미정", send.call_args.kwargs["body"])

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

    @patch("apps.notifications.sender.httpx.post")
    def test_discord_notification_uses_embed_with_thumbnail(self, post):
        channel = self.create_discord_channel()
        post.return_value.status_code = 204

        success, error = send_notification(
            channel,
            title="🔔 방영 예정 알림 - Notification Anime",
            body="**Notification Anime**의 에피소드 4가 오늘 23:56에 방영될 예정이에요.",
            image_url="https://images.example.com/notification-anime.jpg",
        )

        self.assertTrue(success)
        self.assertEqual(error, "")
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["allowed_mentions"], {"parse": []})
        self.assertEqual(payload["embeds"][0]["title"], "🔔 방영 예정 알림 - Notification Anime")
        self.assertEqual(
            payload["embeds"][0]["thumbnail"],
            {"url": "https://images.example.com/notification-anime.jpg"},
        )

    @patch("apprise.Apprise")
    def test_apprise_delivery_receives_title_and_markdown_body(self, apprise_client):
        client = apprise_client.return_value
        client.add.return_value = True
        client.notify.return_value = True

        success, error = send_apprise_url(
            "tgram://token/chat",
            title="🔔 방영 예정 알림 - Notification Anime",
            body="**Notification Anime**의 에피소드 4가 오늘 23:56에 방영될 예정이에요.",
        )

        self.assertTrue(success)
        self.assertEqual(error, "")
        client.notify.assert_called_once()
        self.assertEqual(
            client.notify.call_args.kwargs["title"],
            "🔔 방영 예정 알림 - Notification Anime",
        )
        self.assertEqual(client.notify.call_args.kwargs["body_format"].value, "markdown")

    @patch("apps.notifications.sender.httpx.post")
    def test_slack_notification_uses_header_and_accessory_image(self, post):
        config, label = validate_channel_config(
            NotificationChannel.Provider.SLACK,
            {"webhook_url": "https://hooks.slack.com/services/TEAM/BOT/abcdefghijklmnopqrstuvwxyz"},
        )
        channel = NotificationChannel(
            user=self.user,
            name="Slack",
            provider=NotificationChannel.Provider.SLACK,
            destination_label=label,
        )
        channel.set_config(config)
        channel.save()
        post.return_value.status_code = 200

        success, error = send_notification(
            channel,
            title="🔔 방영 예정 알림 - Notification Anime",
            body="**Notification Anime**의 에피소드 4가 오늘 23:56에 방영될 예정이에요.",
            image_url="https://images.example.com/notification-anime.jpg",
        )

        self.assertTrue(success)
        self.assertEqual(error, "")
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["text"], "🔔 방영 예정 알림 - Notification Anime")
        self.assertEqual(payload["blocks"][0]["text"]["text"], payload["text"])
        self.assertEqual(payload["blocks"][1]["text"]["text"], "*Notification Anime*의 에피소드 4가 오늘 23:56에 방영될 예정이에요.")
        self.assertEqual(
            payload["blocks"][1]["accessory"]["image_url"],
            "https://images.example.com/notification-anime.jpg",
        )

    @patch("apps.notifications.sender.httpx.post")
    def test_ntfy_notification_uses_title_markdown_and_attachment(self, post):
        config, label = validate_channel_config(
            NotificationChannel.Provider.NTFY,
            {"server_url": "https://ntfy.sh", "topic": "plot_updates", "token": "tk_secret"},
        )
        channel = NotificationChannel(
            user=self.user,
            name="ntfy",
            provider=NotificationChannel.Provider.NTFY,
            destination_label=label,
        )
        channel.set_config(config)
        channel.save()
        post.return_value.status_code = 200

        success, error = send_notification(
            channel,
            title="🔔 방영 예정 알림 - Notification Anime",
            body="**Notification Anime**의 에피소드 4가 오늘 23:56에 방영될 예정이에요.",
            image_url="https://images.example.com/notification-anime.jpg",
        )

        self.assertTrue(success)
        self.assertEqual(error, "")
        self.assertEqual(post.call_args.args[0], "https://ntfy.sh")
        self.assertEqual(post.call_args.kwargs["headers"], {"Authorization": "Bearer tk_secret"})
        self.assertEqual(
            post.call_args.kwargs["json"],
            {
                "topic": "plot_updates",
                "title": "🔔 방영 예정 알림 - Notification Anime",
                "message": "**Notification Anime**의 에피소드 4가 오늘 23:56에 방영될 예정이에요.",
                "markdown": True,
                "attach": "https://images.example.com/notification-anime.jpg",
            },
        )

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

    @override_settings(PLOT_NOTIFICATION_RETRY_SECONDS=30, PLOT_NOTIFICATION_MAX_ATTEMPTS=3)
    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_date_only_release_is_sent_until_the_end_of_its_day_and_never_after(self, send):
        channel = self.create_discord_channel(lead_minutes=60)
        self.event.delete()
        release_day = timezone.localdate()
        ReleaseEvent.objects.create(
            media=self.media, source="tmdb", source_event_id="release-day-only", kind=ReleaseEvent.Kind.RELEASE,
            episode_number=None, label="극장 개봉", **date_only_fields(release_day),
        )
        midnight = timezone.make_aware(datetime.combine(release_day + timedelta(days=1), time.min))
        next_day = dispatch_due_release_notifications(now=midnight)
        last_minute = dispatch_due_release_notifications(now=midnight - timedelta(minutes=1))
        self.assertEqual((next_day.sent_count, last_minute.sent_count), (0, 1))

        # A notification time just before midnight gets no grace past it, for a new or a failed delivery.
        ReleaseNotificationDelivery.objects.all().delete()
        NotificationRule.objects.filter(channel=channel).update(date_only_time=time(23, 55))
        after_midnight = dispatch_due_release_notifications(now=midnight + timedelta(minutes=5))
        send.return_value = (False, "전송 실패")
        failed = dispatch_due_release_notifications(now=midnight - timedelta(minutes=4))
        retry = dispatch_due_release_notifications(now=midnight + timedelta(minutes=5))
        self.assertEqual([after_midnight.discovered_count, failed.failed_count, retry.failed_count], [0, 1, 0])
        self.assertEqual(ReleaseNotificationDelivery.objects.get().attempt_count, 1)

    @patch("apps.notifications.delivery.send_notification", return_value=(True, ""))
    def test_date_only_release_keeps_its_day_after_the_server_time_zone_changes(self, send):
        self.event.delete()
        release_day = date(2028, 2, 28)
        # Saved in Kiritimati (UTC+14); in Honolulu (UTC-10) the stored time reads 09:00 on the 27th.
        with override_settings(TIME_ZONE="Pacific/Kiritimati"):
            ReleaseEvent.objects.create(
                media=self.media, source="tmdb", source_event_id="moved-zone", kind=ReleaseEvent.Kind.RELEASE,
                episode_number=None, label="극장 개봉", **date_only_fields(release_day),
            )

        with override_settings(TIME_ZONE="Pacific/Honolulu"):
            def at(day, hour, minute=0):
                return timezone.make_aware(datetime.combine(day, time(hour, minute)))

            day_before = release_day - timedelta(days=1)
            # Settled before the fixed dates below, not before the real today, so the test runs on any date.
            channel = self.create_discord_channel()
            self.settle(channel, at=at(day_before, 0))
            self.assertEqual(dispatch_due_release_notifications(now=at(day_before, 10)).sent_count, 0)
            self.assertEqual(dispatch_due_release_notifications(now=at(release_day, 10)).sent_count, 1)
            self.assertIn("오늘", send.call_args.kwargs["body"])

            channel.delete()
            digest = self.create_discord_channel(delivery_mode=NotificationRule.DeliveryMode.DAILY_DIGEST)
            self.settle(digest, at=at(day_before, 0))
            self.assertEqual(dispatch_due_release_notifications(now=at(day_before, 9, 30)).sent_count, 0)
            self.assertEqual(dispatch_due_release_notifications(now=at(release_day, 9, 30)).sent_count, 1)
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

    @patch("apps.notifications.api.send_test_notification", return_value=(True, ""))
    def test_only_a_real_settings_change_moves_the_change_time(self, send_test):
        channel = self.create_discord_channel(lead_minutes=60)
        rule = channel.rules.get()
        rule.excluded_media.add(self.media)
        self.settle(channel)
        settled_at = channel.updated_at
        self.client.force_login(self.user)

        def change_times():
            channel.refresh_from_db()
            rule.refresh_from_db()
            return channel.updated_at, rule.updated_at

        response = self.client.post(f"/api/notifications/channels/{channel.id}/test")
        self.assertEqual(response.status_code, 200)
        send_test.assert_called_once()
        # Saving what is already there, the way the settings screen does, is not a change either.
        same = [
            self.client.post(
                f"/api/notifications/channels/{channel.id}/enabled",
                data={"enabled": True, "rule_id": rule.id, "rule_patch": {"lead_minutes": 60}},
                content_type="application/json",
            ),
            self.client.patch(
                f"/api/notifications/channels/{channel.id}", data={"name": "Discord"}, content_type="application/json",
            ),
            self.client.patch(
                f"/api/notifications/rules/{rule.id}",
                data={"lead_minutes": 60, "excluded_media_ids": [self.media.id]}, content_type="application/json",
            ),
        ]
        self.assertEqual([response.status_code for response in same], [200, 200, 200])
        self.assertEqual(change_times(), (settled_at, settled_at))

        # Unexcluding a work widens the rule, so it counts as a change even with nothing else sent.
        self.client.patch(
            f"/api/notifications/rules/{rule.id}", data={"excluded_media_ids": []}, content_type="application/json",
        )
        channel_changed, rule_changed = change_times()
        self.assertEqual(channel_changed, settled_at)
        self.assertGreater(rule_changed, settled_at)
        self.assertFalse(rule.excluded_media.exists())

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

    def test_apprise_urls_are_built_from_validated_provider_fields(self):
        config, label = validate_channel_config(
            NotificationChannel.Provider.EMAIL,
            {
                "smtp_host": "smtp.example.com",
                "smtp_port": 465,
                "security": "ssl",
                "username": "plot@example.com",
                "password": "secret",
                "from_email": "plot@example.com",
                "to_email": "viewer@example.com",
            },
        )
        email = NotificationChannel(
            user=self.user,
            name="Email",
            provider=NotificationChannel.Provider.EMAIL,
            destination_label=label,
        )
        email.set_config(config)
        email.save()
        email_url = build_apprise_url(email)
        self.assertTrue(email_url.startswith("mailtos://smtp.example.com:465?"))
        self.assertIn("mode=ssl", email_url)
        self.assertIn("to=viewer%40example.com", email_url)

    def test_provider_configs_build_apprise_urls(self):
        home_assistant_token = f"01234567.{'a' * 64}"
        cases = [
            (
                NotificationChannel.Provider.TELEGRAM,
                {"bot_token": "123456789:abcdefghijklmnopqrstuvwxyz", "chat_id": "-100123456789"},
                "tgram://123456789:abcdefghijklmnopqrstuvwxyz/-100123456789/",
            ),
            (
                NotificationChannel.Provider.GOOGLE_CHAT,
                {
                    "webhook_url": (
                        "https://chat.googleapis.com/v1/spaces/AAAAkM/messages"
                        "?key=AIzaSSjMm-WEfqKqqsHI&token=O7bnyri_WEXKcyFk%3D"
                    )
                },
                "gchat://AAAAkM/AIzaSSjMm-WEfqKqqsHI/O7bnyri_WEXKcyFk%3D/",
            ),
            (
                NotificationChannel.Provider.MATTERMOST,
                {"webhook_url": "https://mattermost.example.com/plot/hooks/abcdefghijklmnopqrstuvwxyz"},
                "mmosts://mattermost.example.com/plot/abcdefghijklmnopqrstuvwxyz/",
            ),
            (
                NotificationChannel.Provider.GOTIFY,
                {"server_url": "https://gotify.example.com/notify", "token": "gotify-secret"},
                "gotifys://gotify.example.com/notify/gotify-secret/",
            ),
            (
                NotificationChannel.Provider.PUSHOVER,
                {
                    "user_key": "uQiRzpo4DXghDmr9QzzfQu27cmVRsG",
                    "app_token": "azGDORePK8gMaC0QOYAMyEEuzJnyUi",
                },
                "pover://uQiRzpo4DXghDmr9QzzfQu27cmVRsG@azGDORePK8gMaC0QOYAMyEEuzJnyUi/",
            ),
            (
                NotificationChannel.Provider.PUSHBULLET,
                {"token": "o.abcdefghijklmnopqrstuvwxyz1234567890"},
                "pbul://o.abcdefghijklmnopqrstuvwxyz1234567890/",
            ),
            (
                NotificationChannel.Provider.APPRISE_API,
                {"server_url": "https://notify.example.com/api", "token": "plot-token"},
                "apprises://notify.example.com/api/plot-token/",
            ),
            (
                NotificationChannel.Provider.APPRISE,
                {"service_url": "discord://1234567890/abcdefghijklmnopqrstuvwxyz_123456"},
                "discord://1234567890/abcdefghijklmnopqrstuvwxyz_123456",
            ),
            (
                NotificationChannel.Provider.BARK,
                {"server_url": "https://api.day.app", "device_key": "abcdefghijklmnopqrstuvwx"},
                "barks://api.day.app/abcdefghijklmnopqrstuvwx?",
            ),
            (
                NotificationChannel.Provider.CHANIFY,
                {"token": "abcdefghijklmnopqrstuvwx"},
                "chanify://abcdefghijklmnopqrstuvwx/",
            ),
            (
                NotificationChannel.Provider.GUILDED,
                {"webhook_url": "https://media.guilded.gg/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz"},
                "guilded://1234567890/abcdefghijklmnopqrstuvwxyz/",
            ),
            (
                NotificationChannel.Provider.HOME_ASSISTANT,
                {
                    "server_url": "https://home.example.com",
                    "access_token": home_assistant_token,
                    "target": "mobile_app_phone",
                },
                f"hassios://home.example.com/{home_assistant_token}/mobile_app_phone/",
            ),
            (
                NotificationChannel.Provider.IFTTT,
                {"webhook_key": "abcdefghijklmnopqrstuvwxyz", "event": "plot_release"},
                "ifttt://abcdefghijklmnopqrstuvwxyz@plot_release/",
            ),
            (
                NotificationChannel.Provider.MATRIX,
                {
                    "server_url": "https://matrix.example.com",
                    "access_token": "abcdefghijklmnopqrstuvwxyz",
                    "room": "#plot:matrix.example.com",
                },
                "matrixs://abcdefghijklmnopqrstuvwxyz@matrix.example.com/%23plot%3Amatrix.example.com?",
            ),
            (
                NotificationChannel.Provider.ROCKET_CHAT,
                {"webhook_url": "https://chat.example.com/hooks/abcd/12345"},
                "rockets://abcd%2F12345@chat.example.com/",
            ),
            (
                NotificationChannel.Provider.SYNOLOGY_CHAT,
                {"server_url": "https://chat.example.com", "token": "abcdefghijklmnopqrstuvwxyz"},
                "synologys://chat.example.com/abcdefghijklmnopqrstuvwxyz/",
            ),
            (
                NotificationChannel.Provider.WEBEX,
                {"access_token": "abcdefghijklmnopqrstuvwxyz", "room_id": "room-id"},
                "wxteams://abcdefghijklmnopqrstuvwxyz/room-id/",
            ),
        ]

        for provider, raw_config, expected_prefix in cases:
            with self.subTest(provider=provider):
                config, label = validate_channel_config(provider, raw_config)
                channel = NotificationChannel(
                    user=self.user,
                    name=provider,
                    provider=provider,
                    destination_label=label,
                )
                channel.set_config(config)
                channel.save()
                self.assertTrue(build_apprise_url(channel).startswith(expected_prefix))
                self.assertEqual(set(config), set(CHANNEL_CONFIG_KEYS[provider]))
                if provider == NotificationChannel.Provider.APPRISE:
                    self.assertEqual(label, "Apprise URL · discord")

    def test_additional_provider_configs_reject_invalid_targets(self):
        invalid_configs = [
            (NotificationChannel.Provider.NTFY, {"server_url": "https://ntfy.sh", "topic": "bad/topic"}),
            (NotificationChannel.Provider.SLACK, {"webhook_url": "https://example.com/services/T/B/secret"}),
            (
                NotificationChannel.Provider.GOOGLE_CHAT,
                {"webhook_url": "https://example.com/v1/spaces/space/messages?key=key&token=token"},
            ),
            (NotificationChannel.Provider.MATTERMOST, {"webhook_url": "https://mattermost.example.com/api/posts"}),
            (NotificationChannel.Provider.GOTIFY, {"server_url": "ftp://gotify.example.com", "token": "secret"}),
            (NotificationChannel.Provider.PUSHOVER, {"user_key": "short", "app_token": "also-short"}),
            (NotificationChannel.Provider.PUSHBULLET, {"token": "short"}),
            (
                NotificationChannel.Provider.BARK,
                {"server_url": "https://api.day.app", "device_key": "bad/device"},
            ),
            (
                NotificationChannel.Provider.GUILDED,
                {"webhook_url": "https://example.com/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz"},
            ),
            (
                NotificationChannel.Provider.MATRIX,
                {
                    "server_url": "https://matrix.example.com",
                    "access_token": "abcdefghijklmnopqrstuvwxyz",
                    "room": "plot:matrix.example.com",
                },
            ),
            (
                NotificationChannel.Provider.ROCKET_CHAT,
                {"webhook_url": "https://chat.example.com/api/v1/chat.postMessage"},
            ),
        ]

        for provider, config in invalid_configs:
            with self.subTest(provider=provider), self.assertRaises(NotificationConfigurationError):
                validate_channel_config(provider, config)

    def test_config_with_keys_the_provider_does_not_take_is_rejected(self):
        # The old one-line Apprise URL form is one of them.
        for provider, config in (
            (NotificationChannel.Provider.BARK, {"service_url": "barks://api.day.app/abcdefghijklmnopqrstuvwx"}),
            (
                NotificationChannel.Provider.NTFY,
                {"server_url": "https://ntfy.sh", "topic": "plot_updates", "access_token": "tk_secret"},
            ),
        ):
            with self.subTest(provider=provider), self.assertRaises(NotificationConfigurationError):
                validate_channel_config(provider, config)

    def test_direct_providers_keep_only_their_config_keys(self):
        self.assertEqual(set(DIRECT_SENDERS), DIRECT_PROVIDERS)
        for provider, config in (
            (
                NotificationChannel.Provider.DISCORD,
                {"webhook_url": "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz_123456"},
            ),
            (NotificationChannel.Provider.NTFY, {"server_url": "https://ntfy.sh", "topic": "plot_updates"}),
            (
                NotificationChannel.Provider.SLACK,
                {"webhook_url": "https://hooks.slack.com/services/T12345678/B12345678/abcdefghijklmnopqrstuvwxyz"},
            ),
        ):
            with self.subTest(provider=provider):
                normalized, _label = validate_channel_config(provider, config)
                self.assertEqual(set(normalized), set(CHANNEL_CONFIG_KEYS[provider]))

    def test_channel_toggle_updates_channel_and_rule_together(self):
        self.client.force_login(self.user)
        channel = self.create_discord_channel()
        rule = channel.rules.first()
        for enabled in (False, True):
            response = self.client.post(
                f"/api/notifications/channels/{channel.id}/enabled",
                data={"enabled": enabled, "rule_id": rule.id}, content_type="application/json",
            )
            self.assertEqual(response.status_code, 200)
            channel.refresh_from_db()
            rule.refresh_from_db()
            self.assertEqual(channel.enabled, enabled)
            self.assertEqual(rule.enabled, enabled)

    def test_channel_toggle_updates_rule_settings_in_same_transaction(self):
        self.client.force_login(self.user)
        channel = self.create_discord_channel()
        rule = channel.rules.first()
        response = self.client.post(
            f"/api/notifications/channels/{channel.id}/enabled",
            data={
                "enabled": False,
                "rule_id": rule.id,
                "rule_patch": {
                    "name": "주말 공개 알림",
                    "lead_minutes": 180,
                    "enabled": True,
                },
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        channel.refresh_from_db()
        rule.refresh_from_db()
        self.assertFalse(channel.enabled)
        self.assertFalse(rule.enabled)
        self.assertEqual(rule.name, "주말 공개 알림")
        self.assertEqual(rule.lead_minutes, 180)

    def test_channel_and_rule_settings_roll_back_together_on_invalid_patch(self):
        self.client.force_login(self.user)
        channel = self.create_discord_channel()
        rule = channel.rules.first()
        original_name = rule.name

        response = self.client.post(
            f"/api/notifications/channels/{channel.id}/enabled",
            data={
                "enabled": False,
                "rule_id": rule.id,
                "rule_patch": {"name": "저장되면 안 되는 이름", "excluded_media_ids": [999999]},
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)
        channel.refresh_from_db()
        rule.refresh_from_db()
        self.assertTrue(channel.enabled)
        self.assertEqual(rule.name, original_name)

    def test_channel_toggle_rejects_rule_from_another_channel_without_changes(self):
        self.client.force_login(self.user)
        channel = self.create_discord_channel()
        other = self.create_discord_channel()
        response = self.client.post(
            f"/api/notifications/channels/{channel.id}/enabled",
            data={"enabled": False, "rule_id": other.rules.first().id}, content_type="application/json",
        )
        self.assertEqual(response.status_code, 404)
        channel.refresh_from_db()
        self.assertTrue(channel.enabled)

    def test_channel_toggle_rolls_back_channel_if_rule_save_fails(self):
        self.client.force_login(self.user)
        channel = self.create_discord_channel()
        rule = channel.rules.first()
        with patch.object(NotificationRule, "save", side_effect=RuntimeError("save failed")):
            with self.assertRaises(RuntimeError):
                self.client.post(
                    f"/api/notifications/channels/{channel.id}/enabled",
                    data={"enabled": False, "rule_id": rule.id}, content_type="application/json",
                )
        channel.refresh_from_db()
        self.assertTrue(channel.enabled)


class LegacyAppriseUrlMigrationTests(TransactionTestCase):
    migrate_from = ("notifications", "0006_add_apprise_url_provider")
    migrate_to = ("notifications", "0007_legacy_apprise_urls")

    def test_a_channel_stored_as_one_apprise_url_becomes_an_apprise_url_channel(self):
        user = get_user_model().objects.create_user(username="legacy-apprise")
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        OldChannel = executor.loader.project_state([self.migrate_from]).apps.get_model("notifications", "NotificationChannel")
        legacy_url = "matrixs://token@matrix.example.com/%23plot%3Amatrix.example.com"
        fields = {"server_url": "https://api.day.app", "device_key": "abcdefghijklmnopqrstuvwx"}
        legacy = OldChannel.objects.create(
            user_id=user.pk, name="Matrix", provider="matrix", destination_label="Matrix · Apprise",
            encrypted_config=encrypt_json({"service_url": legacy_url}),
        )
        current = OldChannel.objects.create(
            user_id=user.pk, name="Bark", provider="bark", destination_label="Bark · …qrstuvwx",
            encrypted_config=encrypt_json(fields),
        )
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            legacy = NotificationChannel.objects.get(pk=legacy.pk)
            self.assertEqual(legacy.provider, NotificationChannel.Provider.APPRISE)
            self.assertEqual(decrypt_json(legacy.encrypted_config), {"service_url": legacy_url})
            self.assertEqual(legacy.destination_label, "Apprise URL · matrixs")
            self.assertEqual(build_apprise_url(legacy), legacy_url)
            current = NotificationChannel.objects.get(pk=current.pk)
            self.assertEqual((current.provider, decrypt_json(current.encrypted_config)), ("bark", fields))
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
