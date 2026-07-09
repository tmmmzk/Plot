import time

from django.core.management.base import BaseCommand
from django.db import OperationalError, connections


class Command(BaseCommand):
    help = "Wait until the default database accepts connections."

    def handle(self, *args, **options):
        for attempt in range(1, 61):
            try:
                connections["default"].ensure_connection()
                self.stdout.write(self.style.SUCCESS("Database is ready"))
                return
            except OperationalError:
                self.stdout.write(f"Waiting for database ({attempt}/60)")
                time.sleep(1)
        raise OperationalError("Database did not become ready in time")

