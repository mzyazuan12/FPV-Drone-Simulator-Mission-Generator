"""Records the race on the home page: one brief, one course, one flight for each push.

Start everything with `docker compose up`, then: python web/scripts/record.py "Two laps, ..."
"""

import json
import sys
import time
from pathlib import Path

import httpx

OUT = Path(__file__).parents[1] / "public" / "race.json"
PILOTS = {"Careful": 1.6, "Quick": 2.5, "Fast": 3.4, "Reckless": 4.8, "Over the limit": 6.5}


def main(brief: str) -> None:
    with httpx.Client(base_url="http://localhost:8000", timeout=300) as http:
        def call(method: str, path: str, **body):
            reply = http.request(method, path, json=body or None)
            if reply.is_error:
                sys.exit(f"{path}: {reply.text}")
            return reply.json()

        course = call("POST", "/api/courses", brief=brief)
        print(json.dumps(course["spec"]))
        flights = []
        for callsign, push in PILOTS.items():
            race = call("POST", f"/api/courses/{course['id']}/races", callsign=callsign, push=push)
            while race["status"] != "done":
                time.sleep(0.5)
                race = call("GET", f"/api/races/{race['id']}")
            print(push, race["outcome"], race["reason"], race["laps"])
            flights.append({"race": race, "chunks": call("GET", f"/api/races/{race['id']}/telemetry")})
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"course": course, "flights": flights}, separators=(",", ":")))
    print(f"{OUT} {OUT.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main(sys.argv[1])
