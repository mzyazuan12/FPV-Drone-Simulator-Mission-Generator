"""Minimum-snap racing line through a course, as fast as a pilot's thrust limit allows."""

import math
from dataclasses import dataclass
from functools import cache

import numpy as np
from numpy.polynomial import Polynomial
from scipy.interpolate import BPoly
from scipy.optimize import Bounds, minimize

from .clearance import RUN_UPS, clashes, run_up
from .spec import Course

G = 9.81
MASS = 0.62  # kg
DRAG = 0.0085  # N per (m/s)^2
EASE = Polynomial([0, 0, 0, 0, 35, -84, 70, -20])  # 0 to 1 with no jump in speed, acceleration or jerk
MIN_LIFT = 0.35  # g of upward thrust. With less than this a gust can tip the drone over
MAX_RATE = 9.0  # rad/s
PILOTS = {"steady": 1.6, "race": 2.5, "limit": 3.4}  # the most thrust each one uses, in g
RATE = 200  # samples per second handed to the pilot
REST_HEIGHT = 0.02  # metres from the ground to the middle of a drone that stands on it
CLIMB_ACCEL = 5.0  # m/s^2 at takeoff. Gravity has to be able to stop the climb again
SETTLE = 0.7  # seconds of hovering before the start


@dataclass
class Trajectory:
    t: np.ndarray
    pos: np.ndarray
    vel: np.ndarray
    acc: np.ndarray
    jerk: np.ndarray
    gate_times: np.ndarray
    lap_time: float


def _hermite() -> np.ndarray:
    """Coefficients of the degree-7 polynomial on [0, 1] with a given value and first three derivatives at each end."""
    ends = np.zeros((8, 8))
    for k in range(4):
        ends[k, k] = math.factorial(k)
        ends[4 + k] = [math.perm(j, k) if j >= k else 0 for j in range(8)]
    return np.linalg.inv(ends)


HERMITE = _hermite()


def basis(x: np.ndarray, k: int) -> np.ndarray:
    """The k-th derivative at `x` of that polynomial, for each of its eight end conditions."""
    powers = [math.perm(j, k) * x ** (j - k) if j >= k else np.zeros_like(x) for j in range(8)]
    return np.stack(powers, axis=-1) @ HERMITE


def smooth_lap(points: np.ndarray, d: np.ndarray) -> np.ndarray:
    """Position, velocity, acceleration and jerk at each gate for the closed path with the least snap.

    `d` holds one row of leg durations per path, so many timings are solved together. The least-snap path is the
    one whose next three derivatives are also continuous at every gate, which is a linear system.
    """
    m, n = d.shape
    start, end = (np.array([basis(np.array(x), k) for k in (4, 5, 6)]) for x in (0.0, 1.0))
    # Row k of a leg divides by its duration to the power k, and derivative j of an end is worth duration to the j.
    scale = d[..., None, None] ** (np.arange(4) - np.array([[4], [5], [6]]))
    into, out = np.roll(scale, 1, axis=1), scale
    blocks = np.zeros((m, n, 3, n, 4))
    i = np.arange(n)
    blocks[:, i, :, (i - 1) % n] += np.moveaxis(end[:, :4] * into, 1, 0)
    blocks[:, i, :, i] += np.moveaxis(end[:, 4:] * into - start[:, :4] * out, 1, 0)
    blocks[:, i, :, (i + 1) % n] -= np.moveaxis(start[:, 4:] * out, 1, 0)
    known = blocks[..., 0].reshape(m, 3 * n, n) @ points
    found = np.linalg.solve(blocks[..., 1:].reshape(m, 3 * n, 3 * n), -known).reshape(m, n, 3, 3)
    return np.concatenate([np.broadcast_to(points[:, None], (m, n, 1, 3)), found], axis=2)


@cache
def leg_basis(per_leg: int) -> list[np.ndarray]:
    return [basis(np.arange(per_leg) / per_leg, k) for k in (1, 2, 3)]


def sample(knots: np.ndarray, d: np.ndarray, per_leg: int) -> list[np.ndarray]:
    """Velocity, acceleration and jerk at evenly spaced moments of every leg."""
    scaled = [k * d[..., None, None] ** np.arange(4)[:, None] for k in (knots, np.roll(knots, -1, axis=1))]
    ends = np.concatenate(scaled, axis=2)
    return [b @ ends / d[..., None, None] ** k for k, b in enumerate(leg_basis(per_leg), 1)]


def effort(vel: np.ndarray, acc: np.ndarray, jerk: np.ndarray, wind: np.ndarray) -> tuple[np.ndarray, ...]:
    """Thrust and upward thrust in g, and how fast the drone has to rotate in rad/s, to follow this motion."""
    air = vel - wind
    need = acc + [0, 0, G] + DRAG / MASS * np.linalg.norm(air, axis=-1, keepdims=True) * air
    thrust = np.linalg.norm(need, axis=-1)
    up = need / np.maximum(thrust, 1e-6)[..., None]
    sideways = jerk - (jerk * up).sum(axis=-1, keepdims=True) * up
    return thrust / G, need[..., 2] / G, np.linalg.norm(sideways, axis=-1) / np.maximum(thrust, 1e-6)


def excess(vel: np.ndarray, acc: np.ndarray, jerk: np.ndarray, wind: np.ndarray, pace: float) -> np.ndarray:
    """How far each moment goes past what the drone can do. Zero or less means it can be flown."""
    thrust, lift, rate = effort(vel, acc, jerk, wind)
    return np.max([thrust - pace, MIN_LIFT - lift, (rate - MAX_RATE) / MAX_RATE], axis=0)


def fastest_lap(points: np.ndarray, wind: np.ndarray, pace: float) -> tuple[BPoly, np.ndarray]:
    """The quickest lap `pace` g allows in this average wind, and the moment it passes each gate."""
    n = len(points)
    legs = np.linalg.norm(np.roll(points, -1, axis=0) - points, axis=1)
    nudge = 1e-6 * np.vstack([np.zeros(n), np.eye(n)])

    def over(d, per_leg):
        return np.maximum(0, excess(*sample(smooth_lap(points, d), d, per_leg), wind, pace))

    def cost(log_d, weight, per_leg):
        d = np.exp(log_d + nudge)
        c = d.sum(axis=1) + weight * (over(d, per_leg) ** 2).sum(axis=(1, 2)) / n
        return c[0], (c[1:] - c[0]) / 1e-6

    # No leg is ever flown outside 1.5 to 40 m/s.
    limits = Bounds(np.log(legs / 40.0), np.log(legs / 1.5))
    best = np.log(legs / 6.0)
    # A rough look finds the way. The close one catches short, violent rotations that fall between the rough samples.
    for weight_and_samples in ((40, 12), (1000, 40)):
        best = minimize(
            cost, best, weight_and_samples, jac=True, method="L-BFGS-B", bounds=limits, options={"maxiter": 60},
        ).x
    d = np.exp(best)
    # The optimiser may go slightly past the limit, so slow the lap down until it holds everywhere.
    while over(d[None], 60).any():
        d *= 1.01
    knots = smooth_lap(points, d[None])[0]
    gate_at = np.concatenate([[0], np.cumsum(d)])
    return BPoly.from_derivatives(gate_at, np.vstack([knots, knots[:1]]), extrapolate="periodic"), gate_at


def clear_lap(course: Course, pace: float) -> tuple[BPoly, np.ndarray, float]:
    """The fastest lap, with its gate times and its run-up. Up to the limit pilot's thrust it touches no gate.

    Every thrust has its own line, and build() only made room for the PILOTS. A line that touches a gate is planned
    again with less thrust, at worst with that of the next PILOT down. Asking for more than the limit is a gamble.
    """
    points = np.array([[g.x, g.y, g.z] for g in course.gates])
    known = max(p for p in PILOTS.values() if p <= pace)
    while True:
        s, gate_at = fastest_lap(points, np.array(course.wind), pace)
        start = run_up(s, course.gates, course.gate_size)
        line = s(np.arange(0, gate_at[-1], 0.01))
        clear = start and not clashes(line, course.gates, course.gate_size)
        if clear or pace == known or pace > PILOTS["limit"]:
            return s, gate_at, start or RUN_UPS[0]
        pace = max(known, 0.95 * pace)


def plan(course: Course, pace: float) -> Trajectory:
    wind = np.array(course.wind)
    s, gate_at, start = clear_lap(course, pace)
    lap = gate_at[-1]
    lead = start / np.linalg.norm(s(0, 1))

    # Launch and braking follow the same path as a lap, only slower, so a clear lap means a clear race.
    # `u` is the place on the lap. It eases from standing still to full speed over `ramp` seconds and back.
    ramp = 1.0
    while True:
        cruise = lead + lap * course.laps - ramp / 2
        if cruise <= 0:
            raise ValueError("this race is too short to get up to speed")
        t = np.arange(0, cruise + 2 * ramp, 1 / RATE)
        up, down = np.clip(t / ramp, 0, 1), np.clip((t - ramp - cruise) / ramp, 0, 1)

        def ease(k, x):
            return (EASE.integ() if k == 0 else EASE.deriv(k - 1) if k > 1 else EASE)(x)

        u = -lead + ramp * ease(0, up) + np.clip(t - ramp, 0, cruise) + ramp * (down - ease(0, down))
        u1 = ease(1, up) - ease(1, down)
        u2, u3 = (np.where(up < 1, ease(k, up), -ease(k, down)) / ramp ** (k - 1) for k in (2, 3))
        d1, d2, d3 = (s(u, k) for k in (1, 2, 3))
        u1, u2, u3 = u1[:, None], u2[:, None], u3[:, None]
        vel, acc = d1 * u1, d2 * u1**2 + d1 * u2
        jerk = d3 * u1**3 + 3 * d2 * u1 * u2 + d1 * u3
        # The lap already keeps to the limits, so only getting up to speed and stopping can go past them.
        moving = (up < 1) | (down > 0)
        if not (excess(vel, acc, jerk, wind, pace)[moving] > 0.01).any():
            break
        ramp *= 1.05
    passes = np.concatenate([gate_at[:-1] + lap * i for i in range(course.laps)] + [[lap * course.laps]])
    motion = [s(u), vel, acc, jerk]
    up, *climb = take_off(motion[0][0], pace)
    pos, vel, acc, jerk = (np.vstack([a, b]) for a, b in zip([up, *climb], motion, strict=True))
    return Trajectory(
        t=np.arange(len(pos)) / RATE, pos=pos, vel=vel, acc=acc, jerk=jerk,
        gate_times=np.interp(passes, u, t) + len(up) / RATE, lap_time=lap,
    )


def take_off(top: np.ndarray, pace: float) -> tuple[np.ndarray, ...]:
    """Straight up from the ground to `top` with no jump in speed, then a moment to settle."""
    height = top[2] - REST_HEIGHT
    # A fifth of the spare thrust is kept for the drag of the climb and for leaning into the wind.
    accel = min(CLIMB_ACCEL, 0.8 * (pace - 1) * G)
    rise = math.sqrt(5.7735 * height / accel)  # the ease below peaks at 5.7735 height / rise^2
    x = np.minimum(np.arange(0, rise + SETTLE, 1 / RATE) / rise, 1)
    ease = Polynomial([0, 0, 0, 10, -15, 6])
    out = [np.outer(np.where(x < 1, ease.deriv(k)(x), 0) / rise**k, [0, 0, height]) for k in (1, 2, 3)]
    return top - np.outer(1 - ease(x), [0, 0, height]), *out
