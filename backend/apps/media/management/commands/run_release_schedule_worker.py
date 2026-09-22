import time

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.media.release_schedule.worker import run_due_schedule_refresh


class Command(BaseCommand):
    help = "작품 출시·방영 일정을 독립적으로 갱신합니다."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="한 번만 처리하고 종료합니다.")
        parser.add_argument(
            "--interval",
            type=int,
            default=settings.PLOT_RELEASE_SCHEDULE_POLL_SECONDS,
            help="일정 갱신 대상 확인 간격(초)입니다.",
        )
        parser.add_argument("--batch-size", type=int, default=100, help="한 번에 claim할 작품 수입니다.")

    def handle(self, *args, **options):
        interval = max(int(options["interval"]), 15)
        batch_size = max(1, min(int(options["batch_size"]), 500))
        while True:
            result = run_due_schedule_refresh(limit=batch_size)
            if result.claimed_count or result.failed_count:
                self.stdout.write(
                    f"claimed={result.claimed_count} refreshed={result.refreshed_count} failed={result.failed_count}"
                )
            if options["once"]:
                return
            time.sleep(interval)
