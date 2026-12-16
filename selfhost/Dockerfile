ARG CHAT_LOCAL_PYTHON_IMAGE
FROM ${CHAT_LOCAL_PYTHON_IMAGE}
WORKDIR /app
COPY selfhost/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY selfhost/backend.py .
COPY selfhost/frontend/ frontend/
COPY public/assets/img/pattern.svg assets/pattern.svg
COPY public/assets/fonts/tgico.woff assets/tgico.woff
COPY LICENSE /app/LICENSE
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1000:1000
CMD ["python","-m","uvicorn","backend:app","--host","0.0.0.0","--port","8000","--workers","1","--ws-max-size","65536"]
