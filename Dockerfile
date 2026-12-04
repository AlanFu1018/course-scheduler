FROM node:24-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/python \
    && /opt/python/bin/pip install --no-cache-dir --only-binary=:all: groq==1.7.0 \
    && /opt/python/bin/python -c "from groq import Groq; import sqlite3" \
    && install -d -o node -g node /data

WORKDIR /app
COPY package.json ./
COPY src/ src/
COPY config/llm.yaml config/
COPY frontend/dist/ frontend/dist/
COPY viewer/ viewer/
COPY syllabus_extracting/ syllabus_extracting/
COPY deploy/start.sh deploy/

ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=192 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    SYLLABUS_DB_PATH=/data/course_scheduler.sqlite3 \
    PLANNER_BIND_ADDRESS=0.0.0.0

# The planner opens .planning-checkpoints.sqlite in its working directory.
WORKDIR /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/opt/python/bin/python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3000/review', timeout=3).close()"]
CMD ["bash", "/app/deploy/start.sh"]
