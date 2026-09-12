from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("media", "0022_usermediaartwork_backdrop_focus"),
    ]

    operations = [
        migrations.CreateModel(
            name="MediaList",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("title", models.CharField(max_length=160)),
                ("description", models.TextField(blank=True)),
                ("cover_revision", models.CharField(blank=True, max_length=20)),
                ("share_token", models.UUIDField(blank=True, editable=False, null=True, unique=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="media_lists", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ["-updated_at", "-id"]},
        ),
        migrations.CreateModel(
            name="MediaListItem",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("position", models.PositiveIntegerField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("media", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="list_items", to="media.mediaitem")),
                ("media_list", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="items", to="media.medialist")),
            ],
            options={"ordering": ["position", "id"]},
        ),
        migrations.AddIndex(
            model_name="medialist",
            index=models.Index(fields=["user", "-updated_at"], name="media_list_user_updated_idx"),
        ),
        migrations.AddIndex(
            model_name="medialistitem",
            index=models.Index(fields=["media_list", "position"], name="media_list_item_pos_idx"),
        ),
        migrations.AddConstraint(
            model_name="medialistitem",
            constraint=models.UniqueConstraint(fields=("media_list", "media"), name="unique_media_list_media"),
        ),
        migrations.AddConstraint(
            model_name="medialistitem",
            constraint=models.UniqueConstraint(fields=("media_list", "position"), name="unique_media_list_position"),
        ),
    ]
