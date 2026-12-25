<div align="center">

<img src="docs/logo.svg" width="200" alt="The SimForge logo: a glowing line through a gate">

# SimForge

**Describe a drone race in plain English and watch it get flown in a physics simulator.**

SimForge turns your sentence into a course, finds the fastest way round it, and flies it in Webots.<br>
You watch the drone live in the browser and race its best laps.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-ff7a1a?style=flat-square)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/mzyazuan12/FPV-Drone-Simulator-Mission-Generator/ci.yml?branch=main&style=flat-square&label=tests)](https://github.com/mzyazuan12/FPV-Drone-Simulator-Mission-Generator/actions/workflows/ci.yml)
[![Simulator: Webots R2025a](https://img.shields.io/badge/simulator-Webots%20R2025a-444?style=flat-square)](https://cyberbotics.com)

<a href="#get-started"><img src="https://img.shields.io/badge/Get%20started-ff7a1a?style=for-the-badge" height="40" alt="Get started"></a>
<a href="https://simforge-live.vercel.app"><img src="https://img.shields.io/badge/Open%20the%20site-7a3a12?style=for-the-badge" height="40" alt="Open the site"></a>
<a href="#how-it-works"><img src="https://img.shields.io/badge/How%20it%20works-222?style=for-the-badge" height="40" alt="How it works"></a>

<img src="docs/home.jpg" width="1000" alt="The home page: a racing drone passing a glowing gate">

<sub>The home page plays back a race recorded in the simulator.</sub>

</div>

## What it does

- **Write a race.** "Two laps in a stadium, a slalom, then dive, gusty wind from the west." You can add a picture, such as a poster or a sketch.
- **Get a course.** It has gates, poles, wind and a racing line, and you can change any setting by hand.
- **Fly it.** Choose how much thrust the plan may use. More thrust is faster, until the drone cannot hold its line and crashes.
- **Watch it live.** Look at the whole course, chase the drone or ride on it, next to a ghost of the best lap.
- **Let an AI agent race.** The same tools are open over the Model Context Protocol.

<img src="docs/race.jpg" width="1000" alt="The workshop: settings on the left, best laps on the right, and a drone in flight">

## Get started

**[simforge-live.vercel.app](https://simforge-live.vercel.app)** plays races recorded in the simulator. To describe and fly your own, run SimForge on your computer.

You need [Docker](https://docs.docker.com/get-docker/) and [Ollama](https://ollama.com), which runs the language model on your own computer. The model is a 3 GB download, and the Docker images take a few GB more.

```sh
ollama pull ministral-3:3b
git clone https://github.com/mzyazuan12/FPV-Drone-Simulator-Mission-Generator.git simforge
cd simforge && docker compose up --build
```

Then open <http://localhost:3000>. You do not need to install Webots, because it runs without a window inside Docker.

To use another model, copy `.env.example` to `.env` and fill in any OpenAI-compatible API. You can also skip the model and choose "Start from settings".

## How it works

| Step | What happens | Where |
|---|---|---|
| 1. Read | A language model fills in a strict form: moves, laps, wind, gate size. An answer that cannot be flown goes back to it with the reason. | `simforge/brief.py` |
| 2. Lay out | The form becomes a closed track with gates and poles. The same form and seed always give the same track. | `simforge/course.py` |
| 3. Plan | An optimiser finds the fastest smooth (minimum-snap) lap that the allowed thrust can fly in the average wind. | `simforge/trajectory.py` |
| 4. Fly | [Webots](https://cyberbotics.com), an open-source robot simulator, works out thrust, drag and gusts 500 times a second. A C++ controller sets four motor speeds and nothing else. | `webots/controllers/pilot/` |
| 5. Judge | A separate referee checks every gate, times the laps and calls the crashes. | `webots/controllers/referee/` |
| 6. Watch | Races wait in a MongoDB queue that any number of simulators can share. Telemetry goes through FastAPI and Socket.IO to a Next.js and Three.js site. | `simforge/`, `web/` |

## What was measured

| Check | Result |
|---|---|
| Test descriptions that became a course that can be flown | 41 of 41 |
| Details in those descriptions that came out right | 117 of 119 |
| Flights that finished, on 76 random courses in 25 knots of violent wind, at 1.6, 2, 2.5, 3 and 3.4 g | 379 of 380 |

The first two use `ministral-3:3b` on an M1 Pro laptop. I improved the prompt on 31 of the 41 descriptions and held 10 back. Those 10 came out as 10 of 10 and 37 of 38. One fault first showed up on a held-back description, so I moved that one to the other group and wrote a new one.

The flight that crashed clips the same gate every time at 3.4 g and finishes at 3.2 g. In another run, 9 of 400 random courses could not be laid out, and SimForge says so when that happens. Both details the model got wrong were lap counts: "zero laps" became three, and "one long lap" became two.

## Race with an AI agent

Start SimForge, then add this command to your agent as an MCP server, from the project folder:

```sh
docker compose exec -T api python -m simforge.mcp
```

It has three tools: `create_course`, `fly` and `leaderboard`.

## Good to know

- It is a simulation. The controller has never flown a real drone.
- Webots is only built for Intel and AMD processors. On Apple silicon it runs through Rosetta, and that is where I tested it.
- On Linux, Ollama has to accept connections from Docker: start it with `OLLAMA_HOST=0.0.0.0`.
- Courses are cleared for up to 3.4 g of thrust. Above that the line may clip a gate, so it is your gamble.
- Most courses take a few seconds to plan. The slowest of 400 took 46 seconds, and one that could not be laid out took 84 to say so.
- Fly several races at once with `docker compose up --scale worker=3`.

## Privacy

When you run SimForge yourself, everything stays on your computer, and the ports only answer to it. Descriptions and pictures go to the model you choose. With the default, they never leave your machine.

The public site only shows recorded races, so it takes no input. It runs on Vercel, which handles visits under [its own privacy notice](https://vercel.com/legal/privacy-notice).

## Development

```sh
pip install -e '.[dev]' && docker compose up --detach --wait
pytest                      # planner, courses, API and queue
python -m evals.run         # how well the model follows descriptions
cd web && npm ci && npm run check
```

The tests that fly need Webots, so they run in its container:

```sh
docker compose run --rm --volume "$PWD/tests:/app/tests" worker python3 -m pytest tests/test_flight.py
```

The public site is the `web` folder, built without a server address. After a change, run `vercel deploy --prod` there.

I built the first version alone at the AGI House hackathon in June 2025. This is a rewrite.

## Licence

[MIT](LICENSE)
