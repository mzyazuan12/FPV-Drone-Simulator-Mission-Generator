"""Lets an AI agent design tracks and race on them, over the Model Context Protocol."""

import asyncio
import os

import httpx
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from .spec import RaceSpec

API = os.environ.get("API_URL", "http://localhost:8000")
WAIT = 180  # seconds
mcp = MCPServer("simforge")


async def call(method: str, path: str, **body) -> dict:
    async with httpx.AsyncClient(base_url=API, timeout=WAIT) as http:
        try:
            reply = await http.request(method, path, json=body or None)
        except httpx.ConnectError:
            raise ToolError(f"SimForge is not running at {API}. Start it with: docker compose up") from None
    if reply.is_error:
        raise ToolError(f"{reply.status_code}: {reply.json().get('detail')}")
    return reply.json()


@mcp.tool()
async def create_course(spec: RaceSpec) -> dict:
    """Build a drone race track. Returns its id and where every gate ended up, in metres."""
    made = await call("POST", "/api/courses", spec=spec.model_dump())
    return {"id": made["id"], "course": made["course"]}


@mcp.tool()
async def fly(course_id: str, callsign: str, push: float) -> dict:
    """Fly a whole race in the Webots physics simulator and return the result.

    `push` is the most thrust the plan may use, from 1.6 to 7 g. More is faster. Courses are cleared up to 3.4 g.
    Above that the line may clip a gate, and the motors can only give 5.9.
    """
    race = await call("POST", f"/api/courses/{course_id}/races", callsign=callsign, push=push)
    for _ in range(WAIT):
        if race["status"] == "done":
            return {k: race[k] for k in ("id", "outcome", "reason", "laps", "best_lap")}
        await asyncio.sleep(1)
        race = await call("GET", f"/api/races/{race['id']}")
    raise ToolError(f"Race {race['id']} is still {race['status']} after {WAIT} s. Is a simulator running?")


@mcp.tool()
async def leaderboard(course_id: str) -> list[dict]:
    """Each callsign's fastest finished lap on a course, best first."""
    course = await call("GET", f"/api/courses/{course_id}")
    return [{k: r[k] for k in ("callsign", "push", "best_lap")} for r in course["leaderboard"]]


if __name__ == "__main__":
    mcp.run()
