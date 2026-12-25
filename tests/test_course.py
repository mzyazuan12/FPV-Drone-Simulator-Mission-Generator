import math
import random
from itertools import combinations
from typing import get_args

import numpy as np
import pytest
from pydantic import ValidationError

from simforge.course import VENUE, CourseError, build
from simforge.spec import Compass, Move, RaceSpec, wind_vector
from simforge.trajectory import plan

SPEC = RaceSpec(
    name="Test", venue="stadium", laps=2, spacing="medium", gate_size="standard", wind_kts=10, wind_from="W",
    gusts="gusty", pylons=3,
    sections=[{"move": m, "gates": 2} for m in ("straight", "hairpin_left", "slalom", "hairpin_left")],
)


def random_spec(rng: random.Random) -> RaceSpec:
    return RaceSpec(
        name="Random", venue=rng.choice(["stadium", "gymnasium"]), laps=rng.randint(1, 5),
        sections=[
            {"move": rng.choice(get_args(Move)), "gates": rng.randint(1, 3)} for _ in range(rng.randint(4, 8))
        ],
        spacing=rng.choice(["tight", "medium", "open"]), gate_size=rng.choice(["small", "standard", "large"]),
        wind_kts=rng.randint(0, 25), wind_from=rng.choice(get_args(Compass)),
        gusts=rng.choice(["steady", "gusty", "violent"]), pylons=rng.randint(0, 12),
    )


def test_random_specs_become_safe_courses():
    built, refused = [], []
    for seed in range(20):
        spec = random_spec(random.Random(seed))
        try:
            built.append((spec, build(spec, seed)))
        except CourseError as error:
            refused.append(str(error))
    # 391 of 400 could be built when this was measured. A refusal has to say why.
    assert len(refused) <= 2 and all(refused)

    for spec, course in built:
        assert len(course.gates) == sum(s.gates for s in spec.sections)
        wind = {"stadium": spec.wind_kts, "gymnasium": 0}[spec.venue]  # there is no wind indoors
        assert (course.laps, course.wind_kts, len(course.pylons)) == (spec.laps, wind, spec.pylons)
        half_x, half_y, ceiling = VENUE[spec.venue]
        for g in course.gates:
            assert abs(g.x) <= half_x + 0.01 and abs(g.y) <= half_y + 0.01
            assert course.gate_size / 2 < g.z <= ceiling + 0.01
        for a, b in combinations(course.gates, 2):
            assert math.dist((a.x, a.y, a.z), (b.x, b.y, b.z)) > course.gate_size


@pytest.mark.parametrize("seed, push", [(4, 1.8), (47, 3.1), (37, 2.0), (21, 2.2), (48, 2.7)])
def test_any_thrust_up_to_the_limit_keeps_clear_of_the_gates(seed, push):
    # Each of these once took off through a gate or flew into one, because the line depends on the thrust.
    course = build(random_spec(random.Random(seed)), seed)
    flight = plan(course, push)
    half = course.gate_size / 2
    for g in course.gates:
        x, y, z = (flight.pos - [g.x, g.y, g.z]).T
        along, across = x * math.cos(g.yaw) + y * math.sin(g.yaw), y * math.cos(g.yaw) - x * math.sin(g.yaw)
        aside, above = np.abs(across) - half, np.abs(z) - half
        in_plane = np.where(np.maximum(aside, above) < 0, np.maximum(aside, above),
                            np.hypot(np.maximum(aside, 0), np.maximum(above, 0)))
        assert np.hypot(along, in_plane).min() > 0.4


def test_the_same_seed_gives_the_same_course():
    assert build(SPEC, 7) == build(SPEC, 7)
    assert build(SPEC, 7).pylons != build(SPEC, 8).pylons


@pytest.mark.parametrize("change", [
    {"laps": 0}, {"laps": 6}, {"wind_kts": 26}, {"wind_kts": -1}, {"pylons": 13}, {"name": ""}, {"name": "x" * 41},
    {"venue": "moon"}, {"wind_from": "up"}, {"sections": []}, {"sections": [{"move": "loop", "gates": 1}] * 4},
    {"sections": [{"move": "left", "gates": 4}] * 4}, {"extra": 1},
])
def test_a_spec_outside_the_limits_is_refused(change):
    with pytest.raises(ValidationError):
        RaceSpec.model_validate({**SPEC.model_dump(), **change})


def test_wind_from_the_west_blows_east():
    assert np.allclose(wind_vector(10, 270), (5.14444, 0, 0), atol=1e-5)
    assert np.allclose(wind_vector(10, 0), (0, -5.14444, 0), atol=1e-5)
