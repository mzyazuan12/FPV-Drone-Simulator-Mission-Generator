import json
import time
from pathlib import Path

import numpy as np
import pytest

from simforge.spec import Course
from simforge.trajectory import DRAG, MASS, MAX_RATE, MIN_LIFT, PILOTS, RATE, G, plan

# A real course from the model whose race at 5.5 g once kept the planner busy forever.
HARD = Course.model_validate(json.loads(Path(__file__).with_name("hard_course.json").read_text()))


@pytest.mark.parametrize("push", [1.3, *PILOTS.values(), 5.5])
def test_plan_is_a_race_the_drone_can_fly(push):
    began = time.time()
    flight = plan(HARD, push)
    assert time.time() - began < 20

    # The samples belong together: each one follows from the speed before it.
    assert np.allclose(np.diff(flight.pos, axis=0) * RATE, (flight.vel[1:] + flight.vel[:-1]) / 2, atol=0.05)
    assert np.allclose(flight.vel[[0, -1]], 0, atol=0.01)

    air = flight.vel - HARD.wind
    thrust = flight.acc + [0, 0, G] + DRAG / MASS * np.linalg.norm(air, axis=1, keepdims=True) * air
    size = np.linalg.norm(thrust, axis=1)
    assert size.max() / G < push + 0.02
    assert thrust[:, 2].min() / G > MIN_LIFT - 0.02
    up = thrust / size[:, None]
    assert (np.linalg.norm(np.diff(up, axis=0), axis=1) * RATE).max() < MAX_RATE * 1.25

    # It goes through the middle of every gate, every lap, and through gate 1 once more to finish.
    assert len(flight.gate_times) == len(HARD.gates) * HARD.laps + 1
    order = [g for _ in range(HARD.laps) for g in HARD.gates] + HARD.gates[:1]
    at = np.stack([np.interp(flight.gate_times, flight.t, flight.pos[:, k]) for k in range(3)], axis=1)
    assert np.allclose(at, [[g.x, g.y, g.z] for g in order], atol=0.02)


def test_more_push_is_a_faster_lap():
    laps = [plan(HARD, push).lap_time for push in (1.6, 2.5, 3.4, 5.5)]
    assert laps == sorted(laps, reverse=True)
