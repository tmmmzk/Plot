"""Exercise setting up notification channels and what they send through the API."""

from datetime import UTC, date, datetime, time, timedelta
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase
from django.utils import timezone

from apps.media.models import MediaItem, TrackingEntry

from .models import NotificationChannel, NotificationSettings
from .test_support import NotificationTestCase


class ChannelApiTests(NotificationTestCase):
    def test_create_channel_api_encrypts_secrets_and_creates_default_settings(self):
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
        self.assertEqual(payload["name"], "거실 Discord")
        notification_settings = NotificationSettings.objects.get(user=self.user)
        self.assertEqual((notification_settings.release_enabled, notification_settings.digest_enabled), (True, False))
        self.assertEqual(notification_settings.lead_minutes, 60)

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

    def patch_settings(self, values):
        return self.client.patch("/api/notifications/settings", data=values, content_type="application/json")

    def test_settings_save_both_kinds_and_the_excluded_works(self):
        self.create_discord_channel()
        excluded = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Excluded Movie", primary_provider="tmdb", primary_provider_id="550")
        TrackingEntry.objects.create(user=self.user, media=excluded, status=TrackingEntry.Status.PLANNED)
        self.client.force_login(self.user)

        response = self.patch_settings({
            "release_enabled": True, "lead_minutes": 180, "digest_enabled": True, "digest_time": "08:30",
            "excluded_media_ids": [excluded.id],
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "release_enabled": True, "lead_minutes": 180, "digest_enabled": True, "digest_time": "08:30",
            "excluded_media_ids": [excluded.id],
        })
        self.assertEqual(self.client.get("/api/notifications/settings").json(), response.json())

    def test_settings_are_made_for_a_user_without_any(self):
        self.client.force_login(self.user)

        response = self.client.get("/api/notifications/settings")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["release_enabled"], True)
        self.assertTrue(NotificationSettings.objects.filter(user=self.user).exists())

    def test_settings_refuse_a_lead_past_a_week(self):
        self.create_discord_channel()
        self.client.force_login(self.user)
        self.assertEqual(self.patch_settings({"lead_minutes": 10_081}).status_code, 400)
        self.assertEqual(self.notification_settings.lead_minutes, 60)

    def test_settings_cannot_exclude_a_work_outside_the_users_library(self):
        self.create_discord_channel()
        other_media = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Other Movie", primary_provider="tmdb", primary_provider_id="551")
        self.client.force_login(self.user)
        self.assertEqual(self.patch_settings({"excluded_media_ids": [other_media.id]}).status_code, 400)
        self.assertFalse(self.notification_settings.excluded_media.exists())

    def settled_channel_with_an_exclusion(self):
        channel = self.create_discord_channel(lead_minutes=60)
        self.notification_settings.excluded_media.add(self.media)
        self.settle(channel)
        self.client.force_login(self.user)
        return channel, channel.updated_at

    def change_times(self, channel):
        channel.refresh_from_db()
        return channel.updated_at, self.notification_settings.updated_at

    @patch("apps.notifications.api.send_test_notification", return_value=(True, ""))
    def test_a_test_send_or_saving_unchanged_settings_keeps_the_change_time(self, send_test):
        channel, settled_at = self.settled_channel_with_an_exclusion()

        self.assertEqual(self.client.post(f"/api/notifications/channels/{channel.id}/test").status_code, 200)
        send_test.assert_called_once()
        # Saving what is already there is not a change either.
        self.assertEqual(self.patch_settings({"lead_minutes": 60}).status_code, 200)
        self.assertEqual(self.patch_settings({"lead_minutes": 60, "excluded_media_ids": [self.media.id]}).status_code, 200)
        self.assertEqual(self.client.patch(
            f"/api/notifications/channels/{channel.id}", data={"enabled": True}, content_type="application/json",
        ).status_code, 200)

        self.assertEqual(self.change_times(channel), (settled_at, settled_at))

    def test_unexcluding_a_work_is_a_change_to_the_settings(self):
        channel, settled_at = self.settled_channel_with_an_exclusion()

        # It widens what is sent, so it counts as a change even with nothing else sent.
        self.patch_settings({"excluded_media_ids": []})

        channel_changed, settings_changed = self.change_times(channel)
        self.assertEqual(channel_changed, settled_at)
        self.assertGreater(settings_changed, settled_at)
        self.assertFalse(self.notification_settings.excluded_media.exists())

    def test_a_channel_switches_off_and_on(self):
        self.client.force_login(self.user)
        channel = self.create_discord_channel()
        for enabled in (False, True):
            response = self.client.patch(
                f"/api/notifications/channels/{channel.id}", data={"enabled": enabled}, content_type="application/json",
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["enabled"], enabled)
            channel.refresh_from_db()
            self.assertEqual(channel.enabled, enabled)


class RuleMergeMigrationTests(TransactionTestCase):
    """0009 folds each user's per-channel rules into one set of settings."""

    media = ("media", "0071_unique_release_episode")
    before = ("notifications", "0007_legacy_apprise_urls")
    after = ("notifications", "0010_remove_notification_rules")

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_the_switched_on_channels_decide_and_nothing_new_arrives(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.media, self.before])
        old = executor.loader.project_state([self.media, self.before]).apps
        user = old.get_model(*settings.AUTH_USER_MODEL.split(".")).objects.create(username="merged")
        Media = old.get_model("media", "MediaItem")
        quiet, loud, hidden = (Media.objects.create(title=title, slug=title, media_type="anime") for title in ("quiet", "loud", "hidden"))
        Channel = old.get_model("notifications", "NotificationChannel")
        Rule = old.get_model("notifications", "NotificationRule")

        def channel_with_rule(name, *, enabled=True, rule_enabled=True, **rule):
            channel = Channel.objects.create(
                user=user, name=name, provider="discord", encrypted_config="", destination_label=name, enabled=enabled,
            )
            return channel, Rule.objects.create(channel=channel, name=name, enabled=rule_enabled, **rule)

        alerts, alerts_rule = channel_with_rule("alerts", lead_minutes=30)
        alerts_rule.excluded_media.add(quiet)
        digest, digest_rule = channel_with_rule("digest", delivery_mode="daily_digest", digest_time=time(8, 0))
        digest_rule.excluded_media.add(loud)
        off, off_rule = channel_with_rule("off", enabled=False, lead_minutes=600)
        off_rule.excluded_media.add(hidden)
        channel_with_rule("rule off", rule_enabled=False, lead_minutes=600)
        Channel.objects.create(user=user, name="no rule", provider="discord", encrypted_config="", destination_label="no rule")
        # One that keeps sending what it sent: nothing about it changes, so the deploy holds nothing of it back.
        steady_user = old.get_model(*settings.AUTH_USER_MODEL.split(".")).objects.create(username="steady")
        steady = Channel.objects.create(user=steady_user, name="steady", provider="discord", encrypted_config="", destination_label="steady")
        Rule.objects.create(channel=steady, name="steady", lead_minutes=30)
        long_ago = datetime(2026, 10, 1, tzinfo=UTC)
        Channel.objects.update(updated_at=long_ago)
        Rule.objects.update(updated_at=long_ago)
        Rule.objects.filter(pk=digest_rule.pk).update(updated_at=long_ago + timedelta(days=1))
        # Sent while the rule still sent to "off", before it was moved to "alerts".
        event = old.get_model("media", "ReleaseEvent").objects.create(
            media=quiet, source="anilist", source_event_id="moved", episode_number=1, airs_at=datetime(2026, 11, 4, 12, tzinfo=UTC),
        )
        entry = old.get_model("media", "TrackingEntry").objects.create(user=user, media=quiet, status="in_progress", kind="work")
        old.get_model("notifications", "ReleaseNotificationDelivery").objects.create(
            channel=off, rule=alerts_rule, release_event=event, tracking_entry=entry,
            scheduled_for=event.airs_at, status="sent",
        )
        old.get_model("notifications", "DigestNotificationDelivery").objects.create(
            rule=digest_rule, digest_date=date(2026, 11, 4), target_date=date(2026, 11, 4),
            scheduled_for=datetime(2026, 11, 4, 8, tzinfo=UTC), status="sent",
        )

        migrated_at = timezone.now()
        executor = MigrationExecutor(connection)
        executor.migrate([self.after])

        current = executor.loader.project_state([self.media, self.after]).apps
        merged = current.get_model("notifications", "NotificationSettings").objects.get(user_id=user.id)
        self.assertEqual(
            (merged.release_enabled, merged.lead_minutes, merged.digest_enabled, merged.digest_time),
            (True, 30, True, time(8, 0)),
        )
        self.assertEqual({media.id for media in merged.excluded_media.all()}, {quiet.id, loud.id, hidden.id})
        channels = current.get_model("notifications", "NotificationChannel").objects
        self.assertEqual(
            dict(channels.values_list("name", "enabled")),
            {"alerts": True, "digest": True, "off": False, "rule off": False, "no rule": False, "steady": True},
        )
        # The settings keep their rules' last change; only channels that now send something else count as changed.
        self.assertEqual(merged.updated_at, long_ago + timedelta(days=1))
        changed = {name for name, updated_at in channels.values_list("name", "updated_at") if updated_at >= migrated_at}
        self.assertEqual(changed, {"alerts", "digest"})
        steady_settings = current.get_model("notifications", "NotificationSettings").objects.get(user_id=steady_user.id)
        self.assertEqual((steady_settings.lead_minutes, steady_settings.updated_at), (30, long_ago))
        self.assertEqual(
            list(current.get_model("notifications", "DigestNotificationDelivery").objects.values_list("channel_id", "status")),
            [(digest.id, "sent")],
        )
        self.assertEqual(
            list(current.get_model("notifications", "ReleaseNotificationDelivery").objects.values_list("channel_id", "release_event_id")),
            [(alerts.id, event.id)],
        )
