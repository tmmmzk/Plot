from django.core.exceptions import ValidationError


class PasswordLengthValidator:
    def __init__(self, min_length: int = 10, max_length: int = 128):
        self.min_length = min_length
        self.max_length = max_length

    def validate(self, password: str, user=None) -> None:
        if len(password) < self.min_length:
            raise ValidationError(
                f"최소 {self.min_length}자 이상이어야 합니다.",
                code="password_too_short",
                params={"min_length": self.min_length},
            )
        if len(password) > self.max_length:
            raise ValidationError(
                f"최대 {self.max_length}자 이하여야 합니다.",
                code="password_too_long",
                params={"max_length": self.max_length},
            )

    def get_help_text(self) -> str:
        return f"비밀번호는 {self.min_length}자 이상 {self.max_length}자 이하여야 합니다."
