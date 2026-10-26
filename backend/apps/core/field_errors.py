from ninja.errors import HttpError


class FieldError(HttpError):
    """An error about one request field, which the client marks on that field's input."""

    def __init__(self, status_code: int, message: str, field: str):
        super().__init__(status_code, message)
        self.field = field
