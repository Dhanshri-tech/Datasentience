"""RBAC: dashboard/users role gating + unauthenticated access."""


def test_dashboard_forbidden_for_technician(client, technician_h):
    r = client.get("/dashboard", headers=technician_h)
    assert r.status_code == 403, f"expected 403, got {r.status_code}: {r.text[:200]}"


def test_dashboard_allowed_for_operator(client, operator_h):
    r = client.get("/dashboard", headers=operator_h)
    assert r.status_code == 200, f"expected 200, got {r.status_code}: {r.text[:200]}"
    body = r.json()
    assert "facilities" in body


def test_users_forbidden_for_operator(client, operator_h):
    r = client.get("/users", headers=operator_h)
    assert r.status_code == 403, f"expected 403, got {r.status_code}: {r.text[:200]}"


def test_users_allowed_for_admin(client, admin_h):
    r = client.get("/users", headers=admin_h)
    assert r.status_code == 200, f"expected 200, got {r.status_code}: {r.text[:200]}"
    assert "users" in r.json()


def test_no_token_unauthorized(client):
    r = client.get("/dashboard")
    assert r.status_code in (401, 403), f"expected 401/403, got {r.status_code}: {r.text[:200]}"
