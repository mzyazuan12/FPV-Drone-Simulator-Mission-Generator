"""The HTTP and Socket.IO gateway."""

import logging
import os
import secrets
from contextlib import asynccontextmanager
from typing import Annotated, Any

import numpy as np
import socketio
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from openai import BadRequestError, OpenAIError
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse

from . import store
from .brief import BriefError, design
from .course import CourseError, build
from .spec import Course, RaceSpec
from .trajectory import PILOTS, fastest_lap

log = logging.getLogger("simforge.api")
ORIGINS = os.environ.get("WEB_ORIGINS", "http://localhost:3000").split(",")
LINE_POINTS = 400

live = socketio.AsyncServer(async_mode="asgi", cors_allowed_origins=ORIGINS)


Picture = Annotated[str, StringConstraints(pattern=r"^data:image/(png|jpeg|webp);base64,", max_length=6_000_000)]


class NewCourse(BaseModel):
    """Either a description for the model, or a spec that is ready to build."""

    model_config = ConfigDict(extra="forbid")

    brief: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=600)] | None = None
    image: Picture | None = None
    spec: RaceSpec | None = None

    @model_validator(mode="after")
    def one_of_them(self):
        if (self.brief is None) == (self.spec is None):
            raise ValueError("send either a brief or a spec")
        return self


class NewRace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    callsign: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16)]
    push: float = Field(ge=1.6, le=7, description="The most thrust the plan may use, in g. The motors can give 5.9")


class Chunk(BaseModel):
    seq: int
    poses: list[list[float]]
    events: list[dict[str, Any]]


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db = await run_in_threadpool(store.connect)
    yield
    app.state.db.client.close()


app = FastAPI(title="SimForge", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["*"], allow_headers=["*"])


def database(request: Request):
    return request.app.state.db


Db = Annotated[Any, Depends(database)]


def worker_only(authorization: Annotated[str, Header()] = "") -> None:
    token = os.environ.get("WORKER_TOKEN", "")
    if not token or not secrets.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
        raise HTTPException(401, "Only the simulator may do this")


@app.exception_handler(PyMongoError)
async def no_database(_: Request, error: PyMongoError):
    log.error("MongoDB: %s", error)
    return JSONResponse({"detail": "The database is not answering. Try again in a moment"}, 503)


@app.exception_handler(RequestValidationError)
async def bad_request(_: Request, error: RequestValidationError):
    problems = [f"{'.'.join(map(str, e['loc'][1:])) or 'request'}: {e['msg']}" for e in error.errors()]
    return JSONResponse({"detail": "; ".join(problems)}, 422)


def shown(document: dict) -> dict:
    return {"id": document["_id"], **{k: v for k, v in document.items() if k not in ("_id", "seen", "tries")}}


def racing_line(course: Course) -> list[list[float]]:
    points = np.array([[g.x, g.y, g.z] for g in course.gates])
    line, gate_at = fastest_lap(points, np.array(course.wind), PILOTS["race"])
    return line(np.linspace(0, gate_at[-1], LINE_POINTS, endpoint=False)).round(3).tolist()


def found(document: dict | None, what: str) -> dict:
    if document is None:
        raise HTTPException(404, f"There is no such {what}")
    return document


@app.get("/api/health")
def health(db: Db):
    db.command("ping")
    return {"ok": True, "waiting": db.races.count_documents({"status": "queued"})}


@app.post("/api/courses", status_code=201)
def create_course(new: NewCourse, db: Db):
    seed = secrets.randbelow(2**31)
    try:
        if new.spec:
            spec, course, tries = new.spec, build(new.spec, seed), 0
        else:
            spec, course, tries = design(new.brief, new.image, seed)
    except (CourseError, BriefError) as error:
        raise HTTPException(422, f"That could not be turned into a track: {error}") from error
    except BadRequestError as error:
        raise HTTPException(422, f"The language model refused this request: {error.message}") from error
    except OpenAIError as error:
        log.error("Language model: %s", error)
        raise HTTPException(
            502, "The language model is not answering. Check LLM_BASE_URL, LLM_MODEL and LLM_API_KEY"
        ) from error
    return shown(store.add_course(
        db, brief=new.brief, spec=spec.model_dump(), course=course.model_dump(), line=racing_line(course), tries=tries,
    ))


@app.get("/api/courses")
def list_courses(db: Db):
    return [shown(c) for c in store.recent_courses(db)]


@app.get("/api/courses/{course_id}")
def get_course(course_id: str, db: Db):
    course = found(db.courses.find_one({"_id": course_id}), "course")
    return {
        **shown(course),
        "leaderboard": [shown(r) for r in store.leaderboard(db, course_id)],
        "races": [shown(r) for r in store.recent_races(db, course_id)],
    }


@app.post("/api/courses/{course_id}/races", status_code=201)
def create_race(course_id: str, new: NewRace, db: Db):
    found(db.courses.find_one({"_id": course_id}, {"_id": 1}), "course")
    return shown(store.add_race(db, course_id, new.callsign, new.push))


@app.get("/api/races/{race_id}")
def get_race(race_id: str, db: Db):
    return shown(found(db.races.find_one({"_id": race_id}), "race"))


@app.get("/api/races/{race_id}/telemetry")
def get_telemetry(race_id: str, db: Db):
    found(db.races.find_one({"_id": race_id}, {"_id": 1}), "race")
    return store.telemetry(db, race_id)


@app.post("/internal/races/{race_id}/telemetry", status_code=204, dependencies=[Depends(worker_only)])
async def relay_telemetry(race_id: str, chunk: Chunk):
    await live.emit("telemetry", chunk.model_dump(), room=race_id)


@app.post("/internal/races/{race_id}/status", status_code=204, dependencies=[Depends(worker_only)])
async def relay_status(race_id: str):
    await live.emit("status", {}, room=race_id)


@live.event
async def watch(sid: str, race_id: str):
    await live.enter_room(sid, race_id)


application = socketio.ASGIApp(live, app)
