from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0017_authposter_w342_revisions"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="language",
            field=models.CharField(choices=[("ko", "Korean"), ("en", "English")], default="ko", max_length=5),
        ),
    ]
