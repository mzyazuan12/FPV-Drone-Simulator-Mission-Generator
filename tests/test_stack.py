"""The whole app as it is shipped, simulator included. Start it with `docker compose up`, then set SIMFORGE_URL."""

import asyncio
import json
import os
import sys

import httpx
import pytest
import socketio
from mcp import Client, StdioServerParameters
from test_course import SPEC

URL = os.environ.get("SIMFORGE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="SIMFORGE_URL is not set")


def test_an_agent_designs_a_track_and_races_on_it():
    async def agent():
        server = StdioServerParameters(command=sys.executable, args=["-m", "simforge.mcp"], env={"API_URL": URL})
        async with Client(server) as mcp:
            async def use(tool, **args):
                reply = await mcp.call_tool(tool, args)
                assert not reply.is_error, reply.content
                return json.loads(reply.content[0].text)

            assert {t.name for t in (await mcp.list_tools()).tools} == {"create_course", "fly", "leaderboard"}
            made = await use("create_course", spec=SPEC.model_dump())
            race = await use("fly", course_id=made["id"], callsign="agent", push=1.6)
            assert race["outcome"] == "finished", race
            board = await mcp.call_tool("leaderboard", {"course_id": made["id"]})
            assert str(race["best_lap"]) in board.content[0].text
            missing = await mcp.call_tool("fly", {"course_id": "nope", "callsign": "agent", "push": 2})
            assert missing.is_error and "no such course" in missing.content[0].text

    asyncio.run(agent())


def test_two_races_at_once_are_each_streamed_to_their_own_viewer():
    async def watch(web: httpx.AsyncClient, course_id: str, callsign: str):
        race = (await web.post(f"/api/courses/{course_id}/races", json={"callsign": callsign, "push": 2})).json()
        seen = []
        async with socketio.AsyncSimpleClient() as live:
            await live.connect(URL)
            await live.emit("watch", race["id"])
            while race["status"] != "done":
                try:
                    what, data = await live.receive(timeout=5)
                    if what == "telemetry":
                        seen.append(data)
                except socketio.exceptions.TimeoutError:
                    pass  # it is waiting for a simulator
                race = (await web.get(f"/api/races/{race['id']}")).json()
        stored = (await web.get(f"/api/races/{race['id']}/telemetry")).json()
        assert race["outcome"] in ("finished", "crashed", "missed"), race
        # Whoever starts watching late catches up from the stored copy, so what came live has to be a part of it.
        assert seen and all(chunk == stored[chunk["seq"]] for chunk in seen)
        assert [c["seq"] for c in stored] == list(range(len(stored)))
        return race

    async def both():
        async with httpx.AsyncClient(base_url=URL, timeout=60) as web:
            course = (await web.post("/api/courses", json={"spec": SPEC.model_dump()})).json()
            async with asyncio.timeout(400):
                first, second = await asyncio.gather(watch(web, course["id"], "one"), watch(web, course["id"], "two"))
            assert first["id"] != second["id"]

    asyncio.run(both())
