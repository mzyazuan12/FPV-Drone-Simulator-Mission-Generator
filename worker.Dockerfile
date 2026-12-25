# Webots only ships for amd64. On Apple silicon Docker runs it through Rosetta.
FROM --platform=linux/amd64 cyberbotics/webots:R2025a-ubuntu22.04
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY pyproject.toml ./
COPY simforge ./simforge
RUN pip install --no-cache-dir -e '.[dev]'
COPY webots ./webots
RUN make -C webots/controllers/pilot
ENV USER=root QTWEBENGINE_DISABLE_SANDBOX=1 OPENBLAS_NUM_THREADS=1
CMD ["python3", "-m", "simforge.worker"]
