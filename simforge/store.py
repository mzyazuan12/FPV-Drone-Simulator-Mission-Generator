"""What is kept in MongoDB, and the queue the simulators take races from."""

import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from pymongo import ASCENDING, DESCENDING, MongoClient, ReturnDocument
from pymongo.database import Database

LEASE = timedelta(seconds=60)  # a race whose simulator has been silent this long goes back in the queue
MAX_TRIES = 3


def connect() -> Database:
    uri = os.environ.get("MONGODB_URI", "mongodb://localhost:27017/simforge")
    db = MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=5000).get_default_database("simforge")
    db.races.create_index([("status", ASCENDING), ("created", ASCENDING)])
    db.races.create_index([("course_id", ASCENDING), ("best_lap", ASCENDING)])
    db.telemetry.create_index([("race_id", ASCENDING), ("seq", ASCENDING)], unique=True)
    return db


def now() -> datetime:
    return datetime.now(timezone.utc)


def add_course(db: Database, **fields: Any) -> dict:
    course = {"_id": secrets.token_urlsafe(6), "created": now(), **fields}
    db.courses.insert_one(course)
    return course


def add_race(db: Database, course_id: str, callsign: str, push: float) -> dict:
    race = {
        "_id": secrets.token_urlsafe(6), "course_id": course_id, "callsign": callsign, "push": push,
        "status": "queued", "tries": 0, "created": now(), "seen": None,
        "outcome": None, "reason": None, "laps": [], "best_lap": None,
    }
    db.races.insert_one(race)
    return race


def claim(db: Database) -> dict | None:
    """Take the oldest race that is waiting, or that a simulator dropped. Two simulators never get the same one."""
    waiting = {"$or": [{"status": "queued"}, {"status": "flying", "seen": {"$lt": now() - LEASE}}]}
    race = db.races.find_one_and_update(
        waiting, {"$set": {"status": "flying", "seen": now()}, "$inc": {"tries": 1}},
        sort=[("created", ASCENDING)], return_document=ReturnDocument.AFTER,
    )
    if race:
        db.telemetry.delete_many({"race_id": race["_id"]})
    return race


def add_telemetry(db: Database, race_id: str, chunk: dict) -> None:
    db.telemetry.insert_one({"race_id": race_id, **chunk})
    db.races.update_one({"_id": race_id}, {"$set": {"seen": now()}})


def finish(db: Database, race_id: str, outcome: str, reason: str, laps: list[float]) -> None:
    # Only a finished race has a time that counts.
    best = min(laps) if outcome == "finished" else None
    db.races.update_one(
        {"_id": race_id},
        {"$set": {"status": "done", "outcome": outcome, "reason": reason, "laps": laps, "best_lap": best}},
    )


def give_up(db: Database, race: dict, reason: str) -> None:
    """The simulator itself failed. Try again a few times before saying so."""
    if race["tries"] < MAX_TRIES:
        db.races.update_one({"_id": race["_id"]}, {"$set": {"status": "queued"}})
    else:
        finish(db, race["_id"], "error", reason, [])


def telemetry(db: Database, race_id: str) -> list[dict]:
    return list(db.telemetry.find({"race_id": race_id}, {"_id": 0, "race_id": 0}).sort("seq", ASCENDING))


def leaderboard(db: Database, course_id: str, size: int = 20) -> list[dict]:
    """Each callsign's best finished race on this course, fastest first."""
    return list(db.races.aggregate([
        {"$match": {"course_id": course_id, "best_lap": {"$ne": None}}},
        {"$sort": {"best_lap": 1, "created": 1}},
        {"$group": {"_id": "$callsign", "race": {"$first": "$$ROOT"}}},
        {"$replaceRoot": {"newRoot": "$race"}},
        {"$sort": {"best_lap": 1, "created": 1}},
        {"$limit": size},
    ]))


def recent_courses(db: Database, size: int = 12) -> list[dict]:
    return list(db.courses.find().sort("created", DESCENDING).limit(size))


def recent_races(db: Database, course_id: str, size: int = 10) -> list[dict]:
    return list(db.races.find({"course_id": course_id}).sort("created", DESCENDING).limit(size))
