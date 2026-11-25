from apps.core.admin_api import router as admin_router
from apps.core.api_common import preferences_payload, user_payload
from apps.core.api_errors import ApiError
from apps.core.api import router as core_router
from apps.core.api_schemas import PreferencesOut, UserOut
from apps.core.models import get_user_preferences
from apps.core.request_text import StorableTextParser
from apps.core.security_api import router as security_router
from apps.media.api import router as media_router
from apps.media.api_schemas import LibraryRecordOut
from apps.media.contract import catalog_auth
from apps.media.serializers import library_records_payload
from apps.notifications.api import router as notifications_router
from apps.providers.api import router as providers_router
from django.db import DatabaseError, connection
from django.http import JsonResponse
from ninja import NinjaAPI, Schema
from ninja.errors import AuthenticationError, HttpError, ValidationError

# The schema and its docs page would answer anyone without signing in. The catalog contract reads the schema
# through get_openapi_schema(), which does not need them.
api = NinjaAPI(title="Plot API", version="0.1.0", openapi_url=None, docs_url=None, parser=StorableTextParser())

# Pages from before error codes show only the detail; all they can usefully be told is to load the new page,
# which words the code. Pages that read codes ignore it.
OLD_PAGE_DETAIL = "새 버전이 배포되었습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요."


@api.exception_handler(ApiError)
def api_error(request, exc):
    body = {"code": exc.code, "params": exc.params, "detail": OLD_PAGE_DETAIL}
    if exc.field:
        body["field"] = exc.field
    return JsonResponse(body, status=exc.status_code)


# What ninja itself says when its own session check finds no CSRF token.
NINJA_CSRF_FAILURE = "CSRF check Failed"


@api.exception_handler(ValidationError)
def request_invalid(request, exc):
    """A body or query that does not fit its schema, which the screens do not send; worded like `invalid_request`."""
    return api_error(request, ApiError(422, "invalid_request"))


@api.exception_handler(HttpError)
def http_error(request, exc):
    """Refusals ninja raises itself rather than through ApiError. A request without a signed-in session, such as
    one sent after the session ended, is named so the screen can take the user to sign in; the sign-in requests'
    own 401s are ApiErrors with codes of their own. Its CSRF check is named as Plot's own is; anything else keeps
    ninja's body."""
    if isinstance(exc, AuthenticationError):
        return api_error(request, ApiError(401, "authentication_required"))
    # Ninja turns a refusal its body parser raises into a plain 400; the refusal keeps its own code.
    if isinstance(exc.__cause__, ApiError):
        return api_error(request, exc.__cause__)
    if exc.status_code == 403 and str(exc) == NINJA_CSRF_FAILURE:
        return api_error(request, ApiError(403, "csrf_failed"))
    return JsonResponse({"detail": str(exc)}, status=exc.status_code)


api.add_router("", core_router)
api.add_router("", security_router)
api.add_router("/admin", admin_router)
api.add_router("/providers", providers_router)
api.add_router("/media", media_router)
api.add_router("/notifications", notifications_router)


class BootstrapOut(Schema):
    user: UserOut
    preferences: PreferencesOut
    library: list[LibraryRecordOut]


# The library rows follow the catalog contract, so an open tab of an older release is told to refresh.
@api.get("/bootstrap", response=BootstrapOut, auth=catalog_auth)
def bootstrap(request):
    return {
        "user": user_payload(request.user),
        "preferences": preferences_payload(get_user_preferences(request.user)),
        "library": library_records_payload(request.user),
    }


@api.get("/health", auth=None)
def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except DatabaseError:
        return JsonResponse({"status": "unavailable"}, status=503)
    return {"status": "ok"}
