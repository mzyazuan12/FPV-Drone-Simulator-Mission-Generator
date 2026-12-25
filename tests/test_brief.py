"""What happens around the model. How good the model itself is gets measured in evals/."""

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
    (GOOD.replace('"laps":2', '"laps":99'), "laps"),
])
def test_a_bad_answer_is_sent_back_with_what_is_wrong(model, bad, told):
    asked = model(bad, GOOD)
    spec, _, tries = brief.design("two laps")
    assert (spec, tries) == (SPEC, 2)
    assert asked[1][-2] == {"role": "assistant", "content": bad}
    assert told in asked[1][-1]["content"]


def test_it_stops_asking_after_a_few_tries(model):
    asked = model(*["no"] * brief.ATTEMPTS)
    with pytest.raises(brief.BriefError):
        brief.design("two laps")
    assert len(asked) == brief.ATTEMPTS


def test_a_picture_goes_along_with_the_words(model):
    asked = model(GOOD)
    brief.design("like this", "data:image/png;base64,AAAA")
    assert [part["type"] for part in asked[0][1]["content"]] == ["text", "image_url"]
