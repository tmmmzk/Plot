"""Assemble media routes; business logic lives in dedicated modules."""

from .api_routes import (  # noqa: F401 -- register endpoint decorators
    artwork,
    calendar,
    catalog,
    discover,
    items,
    library,
    lists,
    release_schedules,
    stats,
    timeline,
    tracking,
)
from .api_routes import router as router
