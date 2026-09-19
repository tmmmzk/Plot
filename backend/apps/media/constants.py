"""Shared media input limits."""

from apps.media.models import MediaItem

ALLOWED_MEDIA_TYPES = {value for value, _ in MediaItem.MediaType.choices}


MAX_QUERY_LENGTH = 200
