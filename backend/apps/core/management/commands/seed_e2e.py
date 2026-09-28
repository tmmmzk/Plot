"""Seed the throwaway stack the browser tests run against (e2e/). Refuses to run anywhere else."""

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import get_user_preferences
from apps.media.models import MediaItem, TrackingEntry
from apps.providers.models import ProviderConfig

# Accounts the tests sign in as. The password comes from the e2e environment, never from here.
ACCOUNTS = ("reader@e2e.test", "other@e2e.test")

# The works each account tracks. Provider fields stay blank: the stack is offline, and a provider ID
# would make every detail view try (and fail) a refresh. The tests find works by title through
# e2e/tests/data.ts, which must list the same titles. No posters, so no image host is needed.
WORKS = {
    "reader@e2e.test": [
        {"media_type": "movie", "title": "탑건: 매버릭", "status": "planned", "total": 1},
        {"media_type": "tv", "title": "체르노빌", "status": "planned", "total": 5},
        {"media_type": "book", "title": "나미야 잡화점의 기적", "status": "completed", "progress": 456, "total": 456},
        {"media_type": "book", "title": "해리포터와 아즈카반의 죄수", "status": "in_progress", "progress": 120, "total": 544},
    ],
    "other@e2e.test": [
        {"media_type": "manga", "title": "안녕 에리", "status": "completed", "progress": 1, "total": 1},
    ],
}


class Command(BaseCommand):
    help = "Create the accounts and works the browser tests expect, and switch every provider off."

    def handle(self, *args, **options):
        if not settings.PLOT_E2E:
            raise CommandError("seed_e2e only runs in the e2e stack (PLOT_E2E=true)")
        password = settings.PLOT_E2E_PASSWORD
        if not password:
            raise CommandError("Set PLOT_E2E_PASSWORD for the seeded accounts")

        with transaction.atomic():
            # Tests must never reach a real provider, even one that needs no credentials.
            ProviderConfig.objects.update(enabled=False)
            User = get_user_model()
            for email in ACCOUNTS:
                user, _ = User.objects.get_or_create(username=email, defaults={"email": email})
                user.email = email
                user.set_password(password)
                user.save()
                preferences = get_user_preferences(user)
                preferences.setup_completed = True
                preferences.save(update_fields=["setup_completed"])
                for work in WORKS[email]:
                    # save() fills the summary columns lists and filters read.
                    media, _ = MediaItem.objects.get_or_create(
                        media_type=work["media_type"], title=work["title"], primary_provider="",
                    )
                    TrackingEntry.objects.update_or_create(
                        user=user, media=media, season_number=None,
                        defaults={
                            "status": work["status"],
                            "progress": work.get("progress", 0),
                            "total": work.get("total"),
                        },
                    )
        self.stdout.write(self.style.SUCCESS(f"Seeded {len(ACCOUNTS)} accounts for the browser tests"))
