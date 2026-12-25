"""Real races in Webots. They only run where Webots is installed, which is the simulator's Docker image."""

import json
import shutil
from pathlib import Path

import pytest
from test_course import SPEC

from simforge.course import build
from simforge.sim import WEBOTS, fly
from simforge.spec import Course

FLIP = Course.model_validate(json.loads(Path(__file__).with_name("flip_course.json").read_text()))

pytestmark = pytest.mark.skipif(not shutil.which("webots"), reason="Webots is not installed")


def race(push, **changes):
    events = list(fly(build(SPEC.model_copy(update=changes), 1), push))
    assert not list((WEBOTS / "worlds").glob("race-*.wbt"))
    return events


def test_a_careful_pilot_finishes_in_gusty_wind():
    events = race(1.6)
    result = events[-1]
    assert result["outcome"] == "finished", result["reason"]
    assert len(result["laps"]) == SPEC.laps

    gates = [e for e in events if e["event"] == "gate"]
    assert [g["gate"] for g in gates] == [*range(1, 9)] * SPEC.laps + [1]
    assert max(g["off"] for g in gates) < 0.6
    poses = [e for e in events if e["event"] == "pose"]
    assert all(b["t"] - a["t"] == pytest.approx(0.02, abs=0.003) for a, b in zip(poses, poses[1:], strict=False))


def test_more_push_is_really_faster():
    calm = {"wind_kts": 0, "gusts": "steady"}
    slow, fast = race(1.6, **calm)[-1], race(3.4, **calm)[-1]
    assert slow["outcome"] == fast["outcome"] == "finished"
    assert min(fast["laps"]) < min(slow["laps"])


def test_turning_over_with_little_thrust_in_violent_wind():
    # Between gates 1 and 2 the drone has to swing from one side to the other while the plan needs almost no thrust.
    # The motors once answered with seven times that thrust, which threw it off the line. These gusts showed it.
    for seed in (3, 6):
        result = list(fly(FLIP.model_copy(update={"seed": seed}), 2.5))[-1]
        assert result["outcome"] == "finished", result["reason"]


def test_a_drone_that_hits_something_is_out():
    course = build(SPEC, 1)
    # Put a pole in the middle of gate 3, where the plan does not know about it.
    course.pylons.append(type(course.pylons[0])(x=course.gates[2].x, y=course.gates[2].y, height=12))
    result = list(fly(course, 2.5))[-1]
    assert result["outcome"] == "crashed"
    assert result["reason"].startswith("Hit")
