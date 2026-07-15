import getpass

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q

from apps.core.models import UserSecurity


User = get_user_model()


def user_role(user) -> str:
    if user.is_superuser:
        return "소유자"
    if user.is_staff:
        return "관리자"
    return "일반 사용자"


class Command(BaseCommand):
    help = "Recover an account by replacing its password and clearing all additional login security."

    def add_arguments(self, parser):
        parser.add_argument("identifier", help="복구할 계정의 사용자 이름 또는 이메일")

    def handle(self, *args, **options):
        identifier = options["identifier"].strip()
        if not identifier:
            raise CommandError("사용자 이름 또는 이메일을 입력해 주세요.")

        matches = list(
            User.objects.filter(
                Q(username__iexact=identifier) | Q(email__iexact=identifier)
            ).order_by("id")[:2]
        )
        if not matches:
            raise CommandError("해당 사용자 이름 또는 이메일을 가진 계정을 찾을 수 없습니다.")
        if len(matches) > 1:
            raise CommandError("여러 계정이 일치합니다. 정확한 사용자 이름을 사용해 주세요.")

        target = matches[0]
        self.stdout.write(
            f"복구 대상: {target.username} ({target.email or '이메일 없음'}, {user_role(target)})"
        )
        self.stdout.write(
            "새 비밀번호를 설정하고 TOTP, 복구 코드, 패스키를 모두 제거합니다."
        )
        confirmation = input(f"계속하려면 사용자 이름 '{target.username}'을(를) 입력하세요: ").strip()
        if confirmation != target.username:
            raise CommandError("계정 복구를 취소했습니다.")

        password = getpass.getpass("새 비밀번호: ")
        password_confirmation = getpass.getpass("새 비밀번호 확인: ")
        if password != password_confirmation:
            raise CommandError("새 비밀번호가 서로 일치하지 않습니다.")

        try:
            validate_password(password, user=target)
        except ValidationError as exc:
            messages = "\n".join(f"- {message}" for message in exc.messages)
            raise CommandError(f"새 비밀번호가 비밀번호 정책을 충족하지 않습니다.\n{messages}") from exc

        with transaction.atomic():
            try:
                target = User.objects.select_for_update().get(pk=target.pk)
            except User.DoesNotExist as exc:
                raise CommandError("복구 도중 계정이 삭제되었습니다. 다시 시도해 주세요.") from exc

            target.set_password(password)
            target.save(update_fields=["password"])

            security = UserSecurity.objects.select_for_update().filter(user=target).first()
            if security is not None:
                security.totp_secret_encrypted = ""
                security.totp_confirmed_at = None
                security.totp_last_used_timecode = -1
                security.recovery_code_hashes = []
                security.save(
                    update_fields=[
                        "totp_secret_encrypted",
                        "totp_confirmed_at",
                        "totp_last_used_timecode",
                        "recovery_code_hashes",
                        "updated_at",
                    ]
                )

            target.plot_passkeys.all().delete()

        self.stdout.write(
            self.style.SUCCESS(
                f"계정 복구 완료: {target.username}. 기존 로그인 세션은 더 이상 유효하지 않습니다."
            )
        )
