"""Takes races from the queue, flies them in Webots and sends the telemetry on."""

import logging
import os
import time

import httpx
from scipy.spatial.transform import Rotation

from . import store
from .sim import fly
from .spec import Course

log = logging.getLogger("simforge.worker")
CHUNK = 25  # poses sent at once, half a second of flight


def compact(pose: dict) -> list[float]:
    """[time, position, attitude as a quaternion (x, y, z, w), velocity, wind], 14 numbers in all."""
    r = pose["r"]
    turn = Rotation.from_matrix([r[0:3], r[3:6], r[6:9]]).as_quat()
    return [pose["t"], *pose["p"], *(round(float(x), 4) for x in turn), *pose["v"], *pose["w"]]


class Relay:
    """Stores each chunk, then passes it to the API for anyone watching. The stored copy is the one that matters."""

    def __init__(self, db, race: dict):
        self.db, self.race, self.seq = db, race, 0
        self.poses: list[list[float]] = []
        self.events: list[dict] = []
        self.http = httpx.Client(
            base_url=os.environ.get("API_URL", "http://localhost:8000"), timeout=5,
            headers={"Authorization": f"Bearer {os.environ.get('WORKER_TOKEN', '')}"},
        )

    def add(self, event: dict) -> None:
        if event["event"] == "pose":
            self.poses.append(compact(event))
        else:
            self.events.append(event)
        if len(self.poses) >= CHUNK:
            self.send()

    def send(self) -> None:
        chunk = {"seq": self.seq, "poses": self.poses, "events": self.events}
        self.seq, self.poses, self.events = self.seq + 1, [], []
        store.add_telemetry(self.db, self.race, chunk)
        self.post("telemetry", chunk)

    def post(self, what: str, body: dict) -> None:
        try:
            self.http.post(f"/internal/races/{self.race['_id']}/{what}", json=body).raise_for_status()
        except httpx.HTTPError as error:
            log.warning("Nobody could watch race %s live: %s", self.race["_id"], error)


def run(db, race: dict) -> None:
    course = Course.model_validate(db.courses.find_one({"_id": race["course_id"]})["course"])
    # Every race gets its own gusts, so flying the same course twice is not the same race.
    course.seed = hash_seed(race["_id"])
    relay = Relay(db, race)
    relay.post("status", {})  # it may be a second try, so anyone watching has to start again
    try:
        for event in fly(course, race["push"]):
            relay.add(event)
        relay.send()
        store.finish(db, race, event["outcome"], event["reason"], event["laps"])
        log.info("Race %s %s: %s", race["_id"], event["outcome"], event["reason"])
    except store.Lost:
        log.warning("Race %s was given to another simulator", race["_id"])
        return
    except Exception as error:
        log.exception("Race %s failed in the simulator", race["_id"])
        store.give_up(db, race, f"The simulator failed: {type(error).__name__}")
    relay.post("status", {})


def hash_seed(text: str) -> int:
    return int.from_bytes(text.encode(), "big") % 2**31


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    db = store.connect()
    log.info("Waiting for races")
    while True:
        race = store.claim(db, ended=lambda race: Relay(db, race).post("status", {}))
        if race:
            run(db, race)
        else:
            time.sleep(0.5)


if __name__ == "__main__":
    main()
