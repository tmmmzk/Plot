"""Exercise setting up notification channels and their rules through the API."""

from unittest.mock import patch

from django.contrib.auth import get_user_model

from apps.media.models import MediaItem, TrackingEntry

from .models import NotificationChannel, NotificationRule
from .test_support import NotificationTestCase


class ChannelApiTests(NotificationTestCase):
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
        update_response = self.client.post(
            f"/api/notifications/channels/{channel.id}/enabled",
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

    def patch_rule(self, channel, values, **fields):
        return self.client.post(
            f"/api/notifications/channels/{channel.id}/enabled",
            data={"enabled": True, "rule_id": channel.rules.get().id, "rule_patch": values, **fields},
            content_type="application/json",
        )

    def test_a_rule_saves_its_digest_and_filters(self):
        channel = self.create_discord_channel()
        excluded = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Excluded Movie", primary_provider="tmdb", primary_provider_id="550")
        TrackingEntry.objects.create(user=self.user, media=excluded, status=TrackingEntry.Status.PLANNED)
        self.client.force_login(self.user)

        response = self.patch_rule(channel, {
            "name": "영화 요약", "delivery_mode": "daily_digest", "digest_time": "08:30", "digest_days_ahead": 1,
            "media_types": ["movie"], "event_kinds": ["release"], "tracking_statuses": ["planned"], "excluded_media_ids": [excluded.id],
        })

        self.assertEqual(response.status_code, 200)
        payload = response.json()["rule"]
        self.assertEqual((payload["delivery_mode"], payload["digest_time"]), ("daily_digest", "08:30"))
        self.assertEqual(payload["excluded_media_ids"], [excluded.id])

    def test_a_rule_refuses_an_unknown_media_type(self):
        channel = self.create_discord_channel()
        self.client.force_login(self.user)
        self.assertEqual(self.patch_rule(channel, {"media_types": ["invalid"]}).status_code, 400)

    def test_a_rule_cannot_exclude_a_work_outside_the_users_library(self):
        channel = self.create_discord_channel()
        other_media = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Other Movie", primary_provider="tmdb", primary_provider_id="551")
        self.client.force_login(self.user)
        self.assertEqual(self.patch_rule(channel, {"excluded_media_ids": [other_media.id]}).status_code, 400)
        self.assertFalse(channel.rules.get().excluded_media.exists())

    def settled_channel_with_an_exclusion(self):
        channel = self.create_discord_channel(lead_minutes=60)
        channel.rules.get().excluded_media.add(self.media)
        self.settle(channel)
        self.client.force_login(self.user)
        return channel, channel.updated_at

    def change_times(self, channel):
        channel.refresh_from_db()
        return channel.updated_at, channel.rules.get().updated_at

    @patch("apps.notifications.api.send_test_notification", return_value=(True, ""))
    def test_a_test_send_or_saving_unchanged_settings_keeps_the_change_time(self, send_test):
        channel, settled_at = self.settled_channel_with_an_exclusion()

        self.assertEqual(self.client.post(f"/api/notifications/channels/{channel.id}/test").status_code, 200)
        send_test.assert_called_once()
        # Saving what is already there, the way the settings screen does, is not a change either.
        self.assertEqual(self.patch_rule(channel, {"lead_minutes": 60}).status_code, 200)
        self.assertEqual(self.patch_rule(channel, {"lead_minutes": 60, "excluded_media_ids": [self.media.id]}).status_code, 200)

        self.assertEqual(self.change_times(channel), (settled_at, settled_at))

    def test_unexcluding_a_work_is_a_change_to_the_rule(self):
        channel, settled_at = self.settled_channel_with_an_exclusion()

        # It widens the rule, so it counts as a change even with nothing else sent.
        self.patch_rule(channel, {"excluded_media_ids": []})

        channel_changed, rule_changed = self.change_times(channel)
        self.assertEqual(channel_changed, settled_at)
        self.assertGreater(rule_changed, settled_at)
        self.assertFalse(channel.rules.get().excluded_media.exists())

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
