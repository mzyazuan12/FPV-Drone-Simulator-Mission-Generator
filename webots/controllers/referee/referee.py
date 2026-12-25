"""Blows the wind, times the gates and calls crashes. The pilot never hears from it.

Writes one JSON line per event to the telemetry file. The last line is always the result.
"""

import json
import math
import random
import sys

from controller import Supervisor

TELEMETRY_EVERY = 0.02  # seconds
AIRBORNE = 0.4  # metres above the ground. Touching anything after this is a crash
GUST_MEMORY = 1.2  # seconds a gust takes to fade


class Wind:
    """A steady wind with gusts that rise and fade (an Ornstein-Uhlenbeck process)."""

    def __init__(self, mean: list[float], gusts: float, seed: int):
        self.mean, self.random = mean, random.Random(seed)
        self.spread = 0.35 * gusts * math.hypot(*mean)
        self.gust = [0.0, 0.0, 0.0]

    def step(self, dt: float) -> list[float]:
        keep = math.exp(-dt / GUST_MEMORY)
        kick = self.spread * math.sqrt(1 - keep * keep)
        self.gust = [g * keep + kick * self.random.gauss(0, 1) for g in self.gust]
        # Air moves less up and down than sideways.
        return [self.mean[0] + self.gust[0], self.mean[1] + self.gust[1], 0.4 * self.gust[2]]


def in_gate(gate: dict, p: list[float]) -> tuple[float, float]:
    """Distance past the gate, and distance from its middle toward the frame."""
    x, y, z = (p[i] - gate["xyz"[i]] for i in range(3))
    c, s = math.cos(gate["yaw"]), math.sin(gate["yaw"])
    return c * x + s * y, max(abs(c * y - s * x), abs(z))


def nearest(rules: dict, p: list[float]) -> str:
    if p[2] < 0.1:
        return "the ground"
    solids = []
    for i, gate in enumerate(rules["gates"], 1):
        along, aside = in_gate(gate, p)
        solids.append((math.hypot(along, aside - rules["gate_size"] / 2), f"gate {i}"))
    solids += [(math.dist(p[:2], [o["x"], o["y"]]), f"pylon {i}") for i, o in enumerate(rules["pylons"], 1)]
    return min(solids)[1]


def referee(robot: Supervisor, rules: dict, say) -> None:
    dt = robot.getBasicTimeStep() / 1000
    drone = robot.getFromDef("DRONE")
    wind = Wind(rules["wind"], rules["gusts"], rules["seed"])
    gates, order = rules["gates"], list(range(len(rules["gates"]))) * rules["laps"] + [0]
    passed, laps, lap_began = 0, [], 0.0
    airborne, next_line, last = False, 0.0, drone.getPosition()
    say(event="start", gates=len(gates), laps=rules["laps"])

    while robot.step(int(robot.getBasicTimeStep())) != -1:
        t, p, v = robot.getTime(), drone.getPosition(), drone.getVelocity()[:3]
        air = wind.step(dt)
        flow = [a - b for a, b in zip(air, v, strict=True)]
        push = rules["drag"] * math.hypot(*flow)
        drone.addForce([push * f for f in flow], False)

        gate = order[passed]
        (before, _), (after, aside) = in_gate(gates[gate], last), in_gate(gates[gate], p)
        if before < 0 <= after and aside < rules["gate_size"] / 2:
            at = t - dt * after / (after - before)
            say(event="gate", t=round(at, 4), gate=gate + 1, lap=passed // len(gates) + 1, off=round(aside, 3))
            if gate == 0:
                if passed:
                    laps.append(round(at - lap_began, 4))
                    say(event="lap", t=round(at, 4), lap=len(laps), time=laps[-1])
                lap_began = at
            passed += 1

        if t >= next_line:
            next_line += TELEMETRY_EVERY
            q = drone.getOrientation()
            say(event="pose", t=round(t, 3), p=[round(x, 3) for x in p], v=[round(x, 2) for x in v],
                r=[round(x, 4) for x in q], w=[round(x, 1) for x in air])

        airborne = airborne or p[2] > AIRBORNE
        touched = drone.getContactPoints(True) if airborne else []
        outcome = None
        if passed == len(order):
            outcome, reason = "finished", f"Flew all {rules['laps']} laps"
        elif touched:
            outcome, reason = "crashed", f"Hit {nearest(rules, list(touched[0].point))}"
        elif t > rules["time_limit"]:
            outcome, reason = "missed", f"Never flew through gate {gate + 1} on lap {passed // len(gates) + 1}"
        if outcome:
            say(event="result", t=round(t, 3), laps=laps, gates_passed=passed, outcome=outcome, reason=reason)
            return
        last = p


if __name__ == "__main__":
    robot = Supervisor()
    with open(sys.argv[1]) as f:
        rules = json.load(f)
    with open(rules["telemetry"], "w", buffering=1) as out:
        referee(robot, rules, lambda **line: out.write(json.dumps(line, separators=(",", ":")) + "\n"))
    robot.simulationQuit(0)
