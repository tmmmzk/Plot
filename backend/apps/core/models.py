from django.conf import settings
from django.db import models


def default_home_sections() -> list[dict[str, object]]:
    return [
        {"key": "in_progress", "limit": 12},
        {"key": "planned", "limit": 12},
        {"key": "recent", "limit": 12},
    ]


class UserPreferences(models.Model):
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

    class LibraryGrouping(models.TextChoices):
        STATUS = "status", "Group by status"
        NONE = "none", "Do not group"

    class DuplicateDisplay(models.TextChoices):
        LATEST = "latest", "Latest tracking only"
        ALL = "all", "All trackings"

    class RelatedLinkBehavior(models.TextChoices):
        INTERNAL = "internal", "Open inside Trackit"
        EXTERNAL = "external", "Open the provider page"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        related_name="trackit_preferences",
        on_delete=models.CASCADE,
    )
    date_format = models.CharField(max_length=20, choices=DateFormat.choices, default=DateFormat.ISO)
    time_format = models.CharField(max_length=4, choices=TimeFormat.choices, default=TimeFormat.HOUR_24)
    week_starts_on = models.CharField(max_length=10, choices=WeekStartsOn.choices, default=WeekStartsOn.MONDAY)
    locale = models.CharField(max_length=10, choices=Locale.choices, default=Locale.KOREAN)
    set_finished_on_complete = models.BooleanField(default=True)
    set_started_on_progress = models.BooleanField(default=True)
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
    related_link_behavior = models.CharField(
        max_length=10,
        choices=RelatedLinkBehavior.choices,
        default=RelatedLinkBehavior.INTERNAL,
    )
    avatar_data_url = models.TextField(blank=True)
    home_sections = models.JSONField(default=default_home_sections, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"Preferences for {self.user}"


def get_user_preferences(user) -> UserPreferences:
    preferences, _ = UserPreferences.objects.get_or_create(user=user)
    return preferences
