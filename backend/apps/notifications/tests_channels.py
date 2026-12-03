"""Exercise setting up notification channels and what they send through the API."""

from datetime import UTC, date, datetime, time
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase

from apps.core.messages import MESSAGES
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

    def test_create_channel_refuses_an_unknown_provider_and_a_blank_name(self):
        self.client.force_login(self.user)
        webhook = "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz_123456"

        def create(name, provider):
            return self.client.post(
                "/api/notifications/channels",
                data={"name": name, "provider": provider, "config": {"webhook_url": webhook}},
                content_type="application/json",
            )

        unknown = create("Pager", "pager")
        blank = create("   ", "discord")

        self.assertEqual((unknown.status_code, unknown.json()["code"]), (422, "invalid_request"))
        self.assertEqual((blank.status_code, blank.json()["code"]), (400, "notification_name_length"))
        self.assertFalse(NotificationChannel.objects.filter(user=self.user).exists())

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

    @patch("apps.notifications.api_routes.channels.send_test_notification", return_value=(True, ""))
    def test_channel_test_api_records_result(self, send_test):
        channel = self.create_discord_channel()
        self.client.force_login(self.user)

        response = self.client.post(f"/api/notifications/channels/{channel.id}/test")

        self.assertEqual(response.status_code, 200)
        channel.refresh_from_db()
        self.assertTrue(channel.last_test_success)
        self.assertIsNotNone(channel.last_tested_at)
        send_test.assert_called_once_with(channel, language="ko")

    def test_a_failed_test_names_its_reason_by_code(self):
        channel = self.create_discord_channel()
        self.client.force_login(self.user)
        for failure, code in (
            ("notification.failure.discordRejected", "notification_test_discord_rejected"),
            ("notification.failure.connectionInvalid", "notification_test_connection_invalid"),
            ("notification.failure.sendFailed", "notification_test_failed"),
        ):
            with self.subTest(failure=failure), patch("apps.notifications.api_routes.channels.send_test_notification", return_value=(False, failure)):
                cache.clear()
                response = self.client.post(f"/api/notifications/channels/{channel.id}/test")

                self.assertEqual(response.status_code, 502)
                self.assertEqual(response.json()["code"], code)
                channel.refresh_from_db()
                self.assertFalse(channel.last_test_success)
                self.assertEqual(channel.last_error, MESSAGES["ko"][failure])

    def patch_settings(self, values):
        return self.client.patch("/api/notifications/settings", data=values, content_type="application/json")

    def test_settings_save_both_kinds(self):
        self.create_discord_channel()
        self.client.force_login(self.user)

        response = self.patch_settings({"release_enabled": True, "lead_minutes": 180, "digest_enabled": True, "digest_time": "08:30"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "release_enabled": True, "lead_minutes": 180, "digest_enabled": True, "digest_time": "08:30",
        })
        self.assertEqual(self.client.get("/api/notifications/settings").json(), response.json())

    def exclude(self, media_id):
        return self.client.post("/api/notifications/settings/excluded", data={"media_id": media_id}, content_type="application/json")

    def test_works_are_excluded_and_let_back_one_at_a_time(self):
        self.create_discord_channel()
        other = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Excluded Movie", primary_provider="tmdb", primary_provider_id="550")
        TrackingEntry.objects.create(user=self.user, media=other, status=TrackingEntry.Status.PLANNED)
        self.client.force_login(self.user)

        self.assertEqual(self.exclude(other.id).status_code, 200)
        response = self.exclude(self.media.id)
        # Each change keeps the others, and adding a work already excluded changes nothing.
        self.assertEqual(self.exclude(other.id).json(), response.json())
        self.assertEqual(response.json(), sorted(
            [{"id": other.id, "title": "Excluded Movie"}, {"id": self.media.id, "title": self.media.title}], key=lambda media: media["id"]
        ))
        removed = self.client.delete(f"/api/notifications/settings/excluded/{other.id}")
        self.assertEqual(removed.json(), [{"id": self.media.id, "title": self.media.title}])
        self.assertEqual(self.client.get("/api/notifications/settings/excluded").json(), removed.json())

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
        self.assertEqual(self.notification_settings.lead_minutes, 30)

    def test_settings_cannot_exclude_a_work_outside_the_users_library(self):
        self.create_discord_channel()
        other_media = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Other Movie", primary_provider="tmdb", primary_provider_id="551")
        self.client.force_login(self.user)
        response = self.exclude(other_media.id)
        self.assertEqual((response.status_code, response.json()["code"]), (400, "notification_excluded_not_in_library"))
        self.assertFalse(self.notification_settings.excluded_media.exists())

    @patch("apps.notifications.api_common.MAX_EXCLUDED_MEDIA", 1)
    def test_a_full_exclusion_list_takes_no_more(self):
        self.create_discord_channel()
        other = MediaItem.objects.create(media_type=MediaItem.MediaType.MOVIE, title="Other Movie", primary_provider="tmdb", primary_provider_id="552")
        TrackingEntry.objects.create(user=self.user, media=other, status=TrackingEntry.Status.PLANNED)
        self.notification_settings.excluded_media.add(self.media)
        self.client.force_login(self.user)

        response = self.exclude(other.id)
        self.assertEqual((response.status_code, response.json()["code"]), (400, "notification_excluded_full"))
        self.assertEqual(list(self.notification_settings.excluded_media.values_list("id", flat=True)), [self.media.id])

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

    def create_ntfy_channel(self):
        self.client.force_login(self.user)
        response = self.client.post(
            "/api/notifications/channels",
            data={
                "name": "ntfy", "provider": "ntfy", "enabled": True,
                "config": {"server_url": "https://ntfy.sh", "topic": "plot_old", "token": "tk_living_room_secret"},
            },
            content_type="application/json",
        )
        return NotificationChannel.objects.get(pk=response.json()["id"]), response.json()

    def patch_channel(self, channel, values):
        return self.client.patch(f"/api/notifications/channels/{channel.id}", data=values, content_type="application/json")

    def test_a_channel_shows_its_connection_without_the_secrets(self):
        _channel, payload = self.create_ntfy_channel()

        self.assertEqual(payload["config"], {"server_url": "https://ntfy.sh", "topic": "plot_old"})
        self.assertEqual(payload["stored_secrets"], ["token"])
        self.assertNotIn("tk_living_room_secret", self.client.get("/api/notifications/channels").content.decode())

    def test_editing_a_channel_keeps_a_secret_left_blank(self):
        channel, _payload = self.create_ntfy_channel()
        channel.last_tested_at = self.now
        channel.last_test_success = True
        channel.save()

        response = self.patch_channel(channel, {
            "name": "거실 ntfy", "config": {"server_url": "https://ntfy.sh", "topic": "plot_new", "token": ""},
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["name"], "거실 ntfy")
        self.assertEqual(response.json()["destination_label"], "ntfy · plot_new")
        channel.refresh_from_db()
        self.assertEqual(channel.get_config(), {
            "server_url": "https://ntfy.sh", "topic": "plot_new", "token": "tk_living_room_secret",
        })
        self.assertIsNone(channel.last_test_success)
        self.assertIsNone(channel.last_tested_at)

    def test_a_stored_secret_never_goes_to_a_new_server(self):
        # Compared as typed, as the edit form does, so even the same server written another way drops it.
        for server_url in ("https://ntfy.sh/", "https://ntfy.example.com"):
            with self.subTest(server_url=server_url):
                channel, _payload = self.create_ntfy_channel()

                moved = self.patch_channel(channel, {"config": {"server_url": server_url, "topic": "plot_old", "token": ""}})

                self.assertEqual(moved.status_code, 200)
                self.assertEqual(moved.json()["stored_secrets"], [])
                channel.refresh_from_db()
                self.assertEqual(channel.get_config()["token"], "")

    def test_a_new_smtp_port_or_security_asks_for_the_password_again(self):
        self.client.force_login(self.user)
        smtp = {
            "smtp_host": "smtp.example.test", "smtp_port": "587", "security": "starttls", "username": "viewer",
            "password": "smtp_living_room", "from_email": "plot@example.test", "to_email": "viewer@example.test",
        }
        created = self.client.post(
            "/api/notifications/channels",
            data={"name": "Email", "provider": "email", "enabled": True, "config": smtp},
            content_type="application/json",
        )
        channel = NotificationChannel.objects.get(pk=created.json()["id"])

        for change in ({"smtp_port": "2525"}, {"security": "none"}):
            with self.subTest(change=change):
                response = self.patch_channel(channel, {"config": {**smtp, "password": "", **change}})
                self.assertEqual(response.status_code, 400)
        self.assertEqual(self.patch_channel(channel, {"config": {**smtp, "password": ""}}).status_code, 200)
        channel.refresh_from_db()
        self.assertEqual(channel.get_config()["password"], "smtp_living_room")

    def test_a_stored_secret_can_be_cleared(self):
        channel, _payload = self.create_ntfy_channel()
        config = {"server_url": "https://ntfy.sh", "topic": "plot_old", "token": ""}

        for values in ({"clear_secrets": ["token"]}, {"config": config, "clear_secrets": ["topic"]}):
            with self.subTest(values=values):
                self.assertEqual(self.patch_channel(channel, values).status_code, 400)
        response = self.patch_channel(channel, {"config": config, "clear_secrets": ["token"]})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["stored_secrets"], [])
        channel.refresh_from_db()
        self.assertEqual(channel.get_config()["token"], "")

    def test_a_new_server_asks_for_a_required_secret_again(self):
        self.client.force_login(self.user)
        created = self.client.post(
            "/api/notifications/channels",
            data={"name": "Gotify", "provider": "gotify", "enabled": True,
                  "config": {"server_url": "https://push.example.test", "token": "gotify_living_room"}},
            content_type="application/json",
        )
        channel = NotificationChannel.objects.get(pk=created.json()["id"])

        response = self.patch_channel(channel, {"config": {"server_url": "https://push.other.test", "token": ""}})

        self.assertEqual(response.status_code, 400)
        channel.refresh_from_db()
        self.assertEqual(channel.get_config()["server_url"], "https://push.example.test")

    def test_renaming_a_channel_keeps_its_test_result(self):
        channel, _payload = self.create_ntfy_channel()
        channel.last_test_success = True
        channel.save()

        response = self.patch_channel(channel, {"name": "침실 ntfy", "config": {"server_url": "https://ntfy.sh", "topic": "plot_old"}})

        self.assertEqual(response.status_code, 200)
        channel.refresh_from_db()
        self.assertTrue(channel.last_test_success)

    def test_an_invalid_edit_changes_nothing(self):
        channel, _payload = self.create_ntfy_channel()

        response = self.patch_channel(channel, {"name": "새 이름", "config": {"server_url": "https://ntfy.sh", "topic": "공백 토픽"}})

        self.assertEqual(response.status_code, 400)
        channel.refresh_from_db()
        self.assertEqual((channel.name, channel.get_config()["topic"]), ("ntfy", "plot_old"))

    def test_exclusions_still_change_after_an_excluded_work_leaves_the_library(self):
        self.create_discord_channel()
        self.notification_settings.excluded_media.set([self.media])
        self.entry.delete()
        self.client.force_login(self.user)

        # Its chip keeps the work's title though the library no longer has it.
        self.assertEqual(self.client.get("/api/notifications/settings/excluded").json(), [{"id": self.media.id, "title": self.media.title}])
        response = self.client.delete(f"/api/notifications/settings/excluded/{self.media.id}")
        self.assertEqual((response.status_code, response.json()), (200, []))
        # Once off the list, a work outside the library cannot go back on it.
        self.assertEqual(self.exclude(self.media.id).status_code, 400)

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
            {"alerts": True, "digest": True, "off": False, "rule off": False, "no rule": False},
        )
        self.assertEqual(
            list(current.get_model("notifications", "DigestNotificationDelivery").objects.values_list("channel_id", "status")),
            [(digest.id, "sent")],
        )
        self.assertEqual(
            list(current.get_model("notifications", "ReleaseNotificationDelivery").objects.values_list("channel_id", "release_event_id")),
            [(alerts.id, event.id)],
        )
