import secrets

from django.conf import settings
from django.db import models


def default_home_sections() -> list[dict[str, object]]:
    return [
        {"key": "in_progress", "limit": 12},
        {"key": "planned", "limit": 12},
        {"key": "recent", "limit": 12},
    ]


def default_webauthn_user_handle() -> str:
    return secrets.token_hex(32)


class UserPreferences(models.Model):
    class Theme(models.TextChoices):
        SYSTEM = "system", "System"
        LIGHT = "light", "Light"
        DARK = "dark", "Dark"

    class DateFormat(models.TextChoices):
        ISO = "yyyy-mm-dd", "YYYY-MM-DD"
        DOT = "yyyy.mm.dd", "YYYY.MM.DD"
        DAY_FIRST = "dd/mm/yyyy", "DD/MM/YYYY"
        MONTH_FIRST = "mm/dd/yyyy", "MM/DD/YYYY"

    class TimeFormat(models.TextChoices):
        HOUR_24 = "24h", "24-hour"
        HOUR_12 = "12h", "12-hour"

    class WeekStartsOn(models.TextChoices):
        MONDAY = "monday", "Monday"
        SUNDAY = "sunday", "Sunday"
        SATURDAY = "saturday", "Saturday"

    class Locale(models.TextChoices):
        KOREAN = "ko-KR", "Korean"
        ENGLISH = "en-US", "English"
        JAPANESE = "ja-JP", "Japanese"

    class Language(models.TextChoices):
        KOREAN = "ko", "Korean"
        ENGLISH = "en", "English"

    class LibraryGrouping(models.TextChoices):
        STATUS = "status", "Group by status"
        NONE = "none", "Do not group"

    class DuplicateDisplay(models.TextChoices):
        LATEST = "latest", "Latest tracking only"
        ALL = "all", "All trackings"

    class LibrarySort(models.TextChoices):
        RECENT = "recent", "Recently updated"
        TITLE = "title", "Title"
        RELEASE = "release", "Release date"
        PROGRESS = "progress", "Progress"

    class RelatedLinkBehavior(models.TextChoices):
        INTERNAL = "internal", "Open inside Plot"
        EXTERNAL = "external", "Open the provider page"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        related_name="plot_preferences",
        on_delete=models.CASCADE,
    )
    theme = models.CharField(max_length=6, choices=Theme.choices, default=Theme.SYSTEM)
    date_format = models.CharField(max_length=20, choices=DateFormat.choices, default=DateFormat.ISO)
    time_format = models.CharField(max_length=4, choices=TimeFormat.choices, default=TimeFormat.HOUR_24)
    week_starts_on = models.CharField(max_length=10, choices=WeekStartsOn.choices, default=WeekStartsOn.MONDAY)
    locale = models.CharField(max_length=10, choices=Locale.choices, default=Locale.KOREAN)
    language = models.CharField(max_length=5, choices=Language.choices, default=Language.KOREAN)
    set_finished_on_complete = models.BooleanField(default=True)
    set_started_on_progress = models.BooleanField(default=True)
    complete_all_tv_seasons = models.BooleanField(default=False)
    library_grouping = models.CharField(
        max_length=10,
        choices=LibraryGrouping.choices,
        default=LibraryGrouping.STATUS,
    )
    duplicate_display = models.CharField(
        max_length=10,
        choices=DuplicateDisplay.choices,
        default=DuplicateDisplay.LATEST,
    )
    library_sort = models.CharField(
        max_length=10,
        choices=LibrarySort.choices,
        default=LibrarySort.RECENT,
    )
    related_link_behavior = models.CharField(
        max_length=10,
        choices=RelatedLinkBehavior.choices,
        default=RelatedLinkBehavior.INTERNAL,
    )
    show_voice_actor_info = models.BooleanField(default=True)
    setup_completed = models.BooleanField(default=False)
    avatar_data_url = models.TextField(blank=True)
    home_background_revision = models.CharField(max_length=20, blank=True)
    home_sections = models.JSONField(default=default_home_sections, blank=True)
    search_sources = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"Preferences for {self.user}"


def get_user_preferences(user) -> UserPreferences:
    preferences, _ = UserPreferences.objects.get_or_create(user=user)
    return preferences


class UserSecurity(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        related_name="plot_security",
        on_delete=models.CASCADE,
    )
    webauthn_user_handle = models.CharField(
        max_length=64,
        unique=True,
        default=default_webauthn_user_handle,
        editable=False,
    )
    totp_secret_encrypted = models.TextField(blank=True)
    totp_confirmed_at = models.DateTimeField(null=True, blank=True)
    totp_last_used_timecode = models.BigIntegerField(default=-1)
    recovery_code_hashes = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def totp_enabled(self) -> bool:
        return bool(self.totp_secret_encrypted and self.totp_confirmed_at)

    def __str__(self) -> str:
        return f"Security settings for {self.user}"


class PasskeyCredential(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        related_name="plot_passkeys",
        on_delete=models.CASCADE,
    )
    credential_id = models.BinaryField(unique=True, editable=False)
    public_key = models.BinaryField(editable=False)
    sign_count = models.BigIntegerField(default=0)
    name = models.CharField(max_length=80, blank=True)
    transports = models.JSONField(default=list, blank=True)
    device_type = models.CharField(max_length=32, blank=True)
    backed_up = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.name} for {self.user}"


def get_user_security(user) -> UserSecurity:
    security, _ = UserSecurity.objects.get_or_create(user=user)
    return security


class AuthPoster(models.Model):
    class MediaType(models.TextChoices):
        MOVIE = "movie", "Movie"
        TV = "tv", "TV"

    tmdb_id = models.PositiveBigIntegerField()
    media_type = models.CharField(max_length=10, choices=MediaType.choices)
    title = models.CharField(max_length=255)
    year = models.PositiveSmallIntegerField(null=True, blank=True)
    poster_path = models.CharField(max_length=255)
    revision = models.CharField(max_length=20, db_index=True)
    position = models.PositiveSmallIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["media_type", "tmdb_id"],
                name="core_authposter_unique_tmdb_item",
            ),
            models.UniqueConstraint(
                fields=["position"],
                name="core_authposter_unique_position",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.position}: {self.title}"
