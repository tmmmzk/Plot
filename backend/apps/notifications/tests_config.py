"""Exercise checking each service's settings and building its Apprise address."""

from importlib import import_module

from django.apps import apps as global_apps
from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase

from apps.providers.crypto import decrypt_json, encrypt_json

from apps.core.api_errors import ApiError

from .config import CHANNEL_CONFIG_KEYS, DIRECT_PROVIDERS, build_apprise_url, validate_channel_config
from .models import NotificationChannel
from .sender import DIRECT_SENDERS
from .test_support import NotificationTestCase


class ChannelConfigTests(NotificationTestCase):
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
            with self.subTest(provider=provider), self.assertRaises(ApiError):
                validate_channel_config(provider, config)

    def test_a_refused_connection_is_named_by_code_and_service(self):
        with self.assertRaises(ApiError) as webhook:
            validate_channel_config(NotificationChannel.Provider.DISCORD, {"webhook_url": "https://example.com/hook"})
        self.assertEqual((webhook.exception.code, webhook.exception.params), ("notification_webhook_invalid", {"service": "Discord"}))
        with self.assertRaises(ApiError) as server:
            validate_channel_config(NotificationChannel.Provider.BARK, {"server_url": "ftp://bark.example.com", "device_key": "abcdefghijklmnopqrstuvwx"})
        self.assertEqual((server.exception.code, server.exception.params), ("notification_server_invalid", {"service": "Bark"}))
        with self.assertRaises(ApiError) as unknown_key:
            validate_channel_config(NotificationChannel.Provider.BARK, {"service_url": "barks://api.day.app/abcdefghijklmnopqrstuvwx"})
        self.assertEqual(unknown_key.exception.code, "invalid_request")

    def test_config_with_keys_the_provider_does_not_take_is_rejected(self):
        # The old one-line Apprise URL form is one of them.
        for provider, config in (
            (NotificationChannel.Provider.BARK, {"service_url": "barks://api.day.app/abcdefghijklmnopqrstuvwx"}),
            (
                NotificationChannel.Provider.NTFY,
                {"server_url": "https://ntfy.sh", "topic": "plot_updates", "access_token": "tk_secret"},
            ),
        ):
            with self.subTest(provider=provider), self.assertRaises(ApiError):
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

    def test_destination_labels_hold_no_words_of_a_language(self):
        _config, discord = validate_channel_config(
            NotificationChannel.Provider.DISCORD,
            {"webhook_url": "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz_123456"},
        )
        _config, pushbullet = validate_channel_config(NotificationChannel.Provider.PUSHBULLET, {"token": "o." + "a" * 32})
        # The screen shows what follows "·", and says "every device" for Pushbullet in its own language.
        self.assertEqual((discord, pushbullet), ("Discord · …7890", "Pushbullet"))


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


class PlainDestinationLabelMigrationTests(NotificationTestCase):
    def test_korean_labels_saved_before_become_plain(self):
        discord = self.create_discord_channel()
        NotificationChannel.objects.filter(pk=discord.pk).update(destination_label="Discord 웹훅 · …7890")
        pushbullet = NotificationChannel.objects.create(
            user=self.user, name="Phone", provider="pushbullet", encrypted_config="", destination_label="Pushbullet · 모든 기기",
        )

        import_module("apps.notifications.migrations.0011_plain_destination_labels").plain_destination_labels(global_apps, None)

        labels = dict(NotificationChannel.objects.values_list("id", "destination_label"))
        self.assertEqual((labels[discord.pk], labels[pushbullet.pk]), ("Discord · …7890", "Pushbullet"))
