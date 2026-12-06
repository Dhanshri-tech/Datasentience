"""Pre-scaffolded pytest fixtures for the FastAPI backend.

Tests hit the live uvicorn process managed by supervisor (not an in-process ASGI app), so
the app under test is the same one the frontend and Playwright see. Do NOT re-create this
file — add app-specific fixtures below the marker at the bottom.
"""

import os

import httpx
import pytest
import pytest_asyncio

BACKEND_URL = os.environ.get("BACKEND_URL", "http://localhost:8001")
API_URL = f"{BACKEND_URL}/api"


def api_url(path: str = "") -> str:
    """Absolute URL for an /api route: api_url("/status") -> http://localhost:8001/api/status."""
    return f"{API_URL}{path}"


@pytest.fixture(scope="session")
def backend_url() -> str:
    return BACKEND_URL


@pytest.fixture
def client():
    """Sync httpx client rooted at /api — the default for endpoint tests.

    Example:
        def test_status(client):
            assert client.get("/status").status_code == 200
    """
    with httpx.Client(base_url=API_URL, timeout=30.0) as c:
        yield c


@pytest_asyncio.fixture
async def aclient():
    """Async variant, for tests that also await motor/backend helpers directly."""
    async with httpx.AsyncClient(base_url=API_URL, timeout=30.0) as c:
        yield c


# --- app-specific fixtures below this line ---
import json

AUTH_FILE = "/tmp/ds_auth.json"


@pytest.fixture(scope="session")
def auth_tokens() -> dict:
    with open(AUTH_FILE) as f:
        return json.load(f)


def hdr(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def admin_h(auth_tokens):
    return hdr(auth_tokens["admin"]["token"])


@pytest.fixture
def manager_h(auth_tokens):
    return hdr(auth_tokens["manager"]["token"])


@pytest.fixture
def operator_h(auth_tokens):
    return hdr(auth_tokens["operator"]["token"])


@pytest.fixture
def technician_h(auth_tokens):
    return hdr(auth_tokens["technician"]["token"])
