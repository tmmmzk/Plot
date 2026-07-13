# Plot

Self-hosted media tracker scaffold with Django, PostgreSQL, Redis/Celery, and React/Vite.

## Stack

- Backend: Django, Django Ninja, session auth, CSRF
- Frontend: React, Vite, TypeScript, TanStack Query
- Database: PostgreSQL
- Worker: Celery with Redis
- Runtime: Docker Compose

## Run

```bash
cp .env.example .env
docker compose up -d --build
```

Open:

- App: http://localhost:8080
- Admin: http://localhost:8080/admin/
- API health: http://localhost:8080/api/health

The first registered user becomes staff and superuser. After that,
registration is closed unless `PLOT_ALLOW_REGISTRATION=true`.

## Releases

Pull requests targeting `main` build the AMD64 images for validation only. They
do not publish images to GHCR or use the self-hosted ARM64 runner. Regular
pushes to `develop` and `main` do not start this workflow.

To publish a release, tag the release commit on `main` with a semantic version:

```bash
git switch main
git pull --ff-only
git tag -a v1.0.0 -m "v1.0.0"
git push origin v1.0.0
```

The tag workflow builds native AMD64 and ARM64 images, publishes a combined
multi-architecture image to GHCR, and creates a GitHub Release. It publishes
`1.0.0`, `1.0`, `1`, `latest`, and commit SHA image tags. The application also
shows `1.0.0` under Settings > Information.

## Account security

Account settings support authenticator-app 2FA (TOTP), one-time recovery
codes, and passwordless passkeys. TOTP secrets are encrypted with
`PLOT_CREDENTIAL_SECRET`; keep that value stable and backed up.

Passkeys work on `localhost` during development. For a production deployment,
serve the app over HTTPS and set both values to the public address:

```dotenv
PLOT_WEBAUTHN_RP_ID=plot.example.com
PLOT_WEBAUTHN_ORIGIN=https://plot.example.com
```

The relying-party ID is a hostname without a scheme or port. The origin must
include the scheme and any non-default port.

## Provider Settings

Seeded providers:

- TMDB
- AniList
- IGDB
- Kakao Books
- Naver Books
- Open Library

Providers are enabled by default. They can be disabled, prioritized,
health-checked, and given encrypted credentials from Settings or Django admin.

Search is implemented for:

- AniList and Open Library without credentials
- TMDB with `{"api_key":"..."}` or `{"access_token":"..."}`
- Kakao Books with `{"api_key":"..."}`
- Naver Books with `{"client_id":"...","client_secret":"..."}`
- IGDB with `{"client_id":"...","client_secret":"..."}` or an existing `access_token`

## Cache policy

Provider responses are cached in Redis according to how likely they are to change:

- upcoming media: 1 hour
- airing or otherwise active media: 6 hours
- completed details: 180 days
- completed season structures and static catalog data: 1 year
- search results: 24 hours

Stored library metadata is refreshed on a separate schedule: 6 hours for
upcoming media, 24 hours for active media, 180 days for completed media, and
1 year for static book/comic data. Every cache entry still has an expiry, and
the manual metadata refresh action bypasses provider caches.

All durations can be overridden with the `PLOT_CACHE_*`,
`PLOT_DETAIL_STABLE_CACHE_SECONDS`, `PLOT_STRUCTURE_STABLE_CACHE_SECONDS`,
`PLOT_STATIC_CACHE_SECONDS`, and `PLOT_METADATA_*_REFRESH_SECONDS` environment
variables documented in `.env.example`.

## Development

Backend:

```bash
cd backend
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

Frontend:

```bash
cd frontend
npm install
npm run dev
```
