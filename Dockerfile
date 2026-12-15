FROM node:22-bookworm-slim AS web
WORKDIR /build
ENV NEXT_TELEMETRY_DISABLED=1
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY frontend/next.config.mjs frontend/tsconfig.json ./
COPY frontend/app/ ./app/
RUN npm run build

FROM python:3.13-slim-bookworm AS deps
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --python /usr/local/bin/python --locked --no-dev --no-install-project --no-cache
COPY model_files.py ./
RUN .venv/bin/python model_files.py --answers

FROM python:3.13-slim-bookworm
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CORTEX_RELEASE=1
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/.venv ./.venv
COPY --from=deps /app/.local ./.local
COPY --from=web /build/out ./frontend/out
COPY *.py ./
COPY migrations/ ./migrations/
COPY web/ ./web/
USER 10001:10001
EXPOSE 8030
HEALTHCHECK --interval=15s --timeout=9s --start-period=60s --retries=3 CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8030/health/ready', timeout=8).close()"]
CMD ["python", "-m", "uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8030", "--no-access-log", "--no-proxy-headers"]
