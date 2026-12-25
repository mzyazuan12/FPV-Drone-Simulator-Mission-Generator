"""What a race is. The language model writes a RaceSpec; everything after it is plain code."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Move = Literal[
    "straight", "left", "right", "hairpin_left", "hairpin_right", "slalom", "climb", "dive", "spiral"
]
MAX_GATES = 24


class Section(BaseModel):
    model_config = ConfigDict(extra="forbid")

    move: Move = Field(description="What the track does over these gates")
    gates: int = Field(ge=1, le=6, description="How many gates this section has")


class RaceSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=40, description="A short name for the race")
    venue: Literal["stadium", "gymnasium"] = Field(
        description="stadium is a large open-air arena, gymnasium is a small indoor hall"
    )
    laps: int = Field(ge=1, le=5)
    sections: list[Section] = Field(
        min_length=2, max_length=12, description="The track in flying order. It is closed into a loop afterwards"
    )
    spacing: Literal["tight", "medium", "open"] = Field(description="Distance between gates")
    gate_size: Literal["small", "standard", "large"]
    wind_kts: float = Field(ge=0, le=25, description="Average wind in knots. Light 5, moderate 10, strong 18")
    wind_from_deg: float = Field(ge=0, le=360, description="Compass direction the wind blows from. North is 0")
    gusts: float = Field(ge=0, le=1, description="How uneven the wind is. 0 is steady, 1 is violent")
    pylons: int = Field(ge=0, le=12, description="Solid poles standing close to the racing line")

    @model_validator(mode="after")
    def enough_gates(self):
        total = sum(s.gates for s in self.sections)
        if not 4 <= total <= MAX_GATES:
            raise ValueError(f"a race needs between 4 and {MAX_GATES} gates, this one has {total}")
        return self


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
    pylons: list[Pylon]
    wind_kts: float
    wind_from_deg: float
    gusts: float
    seed: int
