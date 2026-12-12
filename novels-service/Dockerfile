# Mayoi's light-novel service (novels-service/server.py): lightnovel-crawler behind a small HTTP API.
FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir "lightnovel-crawler>=4.14,<5"
COPY server.py .
ENV PORT=10000
EXPOSE 10000
CMD ["python", "server.py"]
