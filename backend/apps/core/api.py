from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.middleware.csrf import get_token
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth
from ninja.utils import check_csrf

router = Router(tags=["auth"])
User = get_user_model()


class UserOut(Schema):
    id: int
    username: str
    email: str
    is_staff: bool
    is_superuser: bool


class RegisterIn(Schema):
    username: str
    email: str = ""
    password: str


class LoginIn(Schema):
    username: str
    password: str


def user_payload(user) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "is_staff": user.is_staff,
        "is_superuser": user.is_superuser,
    }


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "CSRF verification failed")


@router.get("/auth/csrf", auth=None)
def csrf(request):
    return {"csrfToken": get_token(request)}


@router.get("/auth/me", response=UserOut, auth=django_auth)
def me(request):
    return user_payload(request.user)


@router.post("/auth/register", response=UserOut, auth=None)
def register(request, payload: RegisterIn):
    require_csrf(request)
    is_first_user = not User.objects.exists()

    if not is_first_user:
        if not settings.TRACKIT_ALLOW_REGISTRATION:
            raise HttpError(403, "Registration is closed")

    if User.objects.filter(username=payload.username).exists():
        raise HttpError(409, "Username already exists")

    try:
        validate_password(payload.password)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc

    user = User.objects.create_user(
        username=payload.username,
        email=payload.email,
        password=payload.password,
        is_staff=is_first_user,
        is_superuser=is_first_user,
    )
    login(request, user)
    return user_payload(user)


@router.post("/auth/login", response=UserOut, auth=None)
def login_view(request, payload: LoginIn):
    require_csrf(request)
    user = authenticate(request, username=payload.username, password=payload.password)
    if user is None:
        raise HttpError(401, "Invalid username or password")
    login(request, user)
    return user_payload(user)


@router.post("/auth/logout", auth=django_auth)
def logout_view(request):
    logout(request)
    return {"ok": True}
