from ninja.errors import HttpError
from ninja.utils import check_csrf


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요")
