import json

from django.core.serializers.json import DjangoJSONEncoder
from django.http import HttpResponse
from django.utils import timezone
from ninja import File, UploadedFile
from ninja.security import django_auth

from ..api_errors import ApiError
from ..csrf import require_csrf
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


def _refuse_constant(name: str):
    raise ValueError(f"{name} is not standard JSON")


def _has_nul(value) -> bool:
    """Whether any key or text holds a NUL character, which PostgreSQL cannot store."""
    pending = [value]
    while pending:
        value = pending.pop()
        if isinstance(value, str):
            if "\x00" in value:
                return True
        elif isinstance(value, dict):
            pending.extend(value.keys())
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
    return False


@router.post("/auth/data/import", response=DataImportOut, auth=django_auth, operation_id="apps_core_api_import_data")
def import_data(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > DATA_IMPORT_MAX_BYTES:
        raise ApiError(400, "backup_file_too_large", max_mb=DATA_IMPORT_MAX_BYTES // (1024 * 1024))
    try:
        content = file.read(DATA_IMPORT_MAX_BYTES + 1)
    except OSError as exc:
        raise ApiError(400, "backup_file_unreadable") from exc
    if len(content) > DATA_IMPORT_MAX_BYTES:
        raise ApiError(400, "backup_file_too_large", max_mb=DATA_IMPORT_MAX_BYTES // (1024 * 1024))
    try:
        # Standard JSON only: NaN and Infinity cannot be stored. An integer too long to read or nesting too deep
        # to follow is refused too.
        payload = json.loads(content.decode("utf-8"), parse_constant=_refuse_constant)
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        raise ApiError(400, "backup_file_not_json") from exc
    if _has_nul(payload):
        raise ApiError(400, "backup_file_not_json")
    return import_user_data(
        request.user,
        payload,
        validate_home_sections=lambda value: validate_home_sections(value, request.user),
        validate_avatar=validate_avatar_data_url,
    )
