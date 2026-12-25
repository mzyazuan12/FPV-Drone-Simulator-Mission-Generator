FROM python:3.13-slim
WORKDIR /app
COPY pyproject.toml ./
COPY simforge ./simforge
RUN pip install --no-cache-dir -e .
# The racing line is many small matrices, and sharing those between threads makes it slower.
ENV OPENBLAS_NUM_THREADS=1
USER nobody
CMD ["uvicorn", "simforge.api:application", "--host", "0.0.0.0", "--port", "8000"]
