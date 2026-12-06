"""Preventive maintenance recurrence + technician scope: a manager-created preventive work order for
the technician test user recurs on completion, and the technician's /work-orders view is scoped to
only their own assignments (not the full facility list an admin/manager sees).
"""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest


@pytest.fixture
def preventive_wo(client, manager_h, auth_tokens):
    equipment = client.get("/equipment", headers=manager_h).json()
    crac = next(e for e in equipment if e["type"] == "crac")
    tech_user_id = auth_tokens["technician"]["user_id"]
    sched = datetime.now(timezone.utc) - timedelta(minutes=1)  # already "due" so Start/Complete makes sense
    body = {"title": f"tscheck-maint-recurrence-{uuid4().hex[:8]}: filter check", "equipment_id": crac["id"], "kind": "preventive",
            "priority": "P3", "assignee_type": "technician", "assignee_id": tech_user_id,
            "scheduled_for": sched.isoformat(), "recurrence_months": 6}
    r = client.post("/work-orders", json=body, headers=manager_h)
    assert r.status_code == 200, f"create preventive WO failed: {r.status_code} {r.text[:300]}"
    return r.json()


def test_technician_sees_only_own_work_orders(client, technician_h, manager_h, preventive_wo):
    tech_list = client.get("/work-orders", headers=technician_h).json()
    assert any(w["id"] == preventive_wo["id"] for w in tech_list), "technician should see their own assigned WO"
    tech_user_id = preventive_wo["assignee_id"]
    assert all(w["assignee_id"] == tech_user_id for w in tech_list), "technician view leaked another assignee's work order"

    manager_list = client.get("/work-orders", headers=manager_h).json()
    assert len(manager_list) >= len(tech_list), "manager (unscoped) view should see at least as many WOs as the technician"


def test_technician_start_complete_creates_recurrence(client, technician_h, preventive_wo):
    wid = preventive_wo["id"]
    start = client.patch(f"/work-orders/{wid}", json={"status": "in_progress"}, headers=technician_h)
    assert start.status_code == 200, start.text[:300]
    assert start.json()["status"] == "in_progress"

    complete = client.patch(f"/work-orders/{wid}", json={"status": "completed", "cost_actual": 120}, headers=technician_h)
    assert complete.status_code == 200, complete.text[:300]
    assert complete.json()["status"] == "completed"

    all_wos = client.get("/work-orders", headers=technician_h).json()
    original = next(w for w in all_wos if w["id"] == wid)
    siblings = [w for w in all_wos if w["title"] == original["title"] and w["id"] != wid]
    next_occurrence = next((w for w in siblings if w["status"] == "scheduled"), None)
    assert next_occurrence is not None, f"expected a next scheduled occurrence; got statuses {[w['status'] for w in siblings]}"
    assert next_occurrence["scheduled_for"] > original["scheduled_for"]
