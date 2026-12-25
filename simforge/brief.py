"""Turns a plain-English description, with an optional picture, into a course that can be flown."""

import os
from functools import cache

from openai import OpenAI
from pydantic import ValidationError

from .course import CourseError, build
from .spec import Course, RaceSpec

ATTEMPTS = 3
RULES = """You design drone race tracks. Turn the description into one RaceSpec.

Follow what the description says exactly: laps, venue, wind, gate size, moves and counts. Where it says nothing, choose
something that makes an exciting race and fits the mood.

- The track is flown in the order of `sections` and is closed into a loop for you, so do not add gates to return home.
- Use the moves the description names. left and right turn a quarter. hairpin_left and hairpin_right turn back the other
  way. slalom weaves from side to side. climb goes up and dive goes down. spiral circles once while it rises.
- A full oval is straight, hairpin_left, straight, hairpin_left.
- A figure eight needs a hairpin_left and a hairpin_right. Climbs need a dive later.
- A track has 4 to 8 sections of 1 to 3 gates. Repeat a move to make it longer. 8 to 14 gates make a good race.
- Spacing is how far apart the gates are: tight is close together, open is far apart with lots of room.
- If something is over a limit, use the limit.
- Indoors means gymnasium. Outdoors, a park, a field or an arena means stadium. A race with wind is outdoors.
- No wind is 0 knots, light is 5, moderate is 10, strong is 18, a storm is 25.
- Obstacles, poles, trees and hazards are pylons.
- If there is a picture, take the shape of the track and the mood from it.
"""


class BriefError(ValueError):
    """The model did not come up with a course that can be flown."""


@cache
def client() -> OpenAI:
    return OpenAI(
        base_url=os.environ.get("LLM_BASE_URL", "http://localhost:11434/v1"),
        api_key=os.environ.get("LLM_API_KEY", "none"),
        timeout=120,
    )


def ask(messages: list[dict]) -> str:
    reply = client().chat.completions.create(
        model=os.environ.get("LLM_MODEL", "ministral-3:3b"),
        messages=messages,
        temperature=0.2,
        max_tokens=1500,
        response_format={
            "type": "json_schema",
            "json_schema": {"name": "RaceSpec", "strict": True, "schema": RaceSpec.model_json_schema()},
        },
    )
    return reply.choices[0].message.content or ""


def explain(error: ValidationError | CourseError) -> str:
    if isinstance(error, CourseError):
        return str(error)
    return "; ".join(f"{'.'.join(map(str, e['loc'])) or 'spec'}: {e['msg']}" for e in error.errors())


def design(text: str, image: str | None = None, seed: int = 0) -> tuple[RaceSpec, Course, int]:
    """Return the spec, the course and how many tries it took. `image` is a data URL."""
    content: list[dict] = [{"type": "text", "text": text}]
    if image:
        content.append({"type": "image_url", "image_url": {"url": image}})
    messages: list[dict] = [{"role": "system", "content": RULES}, {"role": "user", "content": content}]
    for attempt in range(1, ATTEMPTS + 1):
        answer = ask(messages)
        try:
            spec = RaceSpec.model_validate_json(answer)
            return spec, build(spec, seed), attempt
        except (ValidationError, CourseError) as error:
            problem = explain(error)
        messages += [
            {"role": "assistant", "content": answer},
            {"role": "user", "content": f"That cannot be flown: {problem}. Fix it and answer with the whole RaceSpec."},
        ]
    raise BriefError(problem)
