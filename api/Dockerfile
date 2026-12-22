# Built on the Pi (linux/arm64) by `docker compose up -d --build`.
FROM python:3.14-slim-trixie
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --only-binary=:all: -r requirements.txt
COPY *.py ./
# Same id as the Pi's main user, who owns the folders on the SSD.
RUN useradd --uid 1000 --no-create-home house
USER house
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/api/health', timeout=4)"]
CMD ["sh", "-c", "umask 077 && exec uvicorn main:create_app --factory --host 0.0.0.0 --port 8001 --no-access-log"]
