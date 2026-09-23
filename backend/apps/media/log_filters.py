"""Keep bearer tokens out of Django request logs."""

import logging
import re

FEED_TOKEN = re.compile(r"/api/calendar/feeds/[0-9a-fA-F-]{36}\.ics")


class RedactCalendarFeedToken(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        masked = FEED_TOKEN.sub("/api/calendar/feeds/[redacted].ics", message)
        if masked != message:
            record.msg = masked
            record.args = ()
        return True
