# SimForge

Describe a drone race in plain English and get a course you can fly in [Webots](https://cyberbotics.com). I built it alone for the AGI House hackathon next to the AI+ Expo in Washington, DC in June 2025.

## How it works

1. The web app sends your description, and optionally an image, to a FastAPI gateway.
2. A language model turns it into mission settings: environment, laps, wind and hazards.
3. The gateway writes a Webots world file from a Jinja template and opens the simulator.
4. Telemetry comes back over HTTP and Socket.IO, and lap times go on a leaderboard.

Missions are stored in MongoDB.

## Layout

| Path | What is there |
|---|---|
| `backend/gateway/` | FastAPI app, mission compiler, Socket.IO |
| `frontend/` | Next.js app for missions, challenges and leaderboards |
| `webots/` | world templates and generated courses |

## Run it

You need Webots, Docker for MongoDB, and an OpenRouter key. The launcher looks for Webots in the macOS Applications folder.

```sh
docker compose up -d mongo
pip install -r backend/gateway/requirements.txt
export OPENROUTER_API_KEY=...
PYTHONPATH=backend/gateway uvicorn backend.gateway.main:application --port 8000
```

Create a mission:

```sh
curl -X POST http://localhost:8000/forge \
  -H "Content-Type: application/json" \
  -d '{"thread_text": "Three laps, tight gates, light wind", "environment": "stadium"}'
```

Then open it in Webots with the ID that comes back:

```sh
curl -X POST http://localhost:8000/simulate/<mission_id>
```
