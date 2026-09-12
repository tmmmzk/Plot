from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("media", "0020_usermediaartwork")]
    operations = [migrations.AddField(
        model_name="trackingentry", name="library_category",
        field=models.CharField(blank=True, default="", max_length=20, choices=[
            ("movie", "Movie"), ("tv", "TV"), ("anime", "Anime"), ("manga", "Manga"),
            ("game", "Game"), ("book", "Book"), ("comic", "Comic"), ("boardgame", "Board Game"),
        ]),
    )]
