import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone
from django.utils.text import slugify


def next_media_slug(instance: "MediaItem") -> str:
    base = slugify(instance.title, allow_unicode=True)[:220].strip("-")
    if not base:
        base = slugify(
            f"{instance.primary_provider}-{instance.primary_provider_id}",
            allow_unicode=True,
        )[:220].strip("-") or "untitled"

    suffixes = [""]
    if instance.release_year:
        suffixes.append(f"-{instance.release_year}")
    if instance.primary_provider:
        suffixes.append(f"-{slugify(instance.primary_provider)}")
    provider_id = slugify(instance.primary_provider_id, allow_unicode=True)[:40]
    if instance.primary_provider and provider_id:
        suffixes.append(f"-{slugify(instance.primary_provider)}-{provider_id}")

    existing = MediaItem.objects.filter(media_type=instance.media_type).exclude(pk=instance.pk)
    for suffix in suffixes:
        candidate = f"{base}{suffix}"[:280].strip("-")
        if candidate and not existing.filter(slug=candidate).exists():
            return candidate

    index = 2
    while True:
        suffix = f"-{index}"
        candidate = f"{base[:280 - len(suffix)]}{suffix}".strip("-")
        if not existing.filter(slug=candidate).exists():
            return candidate
        index += 1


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
    slug = models.SlugField(max_length=280, allow_unicode=True)
    original_title = models.CharField(max_length=255, blank=True)
    release_year = models.PositiveIntegerField(null=True, blank=True)
    poster_url = models.URLField(blank=True, max_length=2048)
    poster_point_color = models.CharField(max_length=7, blank=True)
    poster_point_color_revision = models.CharField(max_length=20, blank=True)
    backdrop_point_color = models.CharField(max_length=7, blank=True)
    backdrop_point_color_revision = models.CharField(max_length=20, blank=True)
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
                fields=["media_type", "slug"],
                name="unique_media_type_slug",
            ),
            models.UniqueConstraint(
                fields=["primary_provider", "primary_provider_id", "media_type"],
                name="unique_primary_provider_item",
                condition=~models.Q(primary_provider="") & ~models.Q(primary_provider_id=""),
            )
        ]

    def __str__(self) -> str:
        return self.title

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = next_media_slug(self)
        return super().save(*args, **kwargs)


class UserMediaArtwork(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        related_name="media_artworks",
        on_delete=models.CASCADE,
    )
    media = models.ForeignKey(
        MediaItem,
        related_name="user_artworks",
        on_delete=models.CASCADE,
    )
    poster_revision = models.CharField(max_length=20, blank=True)
    backdrop_revision = models.CharField(max_length=20, blank=True)
    poster_point_color = models.CharField(max_length=7, blank=True)
    backdrop_point_color = models.CharField(max_length=7, blank=True)
    backdrop_focus_x = models.FloatField(default=0.5)
    backdrop_focus_y = models.FloatField(default=0.5)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "media"],
                name="unique_user_media_artwork",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(backdrop_focus_x__gte=0, backdrop_focus_x__lte=1)
                    & models.Q(backdrop_focus_y__gte=0, backdrop_focus_y__lte=1)
                ),
                name="media_artwork_backdrop_focus_range",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user} - {self.media} artwork"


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


class MediaStructureSnapshot(models.Model):
    media = models.ForeignKey(MediaItem, related_name="structure_snapshots", on_delete=models.CASCADE)
    group_key = models.CharField(max_length=40, blank=True)
    payload = models.JSONField(default=dict)
    revision = models.CharField(max_length=64, blank=True)
    refreshed_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["media", "group_key"],
                name="unique_media_structure_group",
            )
        ]

    def __str__(self) -> str:
        return f"{self.media} - {self.group_key or 'base'}"


class ScheduledReleaseEventManager(models.Manager):
    def get_queryset(self):
        return super().get_queryset().filter(status="scheduled")


class ReleaseEvent(models.Model):
    class Kind(models.TextChoices):
        EPISODE = "episode", "Episode"
        RELEASE = "release", "Release"

    class Precision(models.TextChoices):
        DATETIME = "datetime", "Date and time"
        DATE = "date", "Date only"

    class Status(models.TextChoices):
        SCHEDULED = "scheduled", "Scheduled"
        CANCELLED = "cancelled", "Cancelled"

    media = models.ForeignKey(MediaItem, related_name="release_events", on_delete=models.CASCADE)
    source = models.SlugField(max_length=80)
    source_event_id = models.CharField(max_length=120)
    event_key = models.CharField(max_length=160, blank=True)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.EPISODE)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.SCHEDULED)
    season_number = models.PositiveIntegerField(null=True, blank=True)
    episode_number = models.PositiveIntegerField(null=True, blank=True)
    label = models.CharField(max_length=160, blank=True)
    precision = models.CharField(max_length=20, choices=Precision.choices, default=Precision.DATETIME)
    scheduled_on = models.DateField()
    scheduled_at = models.DateTimeField(null=True, blank=True)
    # Compatibility anchor for older API clients. Domain code uses scheduled_on/scheduled_at.
    airs_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ScheduledReleaseEventManager()
    all_objects = models.Manager()

    class Meta:
        ordering = ["scheduled_on", "scheduled_at", "episode_number", "id"]
        indexes = [
            models.Index(fields=["airs_at"], name="media_release_air_idx"),
            models.Index(fields=["media", "airs_at"], name="media_release_item_air_idx"),
            models.Index(fields=["status", "scheduled_on"], name="media_release_day_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["media", "source", "source_event_id"],
                name="unique_media_release_source_event",
            ),
            models.UniqueConstraint(
                fields=["media", "source", "event_key"],
                condition=~models.Q(event_key=""),
                name="unique_media_release_event_key",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(kind="episode", episode_number__gte=1)
                    | models.Q(kind="release", episode_number__isnull=True)
                ),
                name="release_event_kind_fields_valid",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(precision="date", scheduled_at__isnull=True)
                    | models.Q(precision="datetime", scheduled_at__isnull=False)
                ),
                name="release_event_precision_schedule_valid",
            ),
        ]

    def __str__(self) -> str:
        descriptor = f"E{self.episode_number}" if self.episode_number is not None else self.label or "Release"
        return f"{self.media} - {descriptor}"

    def save(self, *args, **kwargs):
        changed_fields: set[str] = set()
        if self.precision == self.Precision.DATETIME:
            if self.scheduled_at is None and self.airs_at is not None:
                self.scheduled_at = self.airs_at
                changed_fields.add("scheduled_at")
            if self.airs_at is None and self.scheduled_at is not None:
                self.airs_at = self.scheduled_at
                changed_fields.add("airs_at")
        elif self.precision == self.Precision.DATE:
            if self.scheduled_at is not None:
                self.scheduled_at = None
                changed_fields.add("scheduled_at")
        exact_time = self.scheduled_at or self.airs_at
        if self.scheduled_on is None and exact_time is not None:
            self.scheduled_on = timezone.localtime(exact_time).date()
            changed_fields.add("scheduled_on")
        update_fields = kwargs.get("update_fields")
        if update_fields is not None and changed_fields:
            kwargs["update_fields"] = list(dict.fromkeys([*update_fields, *changed_fields]))
        super().save(*args, **kwargs)


class ReleaseScheduleSync(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        READY = "ready", "Ready"
        FAILED = "failed", "Failed"
        UNSUPPORTED = "unsupported", "Unsupported"

    media = models.ForeignKey(MediaItem, related_name="release_schedule_syncs", on_delete=models.CASCADE)
    source = models.SlugField(max_length=80)
    refreshed_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.READY)
    last_attempted_at = models.DateTimeField(null=True, blank=True)
    next_refresh_at = models.DateTimeField(null=True, blank=True, db_index=True)
    lease_token = models.UUIDField(null=True, blank=True)
    lease_expires_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=500, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["media", "source"],
                name="unique_media_release_sync",
            )
        ]

    def __str__(self) -> str:
        return f"{self.media} - {self.source}"


class TrackingEntry(models.Model):
    class Status(models.TextChoices):
        PLANNED = "planned", "Planned"
        IN_PROGRESS = "in_progress", "In progress"
        COMPLETED = "completed", "Completed"
        PAUSED = "paused", "Paused"
        DROPPED = "dropped", "Dropped"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="tracking_entries", on_delete=models.CASCADE)
    media = models.ForeignKey(MediaItem, related_name="tracking_entries", on_delete=models.CASCADE)
    library_category = models.CharField(max_length=20, blank=True, default="", choices=MediaItem.MediaType.choices)
    season_number = models.PositiveIntegerField(null=True, blank=True)
    season_title = models.CharField(max_length=255, blank=True)
    season_poster_url = models.URLField(blank=True, max_length=2048)
    parent_entry = models.ForeignKey(
        "self",
        related_name="season_entries",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
    )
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
            models.Index(fields=["user", "media", "season_number"], name="media_track_user_season_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "media", "playthrough"],
                condition=models.Q(season_number__isnull=True),
                name="unique_user_media_playthrough",
            ),
            models.UniqueConstraint(
                fields=["user", "media", "season_number", "playthrough"],
                condition=models.Q(season_number__isnull=False),
                name="unique_user_media_season_playthrough",
            ),
            models.UniqueConstraint(
                fields=["parent_entry"],
                condition=models.Q(parent_entry__isnull=False),
                name="unique_tracking_parent_entry",
            ),
            models.CheckConstraint(
                condition=models.Q(playthrough__gte=1),
                name="tracking_playthrough_gte_1",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user} - {self.media}"


class MediaList(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        related_name="media_lists",
        on_delete=models.CASCADE,
    )
    title = models.CharField(max_length=160)
    description = models.TextField(blank=True)
    backup_id = models.UUIDField(default=uuid.uuid4, editable=False)
    cover_revision = models.CharField(max_length=20, blank=True)
    cover_focus_x = models.FloatField(default=0.5)
    cover_focus_y = models.FloatField(default=0.5)
    share_token = models.UUIDField(null=True, blank=True, unique=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-id"]
        indexes = [models.Index(fields=["user", "-updated_at"], name="media_list_user_updated_idx")]
        constraints = [
            models.UniqueConstraint(fields=["user", "backup_id"], name="unique_user_media_list_backup_id"),
            models.CheckConstraint(
                condition=(
                    models.Q(cover_focus_x__gte=0, cover_focus_x__lte=1)
                    & models.Q(cover_focus_y__gte=0, cover_focus_y__lte=1)
                ),
                name="media_list_cover_focus_range",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user} - {self.title}"


class MediaListItem(models.Model):
    media_list = models.ForeignKey(MediaList, related_name="items", on_delete=models.CASCADE)
    media = models.ForeignKey(MediaItem, related_name="list_items", on_delete=models.CASCADE)
    position = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["position", "id"]
        indexes = [models.Index(fields=["media_list", "position"], name="media_list_item_pos_idx")]
        constraints = [
            models.UniqueConstraint(fields=["media_list", "media"], name="unique_media_list_media"),
            models.UniqueConstraint(fields=["media_list", "position"], name="unique_media_list_position"),
        ]

    def __str__(self) -> str:
        return f"{self.media_list} - {self.media}"


class EpisodeWatch(models.Model):
    entry = models.ForeignKey(TrackingEntry, related_name="episode_watches", on_delete=models.CASCADE)
    episode_number = models.PositiveIntegerField()
    provider_episode_id = models.CharField(max_length=120, blank=True)
    watched_at = models.DateTimeField(null=True, blank=True)
    watched_at_unknown = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-watched_at", "-id"]
        indexes = [
            models.Index(fields=["entry", "episode_number"], name="media_episode_entry_num_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(episode_number__gte=1),
                name="episode_watch_number_gte_1",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(watched_at_unknown=True, watched_at__isnull=True)
                    | models.Q(watched_at_unknown=False, watched_at__isnull=False)
                ),
                name="episode_watch_date_state_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.entry} - E{self.episode_number}"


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
