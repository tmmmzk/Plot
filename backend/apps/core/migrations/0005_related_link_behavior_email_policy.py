from django.conf import settings
from django.db import migrations, models


EMAIL_INDEX_NAME = "trackit_auth_user_email_ci_unique"


def get_user_model(apps):
    app_label, model_name = settings.AUTH_USER_MODEL.split(".", 1)
    return apps.get_model(app_label, model_name)


def normalize_existing_emails(apps, schema_editor):
    User = get_user_model(apps)
    claimed: set[str] = set()
    for user in User.objects.order_by("id").only("id", "email").iterator():
        email = (user.email or "").strip().lower()
        lookup = email.casefold()
        # Keep the oldest owner of a duplicated legacy email. Clearing only the
        # duplicate lets that account continue using its username until the
        # owner chooses a new email, and lets the unique index be installed.
        normalized = email if email and lookup not in claimed else ""
        if normalized:
            claimed.add(lookup)
        if user.email != normalized:
            User.objects.filter(pk=user.pk).update(email=normalized)


def create_email_index(apps, schema_editor):
    User = get_user_model(apps)
    table = schema_editor.quote_name(User._meta.db_table)
    email = schema_editor.quote_name("email")
    index = schema_editor.quote_name(EMAIL_INDEX_NAME)
    schema_editor.execute(
        f"CREATE UNIQUE INDEX {index} ON {table} (LOWER({email})) "
        f"WHERE {email} <> ''"
    )


def drop_email_index(apps, schema_editor):
    index = schema_editor.quote_name(EMAIL_INDEX_NAME)
    schema_editor.execute(f"DROP INDEX IF EXISTS {index}")


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0004_userpreferences_avatar_data_url"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="related_link_behavior",
            field=models.CharField(
                choices=[
                    ("internal", "Open inside Trackit"),
                    ("external", "Open the provider page"),
                ],
                default="internal",
                max_length=10,
            ),
        ),
        migrations.RunPython(normalize_existing_emails, migrations.RunPython.noop),
        migrations.RunPython(create_email_index, drop_email_index),
    ]
