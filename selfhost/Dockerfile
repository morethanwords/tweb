ARG PYTHON_IMAGE
FROM ${PYTHON_IMAGE}
ARG INSTALL_PYTHON_REQUIREMENTS=1
WORKDIR /app
COPY selfhost/requirements.txt .
RUN if [ "$INSTALL_PYTHON_REQUIREMENTS" = 1 ]; then python -m pip install --no-cache-dir -r requirements.txt; \
    else echo 'Using shared host Python runtime'; fi
COPY selfhost/backend.py .
COPY selfhost/frontend/ frontend/
COPY public/assets/img/pattern.svg assets/pattern.svg
COPY public/assets/fonts/tgico.woff assets/tgico.woff
COPY LICENSE /app/LICENSE
# Local checkouts may use umask 077; image permissions must not depend on it.
RUN find /app -type d -exec chmod 0755 {} + \
    && find /app -type f -exec chmod 0644 {} +
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1000:1000
CMD ["sh", "-ec", "exec \"${PYTHON_BIN:-python}\" -m uvicorn backend:app --host 0.0.0.0 --port 8000 --workers 1 --ws-max-size 65536"]
