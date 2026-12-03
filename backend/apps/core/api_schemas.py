from datetime import datetime
from typing import Annotated, Any, Literal

from ninja import Schema
from pydantic import Field

from .home_sections import HomeSectionKey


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
    # The language the sign-up screen showed, so the new account starts in it.
    language: str = ""


class LoginIn(Schema):
    password: str
    email: str = ""
    # Kept as a transition path for accounts created before email became the
    # login identifier and for rolling frontend/backend deployments.
    username: str = ""


class ProfileUpdateIn(Schema):
    username: str | None = None
    email: str | None = None


class PasswordChangeIn(Schema):
    current_password: str
    new_password: str


class BuiltinHomeSectionSchema(Schema):
    key: HomeSectionKey
    limit: int = 12


class ListHomeSectionSchema(Schema):
    key: Literal["list"]
    list_id: int
    limit: int = 12


HomeSectionSchema = Annotated[BuiltinHomeSectionSchema | ListHomeSectionSchema, Field(discriminator="key")]


class PreferencesOut(Schema):
    theme: str
    setup_completed: bool
    search_sources: dict[str, list[str]]
    date_format: str
    time_format: str
    week_starts_on: str
    locale: str
    language: str
    set_finished_on_complete: bool
    set_started_on_progress: bool
    complete_all_tv_seasons: bool
    library_grouping: str
    duplicate_display: str
    library_sort: str
    related_link_behavior: str
    show_voice_actor_info: bool
    avatar_data_url: str
    home_background_url: str
    home_sections: list[HomeSectionSchema]


class PreferencesPatchIn(Schema):
    theme: str | None = None
    setup_completed: bool | None = None
    search_sources: dict[str, list[str]] | None = None
    date_format: str | None = None
    time_format: str | None = None
    week_starts_on: str | None = None
    locale: str | None = None
    language: str | None = None
    set_finished_on_complete: bool | None = None
    set_started_on_progress: bool | None = None
    complete_all_tv_seasons: bool | None = None
    library_grouping: str | None = None
    duplicate_display: str | None = None
    library_sort: str | None = None
    related_link_behavior: str | None = None
    show_voice_actor_info: bool | None = None
    avatar_data_url: str | None = None
    home_sections: list[HomeSectionSchema] | None = None


class DataImportOut(Schema):
    media_count: int
    tracking_count: int
    episode_watch_count: int
    event_count: int


class SecuritySudoIn(Schema):
    current_password: str = ""
    code: str = ""


class CodeIn(Schema):
    code: str


class PasskeyRegistrationIn(Schema):
    name: str = ""
    credential: dict[str, Any]


class PasskeyAuthenticationIn(Schema):
    credential: dict[str, Any]


class PasskeyOut(Schema):
    id: int
    credential_id: str
    name: str
    created_at: datetime
    last_used_at: datetime | None
    backed_up: bool


class SecurityStatusOut(Schema):
    totp_enabled: bool
    recovery_codes_remaining: int
    passkeys: list[PasskeyOut]
    passkey_rp_id: str | None
    passkey_user_id: str | None
    sudo_mode_expires_at: datetime | None


class ManagedUserOut(Schema):
    id: int
    username: str
    email: str
    avatar_data_url: str
    role: str
    is_active: bool
    last_login: datetime | None


class ManagedUserCreateIn(Schema):
    username: str
    email: str
    password: str
    current_password: str
    role: str = "user"


class ManagedUserUpdateIn(Schema):
    current_password: str
    is_active: bool | None = None
    role: str | None = None


class ManagedUserPasswordResetIn(Schema):
    current_password: str
    new_password: str
    reset_security: bool = False


class AuthPosterOut(Schema):
    tmdb_id: int
    media_type: str
    title: str
    year: int | None
    poster_path: str
    image_url: str


class AuthPosterSelectionIn(Schema):
    tmdb_id: int
    media_type: str
    title: str
    year: int | None = None
    poster_path: str


class AuthPostersUpdateIn(Schema):
    posters: list[AuthPosterSelectionIn]
