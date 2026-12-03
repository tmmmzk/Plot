"""Assemble core account routes; business logic lives in dedicated modules."""

from .api_routes import (  # noqa: F401 -- register endpoint decorators
    admin_users,
    auth,
    auth_posters,
    data_transfer,
    preferences,
    profile,
    profile_images,
    public,
    security,
    security_login,
)
from .api_routes.router import router as router
from .api_routes.router import admin_router as admin_router
from .api_routes.router import security_router as security_router
