from __future__ import annotations

import logging

from .config import NotificationConfigurationError, build_apprise_url
from .models import NotificationChannel

logger = logging.getLogger(__name__)


def send_notification(channel: NotificationChannel, *, title: str, body: str) -> tuple[bool, str]:
    try:
        target_url = build_apprise_url(channel)
        return send_apprise_url(target_url, title=title, body=body)
    except NotificationConfigurationError as exc:
        return False, str(exc)
    except Exception:
        logger.exception("Notification delivery failed for channel %s", channel.pk)
        return False, "알림을 전송하지 못했습니다"


def send_apprise_url(target_url: str, *, title: str, body: str) -> tuple[bool, str]:
    import apprise

    client = apprise.Apprise()
    if not client.add(target_url):
        return False, "알림 연결 정보를 불러오지 못했습니다"
    if client.notify(title=title, body=body):
        return True, ""
    return False, "알림 제공자가 전송을 거부했습니다"


def send_test_notification(channel: NotificationChannel) -> tuple[bool, str]:
    return send_notification(
        channel,
        title="Plot 알림 테스트",
        body="이 메시지가 보이면 알림 채널이 정상적으로 연결되었습니다.",
    )
