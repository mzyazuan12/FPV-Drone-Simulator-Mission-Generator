"""Measures how well a language model follows race descriptions.

Every brief lists what the spec must contain. A brief also has to become a course that can be flown.
The prompt was improved on briefs.jsonl. held_out.jsonl was written afterwards and is only for measuring.
"""

import json
import os
import sys
import time
from pathlib import Path

from simforge.brief import BriefError, design
from simforge.spec import RaceSpec


def followed(spec: RaceSpec, key: str, want) -> bool:
    moves = {s.move for s in spec.sections}
    if key == "moves":
        return set(want) <= moves
    if key == "never":
        return not set(want) & moves
    got = getattr(spec, key)
    return want[0] <= got <= want[1] if isinstance(want, list) else got == want


def measure(name: str) -> bool:
    cases = [json.loads(line) for line in Path(__file__).with_name(name).open()]
    flyable = first_try = right = asked = 0
    began = time.time()
    for case in cases:
        try:
            spec, _, tries = design(case["brief"])
        except BriefError as error:
            asked += len(case["want"])
            print(f"FAIL  {case['brief']}\n      no course: {error}")
            continue
        flyable += 1
        first_try += tries == 1
        wrong = [k for k, want in case["want"].items() if not followed(spec, k, want)]
        asked += len(case["want"])
        right += len(case["want"]) - len(wrong)
        print(f"{'FAIL' if wrong else 'ok  '}  {case['brief']}")
        for k in wrong:
            got = [s.move for s in spec.sections] if k in ("moves", "never") else getattr(spec, k)
            print(f"      {k}: wanted {case['want'][k]}, got {got}")
    n = len(cases)
    print(f"\n{name}, {os.environ.get('LLM_MODEL', 'ministral-3:3b')}, {(time.time() - began) / n:.1f} s per brief")
    print(f"became a course that can be flown  {flyable}/{n}, {first_try} on the first try")
    print(f"details followed                   {right}/{asked}\n")
    return flyable == n


if __name__ == "__main__":
    sys.exit(not all([measure("briefs.jsonl"), measure("held_out.jsonl")]))
