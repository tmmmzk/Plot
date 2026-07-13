FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libpq-dev curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY . /app
RUN groupadd --system plot \
    && useradd --system --gid plot --home-dir /app --shell /usr/sbin/nologin plot \
    && chmod +x /app/entrypoint.sh \
    && chown -R plot:plot /app

USER plot

EXPOSE 8000

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["gunicorn", "plot.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3"]
