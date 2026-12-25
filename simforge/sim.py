"""Flies one race in Webots and streams what happens."""

import json
import math
import os
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Iterator
from pathlib import Path

import jinja2
import numpy as np

from .spec import Course
from .trajectory import DRAG, MASS, RATE, G, plan

WEBOTS = Path(__file__).resolve().parent.parent / "webots"
BAR = 0.12  # thickness of a gate's frame, in metres
ARM = 0.09  # metres from the middle of the drone to a motor, along x and along y
# x, y and which way the motor's drag turns the drone.
MOTORS = [(ARM, -ARM, 1), (ARM, ARM, -1), (-ARM, ARM, 1), (-ARM, -ARM, -1)]
INERTIA = (0.0030, 0.0030, 0.0050)
MAX_SPEED = 2500.0  # rad/s
MAX_THRUST = 9.0  # N per motor
THRUST_PER_SPEED2 = MAX_THRUST / MAX_SPEED**2
TORQUE_PER_THRUST = 0.012  # metres
SILENCE = 40.0  # real seconds without news before Webots counts as stuck. Shorter than a worker's lease on a race
MOTOR_ACCEL = 60000.0  # rad/s^2. Webots spins a propeller up as if it had an inertia of 1, so this is its torque

templates = jinja2.Environment(
    loader=jinja2.FileSystemLoader(Path(__file__).parent), trim_blocks=True, lstrip_blocks=True,
    undefined=jinja2.StrictUndefined,
)


class SimError(RuntimeError):
    """Webots stopped before the referee gave a result."""


def world(course: Course, start: tuple[float, float, float], flight_file: Path, rules_file: Path) -> str:
    size = course.gate_size
    middle, outer = (size + BAR) / 2, size + 2 * BAR
    return templates.get_template("race.wbt.j2").render(
        course=course, start=start, flight_file=str(flight_file), rules_file=str(rules_file), gravity=G, mass=MASS,
        frame=[(0, middle, outer, BAR), (0, -middle, outer, BAR), (middle, 0, BAR, size), (-middle, 0, BAR, size)],
        bar=BAR, motors=MOTORS, inertia=INERTIA, max_speed=MAX_SPEED, motor_accel=MOTOR_ACCEL,
        thrust_per_speed2=THRUST_PER_SPEED2, torque_per_thrust=TORQUE_PER_THRUST,
        reach=max(max(abs(g.x), abs(g.y)) for g in course.gates),
    )


def fly(course: Course, pace: float) -> Iterator[dict]:
    """Yield the referee's lines while Webots runs. The last one is the result."""
    flight = plan(course, pace)
    run = Path(tempfile.mkdtemp(prefix="race-"))
    world_file = WEBOTS / "worlds" / f"{run.name}.wbt"
    flight_file, rules_file, telemetry = run / "flight.txt", run / "rules.json", run / "telemetry.ndjson"
    world_file.parent.mkdir(exist_ok=True)
    try:
        drone = [MASS, G, DRAG, THRUST_PER_SPEED2, TORQUE_PER_THRUST, MAX_THRUST, *INERTIA, *course.wind,
                 *np.ravel(MOTORS), RATE]
        with flight_file.open("w") as f:
            f.write(" ".join(map(repr, map(float, drone))) + "\n")
            np.savetxt(f, np.hstack([flight.pos, flight.vel, flight.acc, flight.jerk]), fmt="%.5f")
        rules_file.write_text(json.dumps({
            **course.model_dump(include={"gates", "pylons", "laps", "gate_size", "gusts", "seed"}),
            "wind": course.wind, "drag": DRAG, "telemetry": str(telemetry),
            "time_limit": float(flight.t[-1]) + 5,
        }))
        ahead = flight.pos[np.argmax(np.linalg.norm(flight.pos - flight.pos[0], axis=1) > 0.5)] - flight.pos[0]
        start = (flight.pos[0, 0], flight.pos[0, 1], math.atan2(ahead[1], ahead[0]))
        world_file.write_text(world(course, start, flight_file, rules_file))
        telemetry.touch()
        yield from watch(world_file, telemetry)
    finally:
        world_file.unlink(missing_ok=True)
        (world_file.parent / f".{run.name}.wbproj").unlink(missing_ok=True)
        shutil.rmtree(run)


def watch(world_file: Path, telemetry: Path) -> Iterator[dict]:
    log = telemetry.with_name("webots.log")
    command = ["xvfb-run", "-a", "webots", "--batch", "--mode=fast", "--no-rendering", "--minimize", "--stdout",
               "--stderr", str(world_file)]
    with log.open("w") as out, telemetry.open() as lines:
        webots = subprocess.Popen(command, stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            part, heard = "", time.monotonic()
            while True:
                stopped = webots.poll() is not None
                part += lines.readline()
                if part.endswith("\n"):
                    event = json.loads(part)
                    part, heard = "", time.monotonic()
                    yield event
                    if event["event"] == "result":
                        return
                elif stopped:
                    raise SimError(f"Webots stopped early:\n{log.read_text()[-2000:]}")
                elif time.monotonic() - heard > SILENCE:
                    raise SimError(f"Webots said nothing for {SILENCE:.0f} s:\n{log.read_text()[-2000:]}")
                else:
                    time.sleep(0.02)
        finally:
            if webots.poll() is None:
                os.killpg(webots.pid, signal.SIGTERM)
            try:
                webots.wait(5)
            except subprocess.TimeoutExpired:
                os.killpg(webots.pid, signal.SIGKILL)
                webots.wait()
