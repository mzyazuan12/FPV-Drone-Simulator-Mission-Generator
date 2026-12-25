"""What happens around Webots, with a stand-in for the simulator itself."""

import os
import sys
import time
import types
from pathlib import Path

import pytest

from simforge import sim


def test_a_simulator_that_hangs_is_stopped(tmp_path, monkeypatch):
    # It says one thing, then hangs and does not even listen when it is asked to stop.
    stuck = tmp_path / "xvfb-run"
    stuck.write_text(f"#!/bin/sh\ntrap '' TERM\necho '{{\"event\": \"start\"}}' >> {tmp_path}/telemetry.ndjson\n"
                     f"echo $$ > {tmp_path}/pid\nwhile true; do sleep 1; done\n")
    stuck.chmod(0o755)
    monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)
    monkeypatch.setattr(sim, "SILENCE", 1.0)
    telemetry = tmp_path / "telemetry.ndjson"
    telemetry.touch()

    began, heard = time.monotonic(), []
    with pytest.raises(sim.SimError, match="said nothing"):
        for event in sim.watch(tmp_path / "race.wbt", telemetry):
            heard.append(event)
    assert heard == [{"event": "start"}]
    assert time.monotonic() - began < 15
    with pytest.raises(ProcessLookupError):
        os.kill(int((tmp_path / "pid").read_text()), 0)


def test_a_crash_names_what_was_hit(monkeypatch):
    # The referee runs inside Webots, whose Python module only exists there.
    monkeypatch.setitem(sys.modules, "controller", types.SimpleNamespace(Supervisor=object))
    monkeypatch.syspath_prepend(str(Path(sim.WEBOTS) / "controllers" / "referee"))
    import referee

    rules = {"gate_size": 2.8, "gates": [{"x": 0, "y": 0, "z": 3, "yaw": 0}], "pylons": [{"x": 0, "y": 2.85}]}
    assert referee.nearest(rules, [0, 1.46, 3]) == "gate 1"  # its side, the one next to the pole
    assert referee.nearest(rules, [0, 1.46, 4.4]) == "gate 1"  # a corner
    assert referee.nearest(rules, [0, 2.7, 3]) == "pylon 1"
    assert referee.nearest(rules, [0, 2.7, 0.02]) == "the ground"
