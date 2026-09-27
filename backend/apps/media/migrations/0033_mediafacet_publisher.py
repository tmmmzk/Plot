from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('media', '0032_mediaitem_detail_refresh_due_at'),
    ]

    operations = [
        migrations.AlterField(
            model_name='mediafacet',
            name='kind',
            field=models.CharField(choices=[('genre', 'Genre'), ('studio', 'Studio'), ('creator', 'Creator'), ('platform', 'Platform'), ('publisher', 'Publisher')], max_length=10),
        ),
    ]
