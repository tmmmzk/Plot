from django.db import DatabaseError, connection
from django.http import JsonResponse
from ninja import NinjaAPI

from apps.core.admin_api import router as admin_router
from apps.core.api import router as core_router
from apps.core.security_api import router as security_router
from apps.media.api import router as media_router
from apps.providers.api import router as providers_router

api = NinjaAPI(title="Plot API", version="0.1.0")

api.add_router("", core_router)
api.add_router("", security_router)
api.add_router("/admin", admin_router)
api.add_router("/providers", providers_router)
api.add_router("/media", media_router)


@api.get("/health", auth=None)
def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except DatabaseError:
        return JsonResponse({"status": "unavailable"}, status=503)
    return {"status": "ok"}
