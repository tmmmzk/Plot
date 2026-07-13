from importlib import import_module

from django.conf import settings
from django.db import migrations


EMAIL_INDEX_NAME = "plot_auth_user_email_ci_unique"
SESSION_KEY_SUFFIXES = (
    "pending_two_factor",
    "pending_totp_setup",
    "passkey_registration",
    "passkey_login",
)


def rename_email_index(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return

    with schema_editor.connection.cursor() as cursor:
        cursor.execute("SELECT to_regclass(%s)", [EMAIL_INDEX_NAME])
        if cursor.fetchone()[0] is not None:
            return
        cursor.execute(
            """
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = current_schema()
              AND indexname LIKE %s
              AND indexname <> %s
            ORDER BY indexname
            LIMIT 1
            """,
            ["%_auth_user_email_ci_unique", EMAIL_INDEX_NAME],
        )
        row = cursor.fetchone()

    if row is None:
        return

    old_index = schema_editor.quote_name(row[0])
    new_index = schema_editor.quote_name(EMAIL_INDEX_NAME)
    schema_editor.execute(f"ALTER INDEX {old_index} RENAME TO {new_index}")


def rename_session_keys(apps, schema_editor):
    Session = apps.get_model("sessions", "Session")
    SessionStore = import_module(settings.SESSION_ENGINE).SessionStore

    for session in Session.objects.only("session_key", "session_data").iterator():
        store = SessionStore(session_key=session.session_key)
        data = store.decode(session.session_data)
        changed = False

        for key in list(data):
            for suffix in SESSION_KEY_SUFFIXES:
                if key == f"plot_{suffix}" or not key.endswith(f"_{suffix}"):
                    continue
                data[f"plot_{suffix}"] = data.pop(key)
                changed = True
                break

        if changed:
            Session.objects.filter(session_key=session.session_key).update(
                session_data=store.encode(data)
            )


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0006_usersecurity_passkeycredential"),
        ("sessions", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(rename_email_index, migrations.RunPython.noop),
        migrations.RunPython(rename_session_keys, migrations.RunPython.noop),
    ]
