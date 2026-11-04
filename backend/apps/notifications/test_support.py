"""A user following a work with an episode half an hour away, for notification tests."""

from datetime import datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone

from apps.media.models import MediaItem, ReleaseEvent, TrackingEntry

from .config import validate_channel_config
from .models import NotificationChannel, NotificationSettings


class NotificationTestCase(TestCase):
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

    def create_discord_channel(self, *, lead_minutes=60, digest=False, name="Discord"):
        config, label = validate_channel_config(
            NotificationChannel.Provider.DISCORD,
            {"webhook_url": "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz_123456"},
        )
        channel = NotificationChannel(
            user=self.user,
            name=name,
            provider=NotificationChannel.Provider.DISCORD,
            enabled=True,
            destination_label=label,
        )
        channel.set_config(config)
        channel.save()
        NotificationSettings.objects.update_or_create(
            user=self.user,
            defaults={"release_enabled": not digest, "digest_enabled": digest, "lead_minutes": lead_minutes},
        )
        self.settle(channel)
        return channel

    def settle(self, channel, at=None):
        """Date the channel's settings well before the test's clock, as if configured long ago."""
        at = at or self.now - timedelta(days=30)
        NotificationChannel.objects.filter(pk=channel.pk).update(updated_at=at)
        NotificationSettings.objects.filter(user=channel.user).update(release_changed_at=at, digest_changed_at=at)
        channel.refresh_from_db()

    @property
    def notification_settings(self):
        return NotificationSettings.objects.get(user=self.user)
