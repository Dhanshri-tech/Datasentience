"""Approval rules on recommendations: operator cannot approve P1 (critical) but can approve P2/P3;
rejecting without a reason is rejected with 400. Uses the live scenario incident #8 (SRV-06 thermal
fault) that the briefing sets up specifically for this flow.
"""
import pytest


def _incident_8(client, h):
    incs = client.get("/incidents", headers=h).json()
    inc8 = next(i for i in incs if i["number"] == 8)
    detail = client.get(f"/incidents/{inc8['id']}", headers=h).json()
    recs = detail["recommendations"]
    p1 = next((r for r in recs if r["priority"] == "P1" and r["critical"]), None)
    p2 = next((r for r in recs if not r["critical"]), None)
    return inc8, p1, p2


def test_operator_cannot_approve_p1(client, manager_h, operator_h):
    _inc, p1, _p2 = _incident_8(client, manager_h)
    assert p1 is not None, "expected a P1 critical recommendation on incident #8"
    if p1["status"] != "pending":
        pytest.skip(f"P1 rec {p1['id']} already decided ({p1['status']}) by a prior run")
    r = client.post(f"/recommendations/{p1['id']}/decide", json={"decision": "approve"}, headers=operator_h)
    assert r.status_code == 403, f"operator approving P1 should be 403, got {r.status_code}: {r.text[:200]}"


def test_operator_reject_requires_reason_then_approves_p2(client, manager_h, operator_h):
    _inc, _p1, p2 = _incident_8(client, manager_h)
    assert p2 is not None, "expected a non-critical recommendation on incident #8"
    if p2["status"] != "pending":
        pytest.skip(f"P2 rec {p2['id']} already decided ({p2['status']}) by a prior run")
    bad = client.post(f"/recommendations/{p2['id']}/decide", json={"decision": "reject"}, headers=operator_h)
    assert bad.status_code == 400, f"reject without reason should be 400, got {bad.status_code}: {bad.text[:200]}"

    ok = client.post(f"/recommendations/{p2['id']}/decide", json={"decision": "approve"}, headers=operator_h)
    assert ok.status_code == 200, f"operator approving non-critical rec should be 200, got {ok.status_code}: {ok.text[:200]}"
    assert ok.json()["status"] == "approved"


def test_manager_approves_p1(client, manager_h):
    """Manager (APPROVERS) can approve the P1 recommendation that operator was blocked from."""
    _inc, p1, _p2 = _incident_8(client, manager_h)
    if p1["status"] != "pending":
        pytest.skip(f"P1 rec {p1['id']} already decided ({p1['status']}) by a prior run")
    r = client.post(f"/recommendations/{p1['id']}/decide", json={"decision": "approve"}, headers=manager_h)
    assert r.status_code == 200, f"manager approving P1 should be 200, got {r.status_code}: {r.text[:200]}"
    assert r.json()["status"] == "approved"
