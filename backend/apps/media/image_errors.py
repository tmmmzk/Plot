from apps.core.api_errors import ApiError

from .image_sources import ImageSourceError


def custom_image_error(error: ImageSourceError) -> ApiError:
    """The refusal for an uploaded image the store could not take, named by what was wrong with it."""
    reason = str(error)
    if reason == "Image is empty":
        return ApiError(400, "image_empty")
    if reason == "Image must be 15 MB or smaller":
        return ApiError(400, "image_too_large", max_mb=15)
    if reason == "Image must be a PNG, JPEG, or WebP file":
        return ApiError(400, "image_type_unsupported")
    if reason == "Image dimensions are too large":
        return ApiError(400, "image_dimensions_too_large")
    return ApiError(400, "image_unprocessable")
