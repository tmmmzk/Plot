"""Keep route composition and provider orchestration out of lower-level modules."""

import ast
import importlib.util
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

BACKEND_ROOT = Path(__file__).resolve().parents[2]


def production_modules():
    modules = {}
    for directory in (
        "core/api_routes",
        "media/api_routes",
        "media/release_providers",
        "providers/adapters",
    ):
        for path in (BACKEND_ROOT / "apps" / directory).glob("*.py"):
            parts = list(path.relative_to(BACKEND_ROOT).with_suffix("").parts)
            if parts[-1] == "__init__":
                parts.pop()
            modules[".".join(parts)] = path
    return modules


def dependencies(module, path):
    package = module if path.name == "__init__.py" else module.rsplit(".", 1)[0]
    result = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            result.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            source = node.module or ""
            if node.level:
                source = importlib.util.resolve_name("." * node.level + source, package)
            result.add(source)
            result.update(f"{source}.{alias.name}" for alias in node.names)
    return result


class ModuleBoundaryTests(SimpleTestCase):
    def test_routes_and_adapters_do_not_import_their_composition_modules(self):
        for name, path in production_modules().items():
            forbidden = None
            if name.startswith("apps.media.api_routes."):
                forbidden = "apps.media.api"
            elif name.startswith("apps.core.api_routes."):
                forbidden = "apps.core.api"
            elif name.startswith("apps.media.release_providers."):
                forbidden = "apps.media.releases"
            elif name.startswith("apps.providers.adapters."):
                forbidden = "apps.providers.search"
            if forbidden:
                with self.subTest(module=name):
                    self.assertNotIn(forbidden, dependencies(name, path))

    def test_adapters_and_routes_can_be_imported_before_api_composition(self):
        # A fresh interpreter catches cycles hidden by Django's usual import order.
        code = """
import os
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'plot.settings')
import django
django.setup()
from importlib import import_module
for name in (
    'apps.providers.adapters.tmdb',
    'apps.providers.adapters.anilist',
    'apps.providers.adapters.igdb',
    'apps.providers.adapters.kakao_books',
    'apps.providers.adapters.national_library',
    'apps.providers.adapters.open_library',
    'apps.providers.adapters.yes24',
    'apps.media.api_routes.library',
    'apps.media.api_routes.catalog',
    'apps.core.api_routes.auth',
    'apps.core.api_routes.preferences',
    'apps.media.release_providers.anilist',
    'apps.media.release_providers.tmdb',
    'apps.media.release_providers.igdb',
    'apps.media.image_sources',
    'apps.media.image_processing',
    'apps.media.image_storage',
    'apps.media.image_views',
    'plot.api',
):
    import_module(name)
from plot.api import api
assert api.get_openapi_schema()['paths']['/api/media/library']
"""
        result = subprocess.run(
            [sys.executable, "-c", code],
            cwd=BACKEND_ROOT,
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
