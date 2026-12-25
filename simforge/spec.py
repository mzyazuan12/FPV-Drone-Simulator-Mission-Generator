"""What a race is. The language model writes a RaceSpec; everything after it is plain code."""

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Move = Literal[
    "straight", "left", "right", "hairpin_left", "hairpin_right", "slalom", "climb", "dive", "spiral"
]
Compass = Literal["N", "NE", "E", "SE", "S", "SW", "W", "NW"]


class Section(BaseModel):
    model_config = ConfigDict(extra="forbid")

    move: Move = Field(description="What the track does over these gates")
    gates: int = Field(ge=1, le=3, description="How many gates this section has")


class RaceSpec(BaseModel):
    """Every limit is in the schema itself, so a model that follows the schema cannot write an invalid race.

    Four to eight sections of one to three gates always give a race of 4 to 24 gates.
    """

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=40, description="A short name for the race")
    venue: Literal["stadium", "gymnasium"] = Field(
        description="stadium is a large open-air arena, gymnasium is a small indoor hall"
    )
    laps: int = Field(ge=1, le=5)
    sections: list[Section] = Field(
        min_length=4, max_length=8, description="The track in flying order. It is closed into a loop afterwards"
    )
    spacing: Literal["tight", "medium", "open"] = Field(description="Distance between gates")
    gate_size: Literal["small", "standard", "large"]
    wind_kts: int = Field(ge=0, le=25, description="Average wind in knots. None 0, light 5, moderate 10, strong 18")
    wind_from: Compass = Field(description="Where the wind blows from")
    gusts: Literal["steady", "gusty", "violent"] = Field(description="How uneven the wind is")
    pylons: int = Field(ge=0, le=12, description="Solid poles standing close to the racing line")


def wind_vector(knots: float, from_deg: float) -> tuple[float, float, float]:
    """Metres per second, blowing away from a compass direction."""
    speed, away = knots * 0.514444, math.radians(from_deg + 180)
    return speed * math.sin(away), speed * math.cos(away), 0.0


class Gate(BaseModel):
    x: float
    y: float
    z: float
    yaw: float


class Pylon(BaseModel):
    x: float
    y: float
    height: float


class Course(BaseModel):
    """A race laid out in metres. x is east, y is north, z is up, and yaw is the flying direction."""

    name: str
    venue: Literal["stadium", "gymnasium"]
    laps: int
    gate_size: float
    gates: list[Gate]
    run_up: float  # metres of track between the launch spot and gate 1
    pylons: list[Pylon]
    wind_kts: float
    wind_from_deg: float
    gusts: float
    seed: int

    @property
    def wind(self) -> tuple[float, float, float]:
        return wind_vector(self.wind_kts, self.wind_from_deg)
