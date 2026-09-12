FROM python:3.12.14-slim@sha256:78387bc3881b8273120a12ebe6c1ab22b018ccc2c9adf565ae1ac9b536e184ea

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
