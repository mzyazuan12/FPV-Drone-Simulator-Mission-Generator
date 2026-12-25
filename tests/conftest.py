import secrets

import pytest

from simforge import store


@pytest.fixture
def db(monkeypatch):
    """An empty database of its own on a real MongoDB, thrown away afterwards."""
    monkeypatch.setenv("MONGODB_URI", f"mongodb://localhost:27017/simforge_test_{secrets.token_hex(4)}")
    database = store.connect()
    yield database
    database.client.drop_database(database.name)
    database.client.close()
