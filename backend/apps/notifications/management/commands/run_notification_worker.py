import time

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.notifications.delivery import dispatch_due_release_notifications, refresh_stale_release_schedules


class Command(BaseCommand):
    help = "작품 일정의 개별 알림과 하루 요약을 주기적으로 전송합니다."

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
            refresh_result = refresh_stale_release_schedules()
            result = dispatch_due_release_notifications()
            if (
                refresh_result.refreshed_user_count
                or refresh_result.failed_user_count
                or result.discovered_count
                or result.sent_count
                or result.failed_count
            ):
                self.stdout.write(
                    f"refreshed_users={refresh_result.refreshed_user_count} "
                    f"refresh_failed={refresh_result.failed_user_count} "
                    f"discovered={result.discovered_count} sent={result.sent_count} failed={result.failed_count}"
                )
            if options["once"]:
                return
            time.sleep(interval)
