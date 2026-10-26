from apps.core.admin_api import router as admin_router
from apps.core.api_common import preferences_payload, user_payload
from apps.core.api import router as core_router
from apps.core.api_schemas import PreferencesOut, UserOut
from apps.core.field_errors import FieldError
from apps.core.models import get_user_preferences
from apps.core.security_api import UnknownPasskey, router as security_router
from apps.media.api import router as media_router
from apps.media.api_schemas import LibraryRecordOut
from apps.media.contract import CatalogContractMismatch, catalog_auth
from apps.media.serializers import library_records_payload
from apps.notifications.api import router as notifications_router
from apps.providers.api import router as providers_router
from django.db import DatabaseError, connection
from django.http import JsonResponse
from ninja import NinjaAPI, Schema

api = NinjaAPI(title="Plot API", version="0.1.0")

# Shaped like Ninja's own validation errors, so the client marks the field's input the same way.
@api.exception_handler(FieldError)
def field_error(request, exc):
    return api.create_response(request, {"detail": [{"loc": ["body", exc.field], "msg": str(exc)}]}, status=exc.status_code)


@api.exception_handler(CatalogContractMismatch)
def catalog_contract_mismatch(request, exc):
    return JsonResponse({"code": "contract_mismatch", "detail": "새 버전이 배포되었습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요."}, status=409)


# The code lets the browser tell the password manager to drop the passkey.
@api.exception_handler(UnknownPasskey)
def unknown_passkey(request, exc):
    return JsonResponse({"code": "unknown_passkey", "detail": str(exc)}, status=exc.status_code)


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
