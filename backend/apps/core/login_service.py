import hashlib
import ipaddress

from django.conf import settings
from django.core.cache import cache
from django.db import connection

REGISTRATION_ADVISORY_LOCK_ID = 0x545241434B4954


def client_address(request) -> str:
    remote_address = str(request.META.get("REMOTE_ADDR") or "unknown").strip()
    address = remote_address
    trusted_proxy_hops = settings.PLOT_TRUSTED_PROXY_HOPS
    if trusted_proxy_hops:
        forwarded = [
            item.strip()
            for item in str(request.META.get("HTTP_X_FORWARDED_FOR") or "").split(",")
            if item.strip()
        ]
        if len(forwarded) >= trusted_proxy_hops:
            address = forwarded[-trusted_proxy_hops]
    try:
        return ipaddress.ip_address(address).compressed
    except ValueError:
        try:
            return ipaddress.ip_address(remote_address).compressed
        except ValueError:
            return "unknown"


def login_attempt_key(request, username: str) -> str:
    address = client_address(request)
    digest = hashlib.sha256(f"{address}:{username.casefold()}".encode("utf-8")).hexdigest()
    return f"auth-attempt:{digest}"


def login_ip_attempt_key(request) -> str:
    digest = hashlib.sha256(client_address(request).encode("utf-8")).hexdigest()
    return f"auth-attempt-ip:{digest}"


def login_is_limited(key: str) -> bool:
    try:
        return int(cache.get(key, 0)) >= settings.PLOT_LOGIN_ATTEMPTS
    except Exception:
        return False


def increment_login_attempt(key: str) -> int:
    timeout = settings.PLOT_LOGIN_LOCK_SECONDS
    for _ in range(2):
        try:
            if cache.add(key, 1, timeout=timeout):
                return 1
            count = int(cache.incr(key))
            cache.touch(key, timeout=timeout)
            return count
        except ValueError:
            continue
        except Exception:
            return 0
    return 0


def reserve_login_attempt_slot(key: str, limit: int) -> bool:
    timeout = settings.PLOT_LOGIN_LOCK_SECONDS
    for _ in range(2):
        try:
            if cache.add(key, 1, timeout=timeout):
                return True
            count = int(cache.incr(key))
            if count <= limit:
                return True
            cache.decr(key)
            return False
        except ValueError:
            continue
        except Exception:
            return True
    return True


def refresh_login_attempt(key: str) -> None:
    try:
        cache.touch(key, timeout=settings.PLOT_LOGIN_LOCK_SECONDS)
    except Exception:
        return


def release_login_attempt(key: str) -> None:
    try:
        cache.decr(key)
    except (TypeError, ValueError):
        return
    except Exception:
        return


def reserve_login_attempt(request, username: str) -> tuple[str, str, bool]:
    identifier_key = login_attempt_key(request, username)
    ip_key = login_ip_attempt_key(request)
    identifier_reserved = reserve_login_attempt_slot(identifier_key, settings.PLOT_LOGIN_ATTEMPTS)
    ip_reserved = reserve_login_attempt_slot(ip_key, settings.PLOT_LOGIN_IP_ATTEMPTS)
    limited = not identifier_reserved or not ip_reserved
    if limited:
        if identifier_reserved:
            release_login_attempt(identifier_key)
        if ip_reserved:
            release_login_attempt(ip_key)
    return identifier_key, ip_key, limited


def record_failed_login(key: str) -> None:
    increment_login_attempt(key)


def clear_failed_logins(key: str) -> None:
    try:
        cache.delete(key)
    except Exception:
        return


def lock_registration_bootstrap() -> None:
    if connection.vendor != "postgresql":
        return
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [REGISTRATION_ADVISORY_LOCK_ID])
