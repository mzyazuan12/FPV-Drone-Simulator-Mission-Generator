"""What a racing line may touch: how close it comes to the gates, and where a drone can take off."""

import math

import numpy as np
from scipy.interpolate import BPoly

from .spec import Gate

CLEARANCE = 0.45  # metres kept between the middle of the drone and anything solid
RUN_UPS = (7.0, 6.0, 8.0, 5.0, 9.0, 4.0)  # metres from the launch spot to gate 1, best first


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


def run_up(lap: BPoly, gates: list[Gate], size: float) -> float | None:
    """The best of the RUN_UPS whose launch spot a drone can reach from the ground without touching a gate."""
    spots = lap(-np.array(RUN_UPS) / np.linalg.norm(lap(0, 1)))
    blocked = np.zeros(len(RUN_UPS), bool)
    for g in gates:
        r = spots - [g.x, g.y, g.z]
        along = r[:, 0] * math.cos(g.yaw) + r[:, 1] * math.sin(g.yaw)
        aside = np.abs(r[:, 1] * math.cos(g.yaw) - r[:, 0] * math.sin(g.yaw)) - size / 2
        in_the_way = np.hypot(along, np.maximum(aside, 0)) < 2 * CLEARANCE
        blocked |= in_the_way & (r[:, 2] > -size / 2 - CLEARANCE)
    return next((r for r, no in zip(RUN_UPS, blocked, strict=True) if not no), None)
