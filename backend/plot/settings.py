import os
from pathlib import Path

from corsheaders.defaults import default_headers

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.lower() in {"1", "true", "yes", "on"}


def env_csv(name: str, default: str = "") -> list[str]:
    value = os.getenv(name, default)
    return [item.strip() for item in value.split(",") if item.strip()]


def env_int(name: str, default: int, minimum: int = 0) -> int:
    try:
        return max(int(os.getenv(name, default)), minimum)
    except (TypeError, ValueError):
        return default


SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "plot-dev-insecure-change-me")
DEBUG = env_bool("DJANGO_DEBUG", False)
ALLOWED_HOSTS = env_csv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,backend")
CSRF_TRUSTED_ORIGINS = env_csv(
    "DJANGO_CSRF_TRUSTED_ORIGINS",
    "http://localhost:8080,http://127.0.0.1:8080,http://localhost:5173,http://127.0.0.1:5173",
)

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "apps.core",
    "apps.providers",
    "apps.media",
    "apps.notifications",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "plot.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "plot.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("POSTGRES_DB", "plot"),
        "USER": os.getenv("POSTGRES_USER", "plot"),
        "PASSWORD": os.getenv("POSTGRES_PASSWORD", "plot"),
        "HOST": os.getenv("POSTGRES_HOST", "db"),
        "PORT": os.getenv("POSTGRES_PORT", "5432"),
        # Each gunicorn thread keeps its connection across requests instead of opening one per
        # request, which costs several milliseconds. The health check replaces a connection a
        # database restart broke at the start of the next request. Kept connections number about
        # workers x threads; provider search threads open short-lived ones on top and close them.
        "CONN_MAX_AGE": 600,
        "CONN_HEALTH_CHECKS": True,
    }
}

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": REDIS_URL,
        "TIMEOUT": 300,
        "KEY_PREFIX": "plot",
        "OPTIONS": {
            "socket_connect_timeout": 2,
            "socket_timeout": 2,
        },
    }
}
SESSION_ENGINE = "django.contrib.sessions.backends.cached_db"
TEST_RUNNER = "plot.test_runner.IsolatedCacheTestRunner"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "apps.core.password_validation.PasswordLengthValidator",
        "OPTIONS": {"min_length": 10, "max_length": 128},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "ko-kr"
TIME_ZONE = os.getenv("TZ", "UTC")
USE_I18N = True
USE_TZ = True
DATA_UPLOAD_MAX_MEMORY_SIZE = 1_048_576
FILE_UPLOAD_MAX_MEMORY_SIZE = 1_048_576

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage",
    },
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

CORS_ALLOWED_ORIGINS = env_csv(
    "DJANGO_CORS_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
)
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOW_HEADERS = (*default_headers, "x-plot-catalog-contract")

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = env_bool("DJANGO_SESSION_COOKIE_SECURE", False)
CSRF_COOKIE_SECURE = env_bool("DJANGO_CSRF_COOKIE_SECURE", False)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", False)
SECURE_HSTS_SECONDS = env_int("DJANGO_SECURE_HSTS_SECONDS", 0)
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0
SECURE_HSTS_PRELOAD = env_bool("DJANGO_SECURE_HSTS_PRELOAD", False)

PLOT_ALLOW_REGISTRATION = env_bool("PLOT_ALLOW_REGISTRATION", False)
# Only the throwaway stack in e2e/ sets these; seed_e2e refuses to run without them.
PLOT_E2E = env_bool("PLOT_E2E", False)
PLOT_E2E_PASSWORD = os.getenv("PLOT_E2E_PASSWORD", "")
PLOT_CREDENTIAL_SECRET = os.getenv("PLOT_CREDENTIAL_SECRET", SECRET_KEY)
PLOT_SEARCH_CACHE_SECONDS = 86_400
PLOT_SEARCH_CACHE_CLEAR_COOLDOWN_SECONDS = 60
PLOT_CACHE_UPCOMING_SECONDS = 3_600
PLOT_CACHE_ACTIVE_SECONDS = 21_600
PLOT_DETAIL_STABLE_CACHE_SECONDS = 15_552_000
PLOT_STRUCTURE_STABLE_CACHE_SECONDS = 31_536_000
PLOT_STATIC_CACHE_SECONDS = 31_536_000
PLOT_METADATA_UPCOMING_REFRESH_SECONDS = 21_600
PLOT_METADATA_ACTIVE_REFRESH_SECONDS = 86_400
PLOT_METADATA_STABLE_REFRESH_SECONDS = 15_552_000
PLOT_METADATA_STATIC_REFRESH_SECONDS = 31_536_000
PLOT_METADATA_RETRY_SECONDS = 300
PLOT_RELEASE_SCHEDULE_REFRESH_SECONDS = 86_400
# Keep existing installations' polling interval when the environment variable has not been renamed.
PLOT_WORKER_POLL_SECONDS = env_int(
    "PLOT_WORKER_POLL_SECONDS", env_int("PLOT_NOTIFICATION_POLL_SECONDS", 60, 15), 15,
)
PLOT_NOTIFICATION_GRACE_MINUTES = env_int("PLOT_NOTIFICATION_GRACE_MINUTES", 15, 1)
PLOT_NOTIFICATION_RETRY_SECONDS = env_int("PLOT_NOTIFICATION_RETRY_SECONDS", 300, 30)
PLOT_NOTIFICATION_PROCESSING_TIMEOUT_SECONDS = env_int(
    "PLOT_NOTIFICATION_PROCESSING_TIMEOUT_SECONDS",
    600,
    60,
)
PLOT_NOTIFICATION_MAX_ATTEMPTS = env_int("PLOT_NOTIFICATION_MAX_ATTEMPTS", 3, 1)
PLOT_LOGIN_ATTEMPTS = 5
PLOT_LOGIN_IP_ATTEMPTS = 25
PLOT_LOGIN_LOCK_SECONDS = 300
PLOT_TRUSTED_PROXY_HOPS = env_int("PLOT_TRUSTED_PROXY_HOPS", 0, 0)
PLOT_AUTH_CHALLENGE_SECONDS = 300
PLOT_WEBAUTHN_RP_ID = os.getenv("PLOT_WEBAUTHN_RP_ID", "").strip()
PLOT_WEBAUTHN_ORIGIN = os.getenv("PLOT_WEBAUTHN_ORIGIN", "").strip()
PLOT_WEBAUTHN_RP_NAME = "Plot"
PLOT_SEARCH_REQUESTS_PER_MINUTE = 30
PLOT_IMAGE_ROOT = BASE_DIR / "image-data"
PLOT_IMAGE_ALLOWED_HOSTS = [
    "image.tmdb.org",
    "s4.anilist.co",
    "images.igdb.com",
    "covers.openlibrary.org",
    "search1.kakaocdn.net",
    "search2.kakaocdn.net",
    "image.yes24.com",
    "shopping-phinf.pstatic.net",
    "nl.go.kr",
    "*.nl.go.kr",
]
# Hosts an image from an allowed host may be redirected to, which are not allowed on their own: Open Library serves
# older covers from the Internet Archive, whose own address redirects again to one of its data servers.
PLOT_IMAGE_REDIRECT_HOSTS = {
    "covers.openlibrary.org": ["archive.org", "*.archive.org"],
}
PLOT_IMAGE_PROXY_CACHE_SECONDS = 2_592_000
PLOT_IMAGE_BROWSER_CACHE_SECONDS = 604_800
PLOT_IMAGE_PROXY_CACHE_MAX_BYTES = 2_147_483_648
PLOT_IMAGE_DOWNLOAD_MAX_BYTES = 15_728_640
PLOT_IMAGE_DOWNLOAD_MAX_PIXELS = 50_000_000
PLOT_IMAGE_DOWNLOAD_TIMEOUT_SECONDS = 15
PLOT_IMAGE_UPSTREAM_MAX_CONNECTIONS = 32
PLOT_IMAGE_UPSTREAM_KEEPALIVE_CONNECTIONS = 16
