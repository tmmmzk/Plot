"""Exercise the message each notification service is sent."""

from unittest.mock import patch

from .config import validate_channel_config
from .models import NotificationChannel
from .sender import send_apprise_url, send_notification
from .test_support import NotificationTestCase


class SenderTests(NotificationTestCase):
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
