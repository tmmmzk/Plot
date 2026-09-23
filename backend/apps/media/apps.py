import logging

from django.apps import AppConfig

from .log_filters import RedactCalendarFeedToken


class MediaConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.media"

    def ready(self):
        logger = logging.getLogger("django.request")
        if not any(isinstance(item, RedactCalendarFeedToken) for item in logger.filters):
            logger.addFilter(RedactCalendarFeedToken())
