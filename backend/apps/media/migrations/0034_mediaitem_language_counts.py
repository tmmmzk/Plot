from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('media', '0033_mediafacet_publisher'),
    ]

    operations = [
        migrations.AddField(
            model_name='mediaitem',
            name='episode_count',
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='mediaitem',
            name='language',
            field=models.CharField(blank=True, max_length=3),
        ),
        migrations.AddField(
            model_name='mediaitem',
            name='page_count',
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
    ]
