# Trackit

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
registration is closed unless `TRACKIT_ALLOW_REGISTRATION=true`.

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
