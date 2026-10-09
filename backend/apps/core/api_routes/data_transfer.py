import json

from django.core.serializers.json import DjangoJSONEncoder
from django.http import HttpResponse
from django.utils import timezone
from ninja import File, UploadedFile
from ninja.errors import HttpError
from ninja.security import django_auth

from ..api_common import require_csrf
from ..home_sections import validate_home_sections
from ..api_schemas import DataImportOut
from ..data_transfer import export_user_data, import_user_data
from ..profile_images import validate_avatar_data_url
from .router import router

DATA_IMPORT_MAX_BYTES = 25 * 1024 * 1024


@router.get("/auth/data/export", auth=django_auth, operation_id="apps_core_api_export_data")
def export_data(request):
    content = json.dumps(export_user_data(request.user), cls=DjangoJSONEncoder, ensure_ascii=False, indent=2)
    response = HttpResponse(content, content_type="application/json; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="plot-backup-{timezone.localdate().isoformat()}.json"'
    return response


@router.post("/auth/data/import", response=DataImportOut, auth=django_auth, operation_id="apps_core_api_import_data")
def import_data(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > DATA_IMPORT_MAX_BYTES:
        raise HttpError(400, "백업 파일은 25MB 이하여야 합니다")
    try:
        content = file.read(DATA_IMPORT_MAX_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "백업 파일을 읽지 못했습니다") from exc
    if len(content) > DATA_IMPORT_MAX_BYTES:
        raise HttpError(400, "백업 파일은 25MB 이하여야 합니다")
    try:
        payload = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HttpError(400, "올바른 JSON 백업 파일이 아닙니다") from exc
    return import_user_data(
        request.user,
        payload,
        validate_home_sections=lambda value: validate_home_sections(value, request.user),
        validate_avatar=validate_avatar_data_url,
    )
