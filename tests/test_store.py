"""The race queue, against a real MongoDB."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from simforge import store


def chunk(seq, t=0.0):
    return {"seq": seq, "poses": [[t] * 14], "events": []}


def stall(db, race):
    """Make the race look as if its simulator went silent longer ago than the lease."""
    db.races.update_one({"_id": race["_id"]}, {"$set": {"seen": store.now() - 2 * store.LEASE}})


def test_oldest_race_goes_first_and_only_once(db):
    first, second = store.add_race(db, "c", "a", 2), store.add_race(db, "c", "b", 2)
    assert store.claim(db)["_id"] == first["_id"]
    assert store.claim(db)["_id"] == second["_id"]
    assert store.claim(db) is None


def test_many_simulators_never_get_the_same_race(db):
    races = {store.add_race(db, "c", f"p{i}", 2)["_id"] for i in range(20)}
    with ThreadPoolExecutor(8) as pool:
        claimed = [r["_id"] for r in pool.map(lambda _: store.claim(db), range(30)) if r]
    assert sorted(claimed) == sorted(races)


def test_a_dropped_race_is_flown_again_from_the_start(db):
    store.add_race(db, "c", "a", 2)
    lost = store.claim(db)
    store.add_telemetry(db, lost, chunk(0))
    stall(db, lost)
    again = store.claim(db)
    assert again["_id"] == lost["_id"]
    assert store.telemetry(db, again["_id"]) == []


def test_a_simulator_that_wakes_up_late_cannot_touch_the_new_flight(db):
    store.add_race(db, "c", "a", 2)
    late = store.claim(db)
    stall(db, late)
    current = store.claim(db)
    store.add_telemetry(db, current, chunk(0, t=1.0))

    for write in (
        lambda: store.add_telemetry(db, late, chunk(1, t=9.0)),
        lambda: store.finish(db, late, "finished", "", [1.0]),
        lambda: store.give_up(db, late, "broken"),
    ):
        with pytest.raises(store.Lost):
            write()

    store.add_telemetry(db, current, chunk(1, t=2.0))
    store.finish(db, current, "finished", "Finished", [8.0, 7.5])
    assert [c["poses"][0][0] for c in store.telemetry(db, current["_id"])] == [1.0, 2.0]
    assert db.races.find_one({"_id": current["_id"]})["best_lap"] == 7.5


def test_gives_up_after_three_tries(db):
    store.add_race(db, "c", "a", 2)
    for _ in range(store.MAX_TRIES):
        race = store.claim(db)
        store.give_up(db, race, "The simulator failed")
    assert store.claim(db) is None
    ended = db.races.find_one({"_id": race["_id"]})
    assert (ended["status"], ended["outcome"], ended["best_lap"]) == ("done", "error", None)


def test_a_race_that_kills_every_simulator_is_not_flown_forever(db):
    race = store.add_race(db, "c", "a", 2)
    for _ in range(store.MAX_TRIES):
        stall(db, store.claim(db))
    assert store.claim(db) is None
    assert db.races.find_one({"_id": race["_id"]})["outcome"] == "error"


def test_leaderboard_has_each_pilots_best_finished_race(db):
    def raced(callsign, outcome, laps):
        store.add_race(db, "c", callsign, 2)
        store.finish(db, store.claim(db), outcome, "", laps)

    raced("ann", "finished", [9.0, 8.0])
    raced("ann", "finished", [7.0])
    raced("bob", "finished", [7.5])
    raced("cat", "crashed", [1.0])
    assert [(r["callsign"], r["best_lap"]) for r in store.leaderboard(db, "c")] == [("ann", 7.0), ("bob", 7.5)]
    assert store.leaderboard(db, "another course") == []
