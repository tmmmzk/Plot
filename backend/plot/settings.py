import os
from pathlib import Path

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

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = env_bool("DJANGO_SESSION_COOKIE_SECURE", False)
CSRF_COOKIE_SECURE = env_bool("DJANGO_CSRF_COOKIE_SECURE", False)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
X_FRAME_OPTIONS = "DENY"
SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", False)
SECURE_HSTS_SECONDS = env_int("DJANGO_SECURE_HSTS_SECONDS", 0)
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0
SECURE_HSTS_PRELOAD = env_bool("DJANGO_SECURE_HSTS_PRELOAD", False)

PLOT_ALLOW_REGISTRATION = env_bool("PLOT_ALLOW_REGISTRATION", False)
PLOT_CREDENTIAL_SECRET = os.getenv("PLOT_CREDENTIAL_SECRET", SECRET_KEY)
PLOT_SEARCH_CACHE_SECONDS = env_int("PLOT_SEARCH_CACHE_SECONDS", 86_400, 1)
PLOT_SEARCH_CACHE_CLEAR_COOLDOWN_SECONDS = env_int(
    "PLOT_SEARCH_CACHE_CLEAR_COOLDOWN_SECONDS",
    60,
    60,
)
PLOT_CACHE_UPCOMING_SECONDS = env_int("PLOT_CACHE_UPCOMING_SECONDS", 3_600, 60)
PLOT_CACHE_ACTIVE_SECONDS = env_int("PLOT_CACHE_ACTIVE_SECONDS", 21_600, 60)
PLOT_DETAIL_STABLE_CACHE_SECONDS = env_int("PLOT_DETAIL_STABLE_CACHE_SECONDS", 15_552_000, 60)
PLOT_STRUCTURE_STABLE_CACHE_SECONDS = env_int("PLOT_STRUCTURE_STABLE_CACHE_SECONDS", 31_536_000, 60)
PLOT_STATIC_CACHE_SECONDS = env_int("PLOT_STATIC_CACHE_SECONDS", 31_536_000, 60)
PLOT_METADATA_UPCOMING_REFRESH_SECONDS = env_int("PLOT_METADATA_UPCOMING_REFRESH_SECONDS", 21_600, 60)
PLOT_METADATA_ACTIVE_REFRESH_SECONDS = env_int("PLOT_METADATA_ACTIVE_REFRESH_SECONDS", 86_400, 60)
PLOT_METADATA_STABLE_REFRESH_SECONDS = env_int("PLOT_METADATA_STABLE_REFRESH_SECONDS", 15_552_000, 60)
PLOT_METADATA_STATIC_REFRESH_SECONDS = env_int("PLOT_METADATA_STATIC_REFRESH_SECONDS", 31_536_000, 60)
PLOT_METADATA_RETRY_SECONDS = env_int("PLOT_METADATA_RETRY_SECONDS", 300, 30)
PLOT_LOGIN_ATTEMPTS = env_int("PLOT_LOGIN_ATTEMPTS", 5, 1)
PLOT_LOGIN_LOCK_SECONDS = env_int("PLOT_LOGIN_LOCK_SECONDS", 300, 1)
PLOT_AUTH_CHALLENGE_SECONDS = env_int("PLOT_AUTH_CHALLENGE_SECONDS", 300, 60)
PLOT_SUDO_MODE_SECONDS = env_int("PLOT_SUDO_MODE_SECONDS", 300, 60)
PLOT_WEBAUTHN_RP_ID = os.getenv("PLOT_WEBAUTHN_RP_ID", "").strip()
PLOT_WEBAUTHN_ORIGIN = os.getenv("PLOT_WEBAUTHN_ORIGIN", "").strip()
PLOT_WEBAUTHN_RP_NAME = os.getenv("PLOT_WEBAUTHN_RP_NAME", "Plot").strip() or "Plot"
PLOT_SEARCH_REQUESTS_PER_MINUTE = env_int("PLOT_SEARCH_REQUESTS_PER_MINUTE", 30, 1)

CELERY_BROKER_URL = REDIS_URL
CELERY_RESULT_BACKEND = REDIS_URL
CELERY_TASK_TRACK_STARTED = True
