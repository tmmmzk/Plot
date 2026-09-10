from django.contrib import admin
from django.urls import path

from apps.media.images import (
    auth_poster_image,
    media_image,
    media_season_image,
    proxy_image,
    user_home_background_image,
    user_media_artwork_image,
)

from .api import api

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", api.urls),
    path("images/proxy/<path:token>", proxy_image, name="proxy-image"),
    path(
        "images/auth-posters/<str:revision>",
        auth_poster_image,
        name="auth-poster-image",
    ),
    path(
        "images/media/<int:media_id>/season/<int:season_number>/<str:revision>",
        media_season_image,
        name="media-season-image",
    ),
    path(
        "images/media/<int:media_id>/custom/<str:kind>/<str:revision>",
        user_media_artwork_image,
        name="user-media-artwork-image",
    ),
    path(
        "images/home-background/<str:revision>",
        user_home_background_image,
        name="user-home-background-image",
    ),
    path(
        "images/media/<int:media_id>/<str:kind>/<str:revision>",
        media_image,
        name="media-image",
    ),
]
