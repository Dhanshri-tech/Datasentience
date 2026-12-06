"""Rule-based assistant: answers known intents (PUE, explain incident, suggest maintenance) and
declines unknown questions rather than guessing."""


def test_assistant_pue_question(client, manager_h):
    r = client.post("/assistant", json={"message": "current PUE for DC-A"}, headers=manager_h)
    assert r.status_code == 200, r.text[:300]
    body = r.json()
    assert body["answered"] is True
    assert "PUE" in body["answer"] or "DC-A" in body["answer"]


def test_assistant_explain_incident(client, manager_h):
    r = client.post("/assistant", json={"message": "explain incident #8"}, headers=manager_h)
    assert r.status_code == 200, r.text[:300]
    body = r.json()
    assert body["answered"] is True
    assert "Incident #8" in body["answer"]


def test_assistant_suggest_maintenance(client, manager_h):
    r = client.post("/assistant", json={"message": "suggest maintenance for CRAC-04"}, headers=manager_h)
    assert r.status_code == 200, r.text[:300]
    body = r.json()
    assert body["answered"] is True
    assert "CRAC-04" in body["answer"]


def test_assistant_unknown_question_declines(client, manager_h):
    r = client.post("/assistant", json={"message": "what is the meaning of life"}, headers=manager_h)
    assert r.status_code == 200, r.text[:300]
    body = r.json()
    assert body["answered"] is False
    assert "don't have a reliable answer" in body["answer"].lower() or "can answer" in body["answer"].lower()


def test_assistant_forbidden_for_technician(client, technician_h):
    r = client.post("/assistant", json={"message": "current PUE for DC-A"}, headers=technician_h)
    assert r.status_code == 403, f"expected 403, got {r.status_code}: {r.text[:200]}"
