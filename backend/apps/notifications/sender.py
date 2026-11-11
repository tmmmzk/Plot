from __future__ import annotations

import logging

import httpx

from apps.core.api_errors import ApiError

from .config import build_apprise_url, channel_config
from .models import NotificationChannel

logger = logging.getLogger(__name__)


def send_notification(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    try:
        direct_sender = DIRECT_SENDERS.get(channel.provider)
        if direct_sender:
            return direct_sender(channel, title=title, body=body, image_url=image_url)
        target_url = build_apprise_url(channel)
        return send_apprise_url(target_url, title=title, body=body)
    except ApiError:
        # A saved connection that no longer passes its own checks; the checks name the field when it is edited.
        return False, "알림 연결 정보가 올바르지 않습니다"
    except Exception:
        logger.exception("Notification delivery failed for channel %s", channel.pk)
        return False, "알림을 전송하지 못했습니다"


def send_discord_webhook(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config = channel_config(channel)
    embed = {
        "title": title[:256],
        "description": body[:4_096],
        "color": 0x4D63D8,
    }
    if image_url.startswith(("https://", "http://")):
        embed["thumbnail"] = {"url": image_url}
    response = httpx.post(
        config["webhook_url"],
        json={"allowed_mentions": {"parse": []}, "embeds": [embed]},
        timeout=10.0,
    )
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "Discord가 알림 전송을 거부했습니다"


def _slack_markdown(value: str) -> str:
    escaped = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return escaped.replace("**", "*")


def send_slack_webhook(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config = channel_config(channel)
    section = {
        "type": "section",
        "text": {"type": "mrkdwn", "text": _slack_markdown(body)[:3_000]},
    }
    if image_url.startswith(("https://", "http://")):
        section["accessory"] = {
            "type": "image",
            "image_url": image_url,
            "alt_text": title[:2_000],
        }
    response = httpx.post(
        config["webhook_url"],
        json={
            "text": title[:4_000],
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": title[:150]}},
                section,
            ],
        },
        timeout=10.0,
    )
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "Slack이 알림 전송을 거부했습니다"


def send_ntfy_notification(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config = channel_config(channel)
    payload = {
        "topic": config["topic"],
        "title": title,
        "message": body,
        "markdown": True,
    }
    if image_url.startswith(("https://", "http://")):
        payload["attach"] = image_url
    headers = {"Authorization": f"Bearer {config['token']}"} if config["token"] else None
    response = httpx.post(config["server_url"], json=payload, headers=headers, timeout=10.0)
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "ntfy가 알림 전송을 거부했습니다"


# The providers in config.DIRECT_PROVIDERS, each with its own sender.
DIRECT_SENDERS = {
    NotificationChannel.Provider.DISCORD: send_discord_webhook,
    NotificationChannel.Provider.SLACK: send_slack_webhook,
    NotificationChannel.Provider.NTFY: send_ntfy_notification,
}


def send_apprise_url(target_url: str, *, title: str, body: str) -> tuple[bool, str]:
    import apprise

    client = apprise.Apprise()
    if not client.add(target_url):
        return False, "알림 연결 정보를 불러오지 못했습니다"
    if client.notify(title=title, body=body, body_format=apprise.NotifyFormat.MARKDOWN):
        return True, ""
    return False, "알림 제공자가 전송을 거부했습니다"


def send_test_notification(channel: NotificationChannel) -> tuple[bool, str]:
    return send_notification(
        channel,
        title="Plot 알림 테스트",
        body="이 메시지가 보이면 알림이 정상적으로 연결되었습니다.",
    )
