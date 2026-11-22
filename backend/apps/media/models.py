import uuid
from datetime import date, datetime, timedelta

from django.conf import settings
from django.db import IntegrityError, models, transaction
from django.db.models.functions import Length
from django.db.models.lookups import LessThanOrEqual
from django.utils import timezone
from django.utils.text import slugify

from apps.media.details import details_current, migrate_details
from apps.media.media_summary import SUMMARY_FIELDS, derived_values
from apps.providers.normalization import clean_localized_title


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

    existing = MediaItem.objects.exclude(pk=instance.pk)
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


def is_slug_collision(error: IntegrityError) -> bool:
    """Whether a write failed because another work holds the address."""
    return error.__cause__.diag.constraint_name == "unique_media_slug"


class MediaItemQuerySet(models.QuerySet):
    """Bulk writes skip MediaItem.save(), which keeps summary columns and facets in step with the
    fields they are derived from, so they may not write those fields."""

    def update(self, **kwargs):
        self._refuse_derived_from("update", kwargs)
        return super().update(**kwargs)

    def bulk_update(self, objs, fields, *args, **kwargs):
        fields = list(fields)
        self._refuse_derived_from("bulk_update", fields)
        return super().bulk_update(objs, fields, *args, **kwargs)

    def bulk_create(self, *args, **kwargs):
        raise TypeError("MediaItem rows must be created with save() so their summaries and facets are derived")

    def _refuse_derived_from(self, method, fields):
        written = self.model.DERIVED_FROM.intersection(fields)
        if written:
            raise TypeError(f"MediaItem.{method}() cannot write {', '.join(sorted(written))}; use save() instead")


class MediaItem(models.Model):
    class MediaType(models.TextChoices):
        MOVIE = "movie", "Movie"
        TV = "tv", "TV"
        ANIME = "anime", "Anime"
        MANGA = "manga", "Manga"
        GAME = "game", "Game"
        BOOK = "book", "Book"

    media_type = models.CharField(max_length=20, choices=MediaType.choices)
    title = models.CharField(max_length=255)
    slug = models.SlugField(max_length=280, allow_unicode=True)
    # Addresses a work gave up because another work held them, oldest first. A link names the type along with the
    # address, so it still opens this work, and a backup that holds one still finds it.
    previous_slugs = models.JSONField(default=list, blank=True)
    original_title = models.CharField(max_length=255, blank=True)
    release_year = models.PositiveIntegerField(null=True, blank=True)
    poster_url = models.URLField(blank=True, max_length=2048)
    # The work's page at its provider, kept beside the metadata it comes from so lists need not read the JSON.
    external_url = models.URLField(blank=True, max_length=2048)
    poster_point_color = models.CharField(max_length=7, blank=True)
    poster_point_color_revision = models.CharField(max_length=20, blank=True)
    backdrop_point_color = models.CharField(max_length=7, blank=True)
    backdrop_point_color_revision = models.CharField(max_length=20, blank=True)
    primary_provider = models.SlugField(max_length=80, blank=True)
    primary_provider_id = models.CharField(max_length=120, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    # Derived from metadata on save so list queries can defer the JSON payload.
    library_category = models.CharField(max_length=20, blank=True, choices=MediaType.choices)
    media_status = models.CharField(max_length=80, blank=True)
    release_date = models.CharField(max_length=80, blank=True)
    duration_minutes = models.PositiveIntegerField(null=True, blank=True)
    media_format = models.CharField(max_length=80, blank=True)
    release_status = models.CharField(max_length=20, blank=True)
    source = models.CharField(max_length=40, blank=True)
    season = models.CharField(max_length=10, blank=True)
    average_score = models.FloatField(null=True, blank=True)
    # ISO 639-1 where the language has one (apps.providers.normalization.language_code).
    language = models.CharField(max_length=3, blank=True)
    episode_count = models.PositiveIntegerField(null=True, blank=True)
    page_count = models.PositiveIntegerField(null=True, blank=True)
    # When the worker should fetch the provider details again (null: never).
    detail_refresh_due_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = MediaItemQuerySet.as_manager()

    class Meta:
        indexes = [
            models.Index(fields=["media_type", "title"]),
            models.Index(fields=["primary_provider", "primary_provider_id"]),
            models.Index(fields=["detail_refresh_due_at"], name="media_detail_refresh_due_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["slug"],
                name="unique_media_slug",
            ),
            models.UniqueConstraint(
                fields=["primary_provider", "primary_provider_id", "media_type"],
                name="unique_primary_provider_item",
                condition=~models.Q(primary_provider="") & ~models.Q(primary_provider_id=""),
            )
        ]

    def __str__(self) -> str:
        return self.title

    # Summary columns and facets are derived from these fields.
    DERIVED_FROM = frozenset({"metadata", "primary_provider", "primary_provider_id", "media_type"})

    @classmethod
    def from_db(cls, db, field_names, values):
        instance = super().from_db(db, field_names, values)
        instance._remember_titles()
        return instance

    def refresh_from_db(self, *args, **kwargs):
        super().refresh_from_db(*args, **kwargs)
        self._remember_titles()

    def _remember_titles(self):
        self._stored_titles = (self.__dict__.get("title"), self.__dict__.get("original_title"))

    def save(self, *args, **kwargs):
        update_fields = kwargs.get("update_fields")
        # A TMDB title can repeat the original title it translates ("번역 - Original") or come quoted. Every
        # path that stores a title comes through here, so it is stored clean and read as it is. Only a title
        # or original title that is new is cleaned: cleaning takes off one layer, so cleaning a stored title
        # again could cut a real part of it.
        if (
            self.primary_provider == "tmdb"
            and (update_fields is None or {"title", "original_title"} & set(update_fields))
            and (self.title, self.original_title) != getattr(self, "_stored_titles", None)
        ):
            title = clean_localized_title(self.title, self.original_title)
            if title != self.title:
                self.title = title
                if update_fields is not None:
                    update_fields = kwargs["update_fields"] = list(dict.fromkeys([*update_fields, "title"]))
        picks_slug = not self.slug
        if picks_slug:
            self.slug = next_media_slug(self)
        if update_fields is not None and not self.DERIVED_FROM.intersection(update_fields):
            super().save(*args, **kwargs)
            self._remember_titles()
            return
        if not details_current(self.metadata or {}):
            # Every write leaves the overview, screen and game facts at their current version, so reads
            # never interpret raw again (seeded or older stored metadata included).
            self.metadata = migrate_details(self.primary_provider, self.media_type, self.metadata or {})
            if update_fields is not None:
                kwargs["update_fields"] = list(dict.fromkeys([*update_fields, "metadata"]))
                update_fields = kwargs["update_fields"]
        values, facets = derived_values(self.primary_provider, self.primary_provider_id, self.media_type, self.metadata)
        for field, value in values.items():
            setattr(self, field, value)
        # Kept out of SUMMARY_FIELDS, which earlier migrations read with their own columns.
        self.external_url = str((self.metadata if isinstance(self.metadata, dict) else {}).get("external_url") or "").strip()[:2048]
        if update_fields is not None:
            kwargs["update_fields"] = list(dict.fromkeys([*update_fields, *SUMMARY_FIELDS, "external_url"]))
        while True:
            try:
                with transaction.atomic():
                    super().save(*args, **kwargs)
                    MediaFacet.replace({self.pk: facets})
                break
            except IntegrityError as error:
                # Another work can take the address between this one picking it and being stored.
                if not picks_slug or not is_slug_collision(error):
                    raise
                self.slug = next_media_slug(self)
        self._remember_titles()


class MediaFacet(models.Model):
    """Multi-valued media attributes derived from metadata so smart lists can filter in SQL."""

    class Kind(models.TextChoices):
        GENRE = "genre", "Genre"
        STUDIO = "studio", "Studio"
        CREATOR = "creator", "Creator"
        PLATFORM = "platform", "Platform"
        PUBLISHER = "publisher", "Publisher"
        LANGUAGE = "language", "Language"

    media = models.ForeignKey(MediaItem, related_name="facets", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    key = models.CharField(max_length=160)

    class Meta:
        indexes = [models.Index(fields=["kind", "key"], name="media_facet_kind_key_idx")]
        constraints = [
            models.UniqueConstraint(fields=["media", "kind", "key"], name="unique_media_facet"),
        ]

    @classmethod
    def replace(cls, facets_by_media: dict[int, set[tuple[str, str]]]) -> set[int]:
        """Make each media's stored (kind, key) facets match the given sets, touching only the differences.

        Returns the ids of the media whose facets changed.
        """
        current: dict[int, set[tuple[str, str]]] = {media_id: set() for media_id in facets_by_media}
        for media_id, kind, key in cls.objects.filter(media_id__in=facets_by_media).values_list("media_id", "kind", "key"):
            current[media_id].add((kind, key))
        removed = models.Q()
        created = []
        changed = set()
        for media_id, facets in facets_by_media.items():
            if facets == current[media_id]:
                continue
            changed.add(media_id)
            for kind, key in current[media_id] - facets:
                removed |= models.Q(media_id=media_id, kind=kind, key=key)
            created.extend(cls(media_id=media_id, kind=kind, key=key) for kind, key in facets - current[media_id])
        if removed:
            cls.objects.filter(removed).delete()
        if created:
            cls.objects.bulk_create(created, ignore_conflicts=True)
        return changed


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

    @classmethod
    def claim_primary(cls, media: MediaItem) -> None:
        """Point the work's own provider ID at it. Older backup restores could attach the ID to a
        different work that shared the address, and that row would block adding the real work."""
        if media.primary_provider and media.primary_provider_id:
            external, created = cls.objects.get_or_create(
                provider=media.primary_provider,
                provider_id=media.primary_provider_id,
                media_type=media.media_type,
                defaults={"media": media},
            )
            if not created and external.media_id != media.pk:
                cls.objects.filter(pk=external.pk).update(media=media)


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


class ReleaseEvent(models.Model):
    class Kind(models.TextChoices):
        EPISODE = "episode", "Episode"
        RELEASE = "release", "Release"

    class Precision(models.TextChoices):
        DATETIME = "datetime", "Date and time"
        DATE = "date", "Date only"

    class ReleaseType(models.TextChoices):
        """TMDB's kinds of a film's release. A release without one is named by its work's kind (a film opens,
        a game launches)."""

        NONE = "", "By media type"
        PREMIERE = "premiere", "Premiere"
        LIMITED = "limited", "Limited theatrical"
        THEATRICAL = "theatrical", "Theatrical"
        DIGITAL = "digital", "Digital"
        PHYSICAL = "physical", "Physical"
        TV = "tv", "TV"

    media = models.ForeignKey(MediaItem, related_name="release_events", on_delete=models.CASCADE)
    source = models.SlugField(max_length=80)
    source_event_id = models.CharField(max_length=120)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.EPISODE)
    season_number = models.PositiveIntegerField(null=True, blank=True)
    episode_number = models.PositiveIntegerField(null=True, blank=True)
    # An episode's own title from its provider. A release is named from the fields below in the reader's
    # language; one saved before those fields that could not be read back keeps its old Korean name here.
    label = models.CharField(max_length=160, blank=True)
    release_type = models.CharField(max_length=20, choices=ReleaseType.choices, blank=True, default="")
    # The country a release is dated for (MetadataCountry), when the provider dated it for one.
    region = models.CharField(max_length=2, blank=True, default="")
    # The platforms a game comes out on that day, as IGDB names them.
    platforms = models.JSONField(default=list, blank=True)
    precision = models.CharField(max_length=20, choices=Precision.choices, default=Precision.DATETIME)
    # A timed event's moment. A date-only event keeps 09:00 of its day in the server's time zone here,
    # only so that all events sort and window together; its day is release_date.
    airs_at = models.DateTimeField()
    release_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["airs_at", "episode_number", "id"]
        indexes = [
            models.Index(fields=["airs_at"], name="media_release_air_idx"),
            models.Index(fields=["media", "airs_at"], name="media_release_item_air_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["source", "source_event_id"],
                name="unique_release_source_event",
            ),
            # One row per episode, so every reader sees an episode's latest schedule without choosing among rows.
            models.UniqueConstraint(
                fields=["media", "source", "season_number", "episode_number"],
                condition=models.Q(kind="episode"),
                nulls_distinct=False,
                name="unique_release_episode",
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
                    models.Q(precision="date", release_date__isnull=False)
                    | models.Q(precision="datetime", release_date__isnull=True)
                ),
                name="release_event_date_matches_precision",
            ),
        ]

    def __str__(self) -> str:
        descriptor = f"E{self.episode_number}" if self.episode_number is not None else self.label or "Release"
        return f"{self.media} - {descriptor}"


class ReleaseScheduleSync(models.Model):
    media = models.ForeignKey(MediaItem, related_name="release_schedule_syncs", on_delete=models.CASCADE)
    source = models.SlugField(max_length=80)
    # Empty until the first successful refresh; a failure alone never marks a schedule fresh.
    refreshed_at = models.DateTimeField(null=True, blank=True)
    # Consecutive failures since the last success, and when the worker may try again.
    failures = models.PositiveIntegerField(default=0)
    retry_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["media", "source"],
                name="unique_media_release_sync",
            )
        ]

    def __str__(self) -> str:
        return f"{self.media} - {self.source}"


class CalendarSubscription(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        related_name="calendar_subscription",
        on_delete=models.CASCADE,
    )
    token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)


# How far a record's progress and total go, and how long its notes are. The app holds input to these and the
# database keeps them as CHECKs on TrackingEntry.
MAX_PROGRESS = 10_000_000
MAX_NOTES_LENGTH = 20_000

# What was done has already happened. A record's day is no later than the newest day on Earth, at UTC+14: the
# browser picking it may be ahead of the server's zone. A watch's time is no later than now, give or take a
# device clock running a little fast. Both are read at the statement, after the app checked the same bounds.
WATCH_CLOCK_LEEWAY = timedelta(minutes=5)


def latest_day_on_earth() -> date:
    return (timezone.now() + timedelta(hours=14)).date()


def latest_watch_time() -> datetime:
    return timezone.now() + WATCH_CLOCK_LEEWAY


class LatestDayOnEarth(models.Func):
    arity = 0
    template = "((statement_timestamp() AT TIME ZONE 'Etc/GMT-14')::date)"
    output_field = models.DateField()


class LatestWatchTime(models.Func):
    arity = 0
    template = f"(statement_timestamp() + interval '{int(WATCH_CLOCK_LEEWAY.total_seconds())} seconds')"
    output_field = models.DateTimeField()


class TrackingStatus(models.TextChoices):
    PLANNED = "planned", "Planned"
    IN_PROGRESS = "in_progress", "In progress"
    COMPLETED = "completed", "Completed"
    PAUSED = "paused", "Paused"
    DROPPED = "dropped", "Dropped"


class TrackingKind(models.TextChoices):
    """What a record is. Only TMDB TV has seasons: a TV work keeps one series record, and its season records under
    it count their own playthroughs; every other work's records are its playthroughs."""
    WORK = "work", "Work"
    TV_SERIES = "tv_series", "TV series"
    TV_SEASON = "tv_season", "TV season"


class SeriesProgress(models.TextChoices):
    """Where a TV series record's progress comes from. A series counts its regular seasons; one recorded before
    seasons were, with no regular season since, keeps the progress the user gave it until its first regular season
    is recorded. Kept on the record, as its seasons coming and going cannot tell."""
    SEASONS = "seasons", "Seasons"
    OWN = "own", "Own"


class TrackingEntry(models.Model):
    # Outside the class so Meta's constraints can name them.
    Status = TrackingStatus
    Kind = TrackingKind
    SeriesProgress = SeriesProgress

    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="tracking_entries", on_delete=models.CASCADE)
    media = models.ForeignKey(MediaItem, related_name="tracking_entries", on_delete=models.CASCADE)
    # Set when the record is first saved, from its work and season (see save()).
    kind = models.CharField(max_length=20, choices=Kind.choices, editable=False)
    # A TV series record's alone; a new series counts its seasons.
    series_progress = models.CharField(max_length=10, choices=SeriesProgress.choices, blank=True, default="")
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
    # A TV series record's own id, and null on every other record: what a season's parent_entry points at, so a
    # season is linked only to a TV series record.
    series_key = models.GeneratedField(
        expression=models.Case(models.When(kind=TrackingKind.TV_SERIES, then=models.F("id"))),
        output_field=models.BigIntegerField(),
        db_persist=True,
    )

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
                fields=["user", "media"],
                condition=models.Q(kind=TrackingKind.TV_SERIES),
                name="tracking_one_tv_series",
            ),
            # What an episode watch's (entry, kind) points at, so watches belong to TV season records only. Django
            # cannot declare that foreign key; migration 0067 adds it in SQL.
            models.UniqueConstraint(fields=["id", "kind"], name="tracking_id_kind"),
            # What a season's (parent_entry, user, media) points at, so a season belongs to a series record of
            # its own user and work. Django cannot declare that foreign key; migration 0061 adds it in SQL.
            models.UniqueConstraint(fields=["series_key", "user", "media"], name="tracking_series_owner"),
            # A work record and a TV series record stand alone, and a TV series is watched again by season, so it
            # has one playthrough; a TV season record sits under its series.
            models.CheckConstraint(
                condition=models.Q(kind=TrackingKind.WORK, parent_entry__isnull=True, season_number__isnull=True)
                | models.Q(kind=TrackingKind.TV_SERIES, parent_entry__isnull=True, season_number__isnull=True, playthrough=1)
                | models.Q(kind=TrackingKind.TV_SEASON, parent_entry__isnull=False, season_number__isnull=False),
                name="tracking_kind_shape",
            ),
            models.CheckConstraint(
                condition=models.Q(kind=TrackingKind.TV_SERIES, series_progress__in=SeriesProgress.values)
                | (~models.Q(kind=TrackingKind.TV_SERIES) & models.Q(series_progress="")),
                name="tracking_series_progress_valid",
            ),
            models.CheckConstraint(
                condition=models.Q(playthrough__gte=1),
                name="tracking_playthrough_gte_1",
            ),
            # The values the app saves (tracking_state), kept by the database too so a backup of any stored
            # record restores.
            models.CheckConstraint(condition=models.Q(status__in=TrackingStatus.values), name="tracking_status_valid"),
            models.CheckConstraint(
                condition=models.Q(library_category__in=["", *MediaItem.MediaType.values]),
                name="tracking_library_category_valid",
            ),
            models.CheckConstraint(condition=models.Q(score__gte=0, score__lte=10), name="tracking_score_range"),
            models.CheckConstraint(
                condition=models.Q(progress__gte=0, progress__lte=MAX_PROGRESS), name="tracking_progress_range",
            ),
            models.CheckConstraint(condition=models.Q(total__lte=MAX_PROGRESS), name="tracking_total_range"),
            # Progress stops at the total, and a completed record has covered all of it; a TV series counts its
            # seasons, so it may be finished with episodes added since.
            models.CheckConstraint(
                condition=models.Q(total__isnull=True) | models.Q(progress__lte=models.F("total")),
                name="tracking_progress_within_total",
            ),
            models.CheckConstraint(
                condition=~models.Q(status=TrackingStatus.COMPLETED) | models.Q(total__isnull=True)
                | models.Q(progress=models.F("total")) | models.Q(kind=TrackingKind.TV_SERIES),
                name="tracking_completed_covers_total",
            ),
            models.CheckConstraint(
                condition=models.Q(started_on__isnull=True) | models.Q(finished_on__isnull=True)
                | models.Q(started_on__lte=models.F("finished_on")),
                name="tracking_dates_in_order",
            ),
            models.CheckConstraint(
                condition=(models.Q(started_on__isnull=True) | models.Q(started_on__lte=LatestDayOnEarth()))
                & (models.Q(finished_on__isnull=True) | models.Q(finished_on__lte=LatestDayOnEarth())),
                name="tracking_dates_not_ahead",
            ),
            # A date marked unknown holds no date.
            models.CheckConstraint(
                condition=models.Q(started_on_unknown=False) | models.Q(started_on__isnull=True),
                name="tracking_unknown_start_has_no_date",
            ),
            models.CheckConstraint(
                condition=models.Q(finished_on_unknown=False) | models.Q(finished_on__isnull=True),
                name="tracking_unknown_finish_has_no_date",
            ),
            models.CheckConstraint(
                condition=models.Q(LessThanOrEqual(Length("notes"), MAX_NOTES_LENGTH)),
                name="tracking_notes_length",
            ),
        ]

    def assign_kind(self) -> None:
        """A new record's kind, from its work and season; a saved record keeps the one it has."""
        if not self.kind:
            self.kind = (
                TrackingKind.TV_SEASON if self.season_number is not None
                else TrackingKind.TV_SERIES if self.media.media_type == MediaItem.MediaType.TV
                else TrackingKind.WORK
            )
        if self.kind == TrackingKind.TV_SERIES and not self.series_progress:
            self.series_progress = SeriesProgress.SEASONS

    @property
    def counts_seasons(self) -> bool:
        return self.series_progress == SeriesProgress.SEASONS

    @property
    def counts_its_own_total(self) -> bool:
        """Whether finishing the record means covering its total. A TV series counts its seasons instead, and is
        finished with seasons still to come when the work grows."""
        return self.kind != TrackingKind.TV_SERIES

    def save(self, *args, **kwargs):
        self.assign_kind()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.user} - {self.media}"


class MediaList(models.Model):
    class Kind(models.TextChoices):
        MANUAL = "manual", "Manual"
        SMART = "smart", "Smart"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        related_name="media_lists",
        on_delete=models.CASCADE,
    )
    title = models.CharField(max_length=160)
    description = models.TextField(blank=True)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.MANUAL)
    # Validated by apps.media.smart_lists; empty for manual lists.
    rules = models.JSONField(default=dict, blank=True)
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
    # Always a TV season: with entry, what migration 0067's foreign key matches against the record's kind, so a
    # watch is kept only under a TV season record.
    entry_kind = models.GeneratedField(
        expression=models.Value(TrackingKind.TV_SEASON.value),
        output_field=models.CharField(max_length=20),
        db_persist=True,
    )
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
            models.CheckConstraint(
                condition=models.Q(watched_at__isnull=True) | models.Q(watched_at__lte=LatestWatchTime()),
                name="episode_watch_time_not_ahead",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.entry} - E{self.episode_number}"


class TrackingEvent(models.Model):
    class Origin(models.TextChoices):
        """Who made the change: the user, the series record following its season, or the provider's data."""

        USER = "user", "User"
        SEASON = "season", "Season"
        PROVIDER = "provider", "Provider"

    entry = models.ForeignKey(TrackingEntry, related_name="events", on_delete=models.CASCADE)
    kind = models.CharField(max_length=80)
    payload = models.JSONField(default=dict, blank=True)
    origin = models.CharField(max_length=10, choices=Origin.choices, default=Origin.USER)
    occurred_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-occurred_at", "-id"]
        indexes = [
            models.Index(
                fields=["entry", "-occurred_at"],
                name="tracking_event_entry_time",
            )
        ]
        constraints = [
            models.CheckConstraint(condition=models.Q(origin__in=["user", "season", "provider"]), name="tracking_event_origin"),
        ]
        # The payload is an object whose change values are plain, and a progress change's `from` and `to` are
        # numbers from 0 to MAX_PROGRESS or null. CHECKs in SQL (migration 0059) keep it so, as Django cannot
        # express them.

    def __str__(self) -> str:
        return self.kind
