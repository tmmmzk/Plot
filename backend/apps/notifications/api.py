"""Assemble notification routes; business logic lives in dedicated modules."""

from .api_routes import channels, settings  # noqa: F401 -- register endpoint decorators
from .api_routes import router as router
