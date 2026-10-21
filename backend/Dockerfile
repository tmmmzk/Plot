FROM python:3.12.15-slim@sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1

ARG APP_VERSION=development

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

LABEL org.opencontainers.image.title="Plot backend"
LABEL org.opencontainers.image.version="${APP_VERSION}"

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libpq-dev curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-license-tools.txt /app/
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY . /app
RUN python -m venv /tmp/license-tools \
    && /tmp/license-tools/bin/pip install --no-cache-dir -r /app/requirements-license-tools.txt \
    && /tmp/license-tools/bin/python /app/scripts/generate-third-party-notices.py --python /usr/local/bin/python \
    && rm -rf /tmp/license-tools
RUN groupadd --system plot \
    && useradd --system --gid plot --home-dir /app --shell /usr/sbin/nologin plot \
    && mkdir -p /app/image-data \
    && chmod +x /app/entrypoint.sh \
    && chown -R plot:plot /app

USER plot

EXPOSE 8000

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["gunicorn", "plot.wsgi:application", "--bind", "0.0.0.0:8000", "--worker-class", "gthread", "--workers", "3", "--threads", "8", "--timeout", "60"]
