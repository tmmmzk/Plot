from django.conf import settings
from django.db import models


class MediaItem(models.Model):
    class MediaType(models.TextChoices):
        MOVIE = "movie", "Movie"
        TV = "tv", "TV"
        ANIME = "anime", "Anime"
        MANGA = "manga", "Manga"
        GAME = "game", "Game"
        BOOK = "book", "Book"
        COMIC = "comic", "Comic"
        BOARDGAME = "boardgame", "Board Game"

    media_type = models.CharField(max_length=20, choices=MediaType.choices)
    title = models.CharField(max_length=255)
    original_title = models.CharField(max_length=255, blank=True)
    release_year = models.PositiveIntegerField(null=True, blank=True)
    poster_url = models.URLField(blank=True, max_length=2048)
    primary_provider = models.SlugField(max_length=80, blank=True)
    primary_provider_id = models.CharField(max_length=120, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=["media_type", "title"]),
            models.Index(fields=["primary_provider", "primary_provider_id"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["primary_provider", "primary_provider_id", "media_type"],
                name="unique_primary_provider_item",
                condition=~models.Q(primary_provider="") & ~models.Q(primary_provider_id=""),
            )
        ]

    def __str__(self) -> str:
        return self.title


class MediaExternalId(models.Model):
    media = models.ForeignKey(MediaItem, related_name="external_ids", on_delete=models.CASCADE)
    provider = models.SlugField(max_length=80)
    provider_id = models.CharField(max_length=120)
    media_type = models.CharField(max_length=20, choices=MediaItem.MediaType.choices)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "provider_id", "media_type"],
                name="unique_external_media_id",
            )
        ]

    def __str__(self) -> str:
        return f"{self.provider}:{self.provider_id}"


class TrackingEntry(models.Model):
    class Status(models.TextChoices):
        PLANNED = "planned", "Planned"
        IN_PROGRESS = "in_progress", "In progress"
        COMPLETED = "completed", "Completed"
        PAUSED = "paused", "Paused"
        DROPPED = "dropped", "Dropped"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="tracking_entries", on_delete=models.CASCADE)
    media = models.ForeignKey(MediaItem, related_name="tracking_entries", on_delete=models.CASCADE)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PLANNED)
    progress = models.DecimalField(default=0, max_digits=10, decimal_places=1)
    total = models.PositiveIntegerField(null=True, blank=True)
    score = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    repeats = models.PositiveIntegerField(default=1)
    playthrough = models.PositiveIntegerField(default=1, editable=False)
    started_on = models.DateField(null=True, blank=True)
    finished_on = models.DateField(null=True, blank=True)
    started_on_unknown = models.BooleanField(default=False)
    finished_on_unknown = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "status"]),
            models.Index(fields=["user", "media"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "media", "playthrough"],
                name="unique_user_media_playthrough",
            ),
            models.CheckConstraint(
                condition=models.Q(playthrough__gte=1),
                name="tracking_playthrough_gte_1",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user} - {self.media}"


class TrackingEvent(models.Model):
    entry = models.ForeignKey(TrackingEntry, related_name="events", on_delete=models.CASCADE)
    kind = models.CharField(max_length=80)
    payload = models.JSONField(default=dict, blank=True)
    occurred_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-occurred_at", "-id"]
        indexes = [
            models.Index(
                fields=["entry", "-occurred_at"],
                name="tracking_event_entry_time",
            )
        ]

    def __str__(self) -> str:
        return self.kind
