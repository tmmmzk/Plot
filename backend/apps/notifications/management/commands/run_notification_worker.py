import logging
import time

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.media.releases import ReleaseScheduleError, refresh_stale_release_schedules
from apps.notifications.delivery import dispatch_due_release_notifications

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "추적 중인 작품의 일정을 갱신하고 개별 알림과 하루 요약을 전송합니다."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="한 번만 처리하고 종료합니다.")
        parser.add_argument(
            "--interval",
            type=int,
            default=settings.PLOT_NOTIFICATION_POLL_SECONDS,
            help="알림 확인 간격(초)입니다.",
        )

    def handle(self, *args, **options):
        interval = max(int(options["interval"]), 15)
        while True:
            try:
                refresh_result = refresh_stale_release_schedules()
            except ReleaseScheduleError:
                logger.warning("Release schedule refresh failed; sending stored notifications", exc_info=True)
                refresh_result = None
            result = dispatch_due_release_notifications()
            if (
                (refresh_result is not None and refresh_result.media_count)
                or result.discovered_count
                or result.sent_count
                or result.failed_count
            ):
                self.stdout.write(
                    f"refreshed_media={refresh_result.media_count if refresh_result else 'failed'} "
                    f"discovered={result.discovered_count} sent={result.sent_count} failed={result.failed_count}"
                )
            if options["once"]:
                return
            time.sleep(interval)
