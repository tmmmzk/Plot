"""Compatibility facade and composition root for core account API routes."""

from .api_common import email_is_taken, normalize_email, preferences_payload, user_payload
from .csrf import require_csrf
from .home_sections import validate_home_sections
from .login_service import (
    clear_failed_logins, client_address, login_attempt_key, login_is_limited,
    record_failed_login, reserve_login_attempt,
)
from .api_routes.router import router

# Importing the route modules registers endpoints on the shared router.
from .api_routes import auth as _auth_routes
from .api_routes import data_transfer as _data_transfer_routes
from .api_routes import preferences as _preferences_routes
from .api_routes import profile as _profile_routes
from .api_routes import profile_images as _profile_image_routes
from .api_routes import public as _public_routes

__all__ = [
    "clear_failed_logins", "client_address", "email_is_taken", "login_attempt_key",
    "login_is_limited", "normalize_email", "preferences_payload", "record_failed_login",
    "require_csrf", "reserve_login_attempt", "router", "user_payload",
    "validate_home_sections",
]
