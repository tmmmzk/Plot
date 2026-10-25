"""Assemble core account routes; business logic lives in dedicated modules."""

from .api_routes import (  # noqa: F401 -- register endpoint decorators
    auth,
    data_transfer,
    preferences,
    profile,
    profile_images,
    public,
)
from .api_routes.router import router as router
