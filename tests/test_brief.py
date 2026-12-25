"""What happens around the model. How good the model itself is gets measured in evals/."""

import json

import pytest
from test_course import SPEC

from simforge import brief

GOOD = SPEC.model_dump_json()


@pytest.fixture
def model(monkeypatch):
    """Stands in for the language model: gives these answers in turn and keeps what it was asked."""
    asked = []

    def answers(*texts):
        left = iter(texts)

        def ask(messages):
            asked.append([dict(m) for m in messages])
            return next(left)

        monkeypatch.setattr(brief, "ask", ask)
        return asked

    return answers


def test_a_good_answer_is_used_as_it_is(model):
    model(GOOD)
    spec, course, tries = brief.design("two laps")
    assert (spec, tries) == (SPEC, 1)
    assert len(course.gates) == 8


@pytest.mark.parametrize("bad, told", [
    ("", "spec"),
    ("Here is your race!", "spec"),
    (GOOD[:-40], "spec"),
    (GOOD.replace('"gates":2', '"gates":9'), "gates"),
    (GOOD.replace('"laps":2', '"laps":"many"'), "laps"),
])
def test_a_bad_answer_is_sent_back_with_what_is_wrong(model, bad, told):
    asked = model(bad, GOOD)
    spec, _, tries = brief.design("two laps")
    assert (spec, tries) == (SPEC, 2)
    assert asked[1][-2] == {"role": "assistant", "content": bad}
    assert told in asked[1][-1]["content"]


@pytest.mark.parametrize("said, flown", [(99, (5, 25, 12)), (0, (1, 0, 0)), (-3, (1, 0, 0))])
def test_a_number_outside_the_limits_becomes_the_nearest_one(model, said, flown):
    answer = SPEC.model_dump() | {"laps": said, "wind_kts": said, "pylons": said}
    model(json.dumps(answer))
    spec, _, tries = brief.design("too much")
    assert (spec.laps, spec.wind_kts, spec.pylons) == flown
    assert tries == 1


def test_only_the_numbers_people_say_may_go_over_a_limit():
    # With a maximum in its schema, a model that means 25 is cut off after the 2.
    schema = brief.Answer.model_json_schema()
    assert all("maximum" not in schema["properties"][k] for k in ("laps", "wind_kts", "pylons"))
    assert schema["$defs"]["Section"]["properties"]["gates"]["maximum"] == 3


def test_it_stops_asking_after_a_few_tries(model):
    asked = model(*["no"] * brief.ATTEMPTS)
    with pytest.raises(brief.BriefError):
        brief.design("two laps")
    assert len(asked) == brief.ATTEMPTS


def test_a_picture_goes_along_with_the_words(model):
    asked = model(GOOD)
    brief.design("like this", "data:image/png;base64,AAAA")
    assert [part["type"] for part in asked[0][1]["content"]] == ["text", "image_url"]
