"""Lays a RaceSpec out on the ground as a closed loop of gates."""

import math
from typing import get_args

import numpy as np

from .spec import Compass, Course, Gate, Pylon, RaceSpec, wind_vector
from .trajectory import PILOTS, fastest_lap

SPACING = {"tight": 7.0, "medium": 10.0, "open": 14.0}
GATE_SIZE = {"small": 1.5, "standard": 2.0, "large": 2.8}
# Half the length, half the width and the ceiling of the space gates may use, in metres.
VENUE = {"stadium": (52.0, 34.0, 16.0), "gymnasium": (28.0, 18.0, 9.0)}
COMPASS = get_args(Compass)
GUSTS = {"steady": 0.0, "gusty": 0.5, "violent": 1.0}
# Heading change and height change over a whole section.
SHAPE = {
    "straight": (0, 0), "left": (90, 0), "right": (-90, 0), "hairpin_left": (180, 0),
    "hairpin_right": (-180, 0), "slalom": (0, 0), "climb": (0, 4.5), "dive": (0, -4.5), "spiral": (360, 5.0),
}
RUN_UPS = (7.0, 6.0, 8.0, 5.0, 9.0, 4.0)  # metres from the launch spot to gate 1, best first
SLALOM_OFFSET = 0.28  # of the spacing, to each side
SQUARE = 0.75  # the least a line may point through a gate, as a cosine
CLEARANCE = 0.45  # metres kept between the middle of the drone and anything solid


class CourseError(ValueError):
    """The spec cannot be laid out as a track that can be flown."""


def walk(spec: RaceSpec) -> np.ndarray:
    """Follow the sections like a turtle, then bend the end back onto the start."""
    step = SPACING[spec.spacing]
    turn, climb, side = [], [], []
    for s in spec.sections:
        heading, height = SHAPE[s.move]
        for i in range(s.gates):
            turn.append(math.radians(heading / s.gates))
            climb.append(height / s.gates)
            side.append((-1) ** i * SLALOM_OFFSET * step if s.move == "slalom" else 0.0)
    n = len(turn)

    # A loop turns through a whole number of circles. Only a track that bends both ways can be a figure eight.
    total = sum(turn)
    both_ways = max(turn) > 0 > min(turn)
    circles = round(total / math.tau) or (0 if both_ways else math.copysign(1, total or 1))
    heading = np.cumsum(np.array(turn) + (circles * math.tau - total) / n)
    legs = step * np.stack([np.cos(heading), np.sin(heading)], axis=1)
    legs -= legs.mean(axis=0)
    height = np.array(climb) - np.mean(climb)

    xy = np.cumsum(legs, axis=0)
    xy += np.array(side)[:, None] * np.stack([-np.sin(heading), np.cos(heading)], axis=1)
    return np.column_stack([xy, np.cumsum(height)])


def spread(points: np.ndarray, spec: RaceSpec) -> np.ndarray:
    """Push gates apart until they are far enough from each other, and keep them inside the venue."""
    half_x, half_y, ceiling = VENUE[spec.venue]
    size, step = GATE_SIZE[spec.gate_size], SPACING[spec.spacing]
    low, high = size / 2 + 0.8, ceiling - size / 2 - 0.6
    p = points.copy()
    n = len(p)
    p[:, 2] += low + 0.6 - p[:, 2].min()
    for _ in range(400):
        p[:, :2] -= (p[:, :2].max(axis=0) + p[:, :2].min(axis=0)) / 2
        d = p[:, None] - p[None]
        dist = np.linalg.norm(d, axis=2) + np.eye(n) * 1e9
        order = np.subtract.outer(np.arange(n), np.arange(n))
        gap = np.abs(order)
        want = np.where(np.minimum(gap, n - gap) == 1, 0.75 * step, size * 1.9)
        push = np.maximum(0, want - dist)
        # Gates right on top of each other have no direction to move apart in, so the later one goes up.
        apart = np.sign(order)[..., None] * [0.0, 0.0, 1.0]
        way = np.where(dist[..., None] > 1e-6, d / np.maximum(dist, 1e-6)[..., None], apart)
        p += 0.25 * (push[..., None] * way).sum(axis=1)
        p = np.clip(p, [-half_x, -half_y, low], [half_x, half_y, high])
        if push.max() < 0.05:
            break
    return p


def gates_on(points: np.ndarray, wind: np.ndarray) -> tuple[list[Gate], np.ndarray, np.ndarray, np.ndarray]:
    """Turn each gate to face the racing lines.

    Also returns every pilot's line joined together, where they would launch for each of the RUN_UPS, and how squarely
    the worst of them meets each gate, from 0 for edge-on to 1 for straight through.
    """
    lines, launches, ways = [], [], []
    for pace in PILOTS.values():
        s, gate_at = fastest_lap(points, wind, pace)
        lines.append(s(np.arange(0, gate_at[-1], 0.01)))
        launches.append(s(-np.array(RUN_UPS) / np.linalg.norm(s(0, 1))))
        v = s(gate_at[:-1], 1)
        ways.append(v / np.linalg.norm(v, axis=1, keepdims=True))
    mean = np.sum(ways, axis=0)
    yaw = np.arctan2(mean[:, 1], mean[:, 0])
    facing = np.stack([np.cos(yaw), np.sin(yaw), np.zeros(len(yaw))], axis=1)
    gates = [Gate(x=p[0], y=p[1], z=p[2], yaw=a) for p, a in zip(points, yaw, strict=True)]
    return gates, np.vstack(lines), np.stack(launches, axis=1), (np.array(ways) * facing).sum(axis=2).min(axis=0)


def open_above(launches: np.ndarray, gates: list[Gate], size: float) -> bool:
    """Whether a drone can rise from the ground to each of these places without touching a gate."""
    for g in gates:
        r = launches - [g.x, g.y, g.z]
        along = r[:, 0] * math.cos(g.yaw) + r[:, 1] * math.sin(g.yaw)
        aside = np.abs(r[:, 1] * math.cos(g.yaw) - r[:, 0] * math.sin(g.yaw)) - size / 2
        in_the_way = np.hypot(along, np.maximum(aside, 0)) < 2 * CLEARANCE
        if (in_the_way & (r[:, 2] > -size / 2 - CLEARANCE)).any():
            return False
    return True


def clashes(line: np.ndarray, gates: list[Gate], size: float) -> dict[int, np.ndarray]:
    """Gates whose frame the line would touch, each with the horizontal or vertical way out."""
    out = {}
    for i, g in enumerate(gates):
        r = line - [g.x, g.y, g.z]
        along = r[:, 0] * math.cos(g.yaw) + r[:, 1] * math.sin(g.yaw)
        aside = np.abs(r[:, 1] * math.cos(g.yaw) - r[:, 0] * math.sin(g.yaw)) - size / 2
        above = np.abs(r[:, 2]) - size / 2
        inside = np.maximum(aside, above)
        to_frame = np.where(inside < 0, inside, np.hypot(np.maximum(aside, 0), np.maximum(above, 0)))
        hit = np.hypot(along, to_frame) < CLEARANCE
        if hit.any():
            out[i] = -r[hit].mean(axis=0)
    return out


def place_pylons(spec: RaceSpec, line: np.ndarray, gates: list[Gate], rng: np.random.Generator) -> list[Pylon]:
    half_x, half_y, ceiling = VENUE[spec.venue]
    posts = np.array([[g.x, g.y] for g in gates])
    pylons: list[Pylon] = []
    for _ in range(400):
        if len(pylons) == spec.pylons:
            break
        at = line[rng.integers(len(line)), :2] + rng.uniform(-3.2, 3.2, 2)
        taken = np.array([[p.x, p.y] for p in pylons]).reshape(-1, 2)
        if (
            np.linalg.norm(line[:, :2] - at, axis=1).min() > 1.7
            and np.linalg.norm(posts - at, axis=1).min() > GATE_SIZE[spec.gate_size]
            and (not len(taken) or np.linalg.norm(taken - at, axis=1).min() > 4)
            and abs(at[0]) < half_x and abs(at[1]) < half_y
        ):
            pylons.append(Pylon(x=at[0], y=at[1], height=min(ceiling, line[:, 2].max() + 2)))
    return pylons


def build(spec: RaceSpec, seed: int = 0) -> Course:
    rng = np.random.default_rng(seed)
    size = GATE_SIZE[spec.gate_size]
    half = np.array(VENUE[spec.venue][:2])
    wind_kts = 0 if spec.venue == "gymnasium" else spec.wind_kts
    wind_from_deg = COMPASS.index(spec.wind_from) * 45
    wind = np.array(wind_vector(wind_kts, wind_from_deg))
    shape = walk(spec)
    shape[:, :2] -= (shape[:, :2].max(axis=0) + shape[:, :2].min(axis=0)) / 2
    shape[:, :2] *= min(1, (half / np.maximum(shape[:, :2].max(axis=0), 1e-6)).min())
    # Nudging gates off the line usually clears a track. When it goes in circles, start again wider.
    for restart in range(5):
        points = shape * (1 + 0.15 * restart) + rng.normal(0, 0.8 * restart, shape.shape)
        for _ in range(12):
            points = spread(points, spec)
            gates, line, launches, square = gates_on(points, wind)
            hit = clashes(line, gates, size)
            skewed = square < SQUARE
            run_up = next((r for r, at in zip(RUN_UPS, launches, strict=True) if open_above(at, gates, size)), None)
            if not hit and not skewed.any() and run_up and line[:, 2].min() > CLEARANCE:
                return Course(
                    name=spec.name, venue=spec.venue, laps=spec.laps, gate_size=size, gates=gates, run_up=run_up,
                    pylons=place_pylons(spec, line, gates, rng),
                    wind_kts=wind_kts, wind_from_deg=wind_from_deg, gusts=GUSTS[spec.gusts], seed=seed,
                )
            for i, away in hit.items():
                points[i] += away / max(np.linalg.norm(away), 1e-6) * 0.9
            # A gate between its neighbours is met more squarely.
            between = (np.roll(points, 1, axis=0) + np.roll(points, -1, axis=0)) / 2
            points[skewed] += 0.4 * (between - points)[skewed]
            if not hit and not skewed.any():
                points += rng.normal(0, 0.5, points.shape) + [0, 0, 0.5]
            points[:, :2] *= 1.02
    raise CourseError("this track crosses itself too tightly to fly. Try wider spacing or fewer gates")
