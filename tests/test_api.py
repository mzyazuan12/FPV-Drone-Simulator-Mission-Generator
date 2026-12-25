"""The API and the simulator worker together, on a real MongoDB. Only Webots and the language model are left out."""

import httpx
import openai
import pytest
from fastapi.testclient import TestClient
from test_course import SPEC

from simforge import api, brief, store, worker
from simforge.sim import SimError

TOKEN = "test-token"


@pytest.fixture
def web(db, monkeypatch):
    monkeypatch.setenv("WORKER_TOKEN", TOKEN)
    with TestClient(api.app) as client:
        yield client


@pytest.fixture
def course(web):
    reply = web.post("/api/courses", json={"spec": SPEC.model_dump()})
    assert reply.status_code == 201, reply.text
    return reply.json()


def flight(outcome="finished", laps=(8.0, 7.0), poses=60):
    """The lines a referee writes, without a simulator."""
    def fly(course, push):
        for i in range(poses):
            yield {"event": "pose", "t": i * 0.02, "p": [i, 0, 1], "v": [1, 0, 0], "w": [0, 0, 0],
                   "r": [1, 0, 0, 0, 1, 0, 0, 0, 1]}
        yield {"event": "result", "t": 9.0, "laps": list(laps), "gates_passed": 17, "outcome": outcome, "reason": "r"}
    return fly


def test_from_spec_to_leaderboard(web, course, db, monkeypatch):
    assert len(course["line"]) == api.LINE_POINTS
    race = web.post(f"/api/courses/{course['id']}/races", json={"callsign": " 🛩️ Zoë ", "push": 2.5}).json()
    assert (race["status"], race["callsign"]) == ("queued", "🛩️ Zoë")
    assert web.get("/api/health").json()["waiting"] == 1

    monkeypatch.setattr(worker, "fly", flight())
    worker.run(db, store.claim(db))

    done = web.get(f"/api/races/{race['id']}").json()
    assert (done["status"], done["outcome"], done["best_lap"]) == ("done", "finished", 7.0)
    chunks = web.get(f"/api/races/{race['id']}/telemetry").json()
    assert [c["seq"] for c in chunks] == [0, 1, 2]
    poses = [p for c in chunks for p in c["poses"]]
    assert len(poses) == 60 and all(len(p) == 14 for p in poses)
    assert poses[-1][1:4] == [59, 0, 1]
    page = web.get(f"/api/courses/{course['id']}").json()
    assert [r["id"] for r in page["leaderboard"]] == [race["id"]]
    assert course["id"] in [c["id"] for c in web.get("/api/courses").json()]


def test_a_crash_is_kept_but_has_no_time(web, course, db, monkeypatch):
    web.post(f"/api/courses/{course['id']}/races", json={"callsign": "a", "push": 6})
    monkeypatch.setattr(worker, "fly", flight("crashed", [5.0]))
    worker.run(db, store.claim(db))
    page = web.get(f"/api/courses/{course['id']}").json()
    assert page["leaderboard"] == []
    assert page["races"][0]["outcome"] == "crashed"


def test_a_broken_simulator_puts_the_race_back(web, course, db, monkeypatch):
    race = web.post(f"/api/courses/{course['id']}/races", json={"callsign": "a", "push": 2}).json()

    def broken(course, push):
        yield from ()
        raise SimError("Webots stopped early")

    monkeypatch.setattr(worker, "fly", broken)
    worker.run(db, store.claim(db))
    assert web.get(f"/api/races/{race['id']}").json()["status"] == "queued"


@pytest.mark.parametrize("body", [
    {}, {"brief": "hi", "spec": SPEC.model_dump()}, {"brief": "  a  "}, {"brief": "x" * 601},
    {"brief": "ok then", "image": "https://example.com/a.png"}, {"spec": {"name": "x"}}, [], "text",
])
def test_a_bad_course_request_is_explained(web, body):
    reply = web.post("/api/courses", json=body)
    assert reply.status_code == 422
    assert isinstance(reply.json()["detail"], str)


@pytest.mark.parametrize("body", [
    {"callsign": "", "push": 2}, {"callsign": "   ", "push": 2}, {"callsign": "x" * 17, "push": 2},
    {"callsign": "a", "push": 1.2}, {"callsign": "a", "push": 7.1}, {"callsign": "a", "push": None}, {"push": 2},
])
def test_a_bad_race_request_is_explained(web, course, body):
    assert web.post(f"/api/courses/{course['id']}/races", json=body).status_code == 422


def test_unknown_things_are_not_found(web):
    assert web.get("/api/courses/nope").status_code == 404
    assert web.get("/api/races/nope").status_code == 404
    assert web.get("/api/races/nope/telemetry").status_code == 404
    assert web.post("/api/courses/nope/races", json={"callsign": "a", "push": 2}).status_code == 404


@pytest.mark.parametrize("header", ["", "Bearer ", "Bearer wrong", TOKEN])
def test_only_the_simulator_can_send_telemetry(web, header):
    chunk = {"seq": 0, "poses": [], "events": []}
    path = "/internal/races/x/telemetry"
    assert web.post(path, json=chunk, headers={"Authorization": header}).status_code == 401
    assert web.post(path, json=chunk, headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 204


def test_nobody_gets_in_when_no_token_is_set(web, monkeypatch):
    monkeypatch.setenv("WORKER_TOKEN", "")
    assert web.post("/internal/races/x/status", headers={"Authorization": "Bearer "}).status_code == 401


def test_a_watcher_hears_that_a_race_was_abandoned(web, course, db, monkeypatch):
    race = web.post(f"/api/courses/{course['id']}/races", json={"callsign": "a", "push": 2}).json()
    silent = {"status": "flying", "tries": store.MAX_TRIES, "seen": store.now() - store.LEASE * 2}
    db.races.update_one({"_id": race["id"]}, {"$set": silent})
    ended = []
    assert store.claim(db, ended=ended.append) is None
    assert [r["_id"] for r in ended] == [race["id"]]
    assert web.get(f"/api/races/{race['id']}").json()["outcome"] == "error"


def test_a_model_that_refuses_a_request_is_quoted(web, monkeypatch):
    def refuse(request):
        return httpx.Response(400, json={"error": {"message": "Failed to load image"}})

    fussy = openai.OpenAI(
        base_url="http://model/v1", api_key="none", http_client=httpx.Client(transport=httpx.MockTransport(refuse)),
    )
    monkeypatch.setattr(brief, "client", lambda: fussy)
    reply = web.post("/api/courses", json={"brief": "two laps"})
    assert reply.status_code == 422
    assert "Failed to load image" in reply.json()["detail"]
    assert "not answering" not in reply.json()["detail"]


def test_a_model_that_is_down_says_so(web, monkeypatch):
    # A port nothing listens on, so this is a real refused connection.
    dead = openai.OpenAI(base_url="http://127.0.0.1:9/v1", api_key="none", max_retries=0)
    monkeypatch.setattr(brief, "client", lambda: dead)
    reply = web.post("/api/courses", json={"brief": "two laps"})
    assert reply.status_code == 502
    assert "language model" in reply.json()["detail"]
