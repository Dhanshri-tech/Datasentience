from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException

from lib.auth import (APPROVERS, IN_ENV, RANK, ROLE_LABELS, ROLES, STAFF, current_member, effective_role,
                      require_role)
from lib.catalog import FAULT_KINDS, METRICS, PROFILES, TYPE_LABELS
from lib.db import db
from lib.engine import facility_scores, forecast, load_thresholds
from lib.util import audit, iso, new_id, now, parse
from models.schemas import EquipmentIn, FacilityIn, FaultIn, RoleIn, ThresholdIn

router = APIRouter()
P = {"_id": 0}


@router.get("/me")
async def me(member: dict = Depends(current_member)):
    return {"user_id": member["user_id"], "email": member.get("email", ""), "name": member.get("name", ""),
            "role": member["role"], "role_label": ROLE_LABELS[member["role"]]}


@router.get("/meta")
async def meta(_: dict = Depends(current_member)):
    return {"metrics": METRICS, "types": TYPE_LABELS, "fault_kinds": {k: v["label"] for k, v in FAULT_KINDS.items()},
            "roles": [{"value": r, "label": ROLE_LABELS[r]} for r in ROLES]}


# ---------- users ----------
@router.get("/users")
async def list_users(admin: dict = Depends(require_role("admin"))):
    people = await db.users.find(IN_ENV, P).sort("created_at", 1).to_list(1000)
    return {"roles": [{"value": r, "label": ROLE_LABELS[r]} for r in ROLES if RANK[r] <= RANK[admin["role"]]],
            "users": [{"user_id": p["user_id"], "email": p.get("email", ""), "name": p.get("name", ""),
                       "role": effective_role(p.get("role")), "created_at": p.get("created_at")} for p in people]}


@router.patch("/users/{user_id}/role")
async def set_role(user_id: str, body: RoleIn, admin: dict = Depends(require_role("admin"))):
    if body.role not in ROLES or RANK[body.role] > RANK[admin["role"]]:
        raise HTTPException(status_code=403, detail="Not allowed")
    target = await db.users.find_one({"user_id": user_id, **IN_ENV}, P)
    if target is None:
        raise HTTPException(status_code=404, detail="Not found")
    if (effective_role(target.get("role")) == "admin" and body.role != "admin"
            and await db.users.count_documents({"role": "admin", **IN_ENV}) <= 1):
        raise HTTPException(status_code=409, detail="Keep at least one admin")
    await db.users.update_one({"user_id": user_id}, {"$set": {"role": body.role}})
    await audit(admin, "role_changed", target.get("email", user_id), f"{target.get('role')} -> {body.role}")
    return {"user_id": user_id, "role": body.role}


@router.get("/technicians")
async def technicians(_: dict = Depends(require_role(*STAFF))):
    people = await db.users.find({"role": "technician", **IN_ENV}, P).to_list(1000)
    return [{"user_id": p["user_id"], "name": p.get("name") or p.get("email", ""), "email": p.get("email", "")} for p in people]


# ---------- facilities & dashboard ----------
@router.get("/facilities")
async def list_facilities(_: dict = Depends(current_member)):
    return await db.facilities.find({}, P).sort("code", 1).to_list(100)


@router.post("/facilities")
async def create_facility(body: FacilityIn, admin: dict = Depends(require_role("admin"))):
    doc = {"id": new_id(), **body.model_dump(), "it_base_kw": 200, "created_at": iso()}
    await db.facilities.insert_one(dict(doc))
    await audit(admin, "facility_created", body.code)
    return doc


@router.put("/facilities/{fid}")
async def update_facility(fid: str, body: FacilityIn, admin: dict = Depends(require_role("admin"))):
    r = await db.facilities.update_one({"id": fid}, {"$set": body.model_dump()})
    if not r.matched_count:
        raise HTTPException(404, "Not found")
    await audit(admin, "facility_updated", body.code)
    return await db.facilities.find_one({"id": fid}, P)


async def _latest_power(fid: str) -> dict:
    return await db.facility_readings.find_one({"facility_id": fid}, P, sort=[("ts", -1)]) or {"pue": 0, "it_kw": 0, "total_kw": 0}


async def _uptime(fid: str) -> float:
    since = now() - timedelta(days=30)
    incs = await db.incidents.find({"facility_id": fid, "severity": "critical", "$or": [
        {"status": {"$ne": "resolved"}}, {"resolved_at": {"$gte": iso(since)}}]}, P).to_list(1000)
    mins = 0.0
    for i in incs:
        start = max(parse(i["created_at"]), since)
        end = parse(i["resolved_at"]) if i.get("resolved_at") else now()
        mins += max(0, (end - start).total_seconds() / 60) * 0.05  # partial degradation, not full outage
    return round(100 - mins / (30 * 1440) * 100, 3)


async def facility_summary(f: dict, ths: dict) -> dict:
    alerts = await db.alerts.find({"facility_id": f["id"], "status": {"$ne": "cleared"}}, {"severity": 1}).to_list(1000)
    power = await _latest_power(f["id"])
    return {"facility": f, "scores": await facility_scores(f["id"], ths), "pue": power["pue"], "it_kw": power["it_kw"],
            "total_kw": power["total_kw"], "uptime": await _uptime(f["id"]),
            "alerts": {"critical": sum(a["severity"] == "critical" for a in alerts), "warning": sum(a["severity"] == "warning" for a in alerts)},
            "open_incidents": await db.incidents.count_documents({"facility_id": f["id"], "status": {"$ne": "resolved"}}),
            "equipment": {s: await db.equipment.count_documents({"facility_id": f["id"], "status": s}) for s in ("ok", "warning", "critical")}}


@router.get("/dashboard")
async def dashboard(_: dict = Depends(require_role(*STAFF))):
    ths = await load_thresholds()
    facs = await db.facilities.find({}, P).sort("code", 1).to_list(100)
    codes = {f["id"]: f["code"] for f in facs}
    at_risk = await db.equipment.find({}, {**P, "baseline": 0}).sort("health", 1).limit(6).to_list(6)
    recent = await db.alerts.find({"status": {"$ne": "cleared"}}, P).sort("updated_at", -1).limit(8).to_list(8)
    return {"facilities": [await facility_summary(f, ths) for f in facs],
            "at_risk": [{**e, "facility_code": codes.get(e["facility_id"], "")} for e in at_risk],
            "recent_alerts": [{**a, "facility_code": codes.get(a["facility_id"], "")} for a in recent],
            "synthetic": True, "generated_at": iso()}


def _bucket(rows: list[dict], key, max_points: int = 120) -> list[dict]:
    step = max(1, len(rows) // max_points)
    return [key(r) for r in rows[::step]]


@router.get("/facilities/{fid}/overview")
async def facility_overview(fid: str, _: dict = Depends(require_role(*STAFF))):
    f = await db.facilities.find_one({"id": fid}, P)
    if not f:
        raise HTTPException(404, "Not found")
    ths = await load_thresholds()
    eqs = await db.equipment.find({"facility_id": fid}, {**P, "baseline": 0}).sort("tag", 1).to_list(1000)
    alerts = await db.alerts.find({"facility_id": fid, "status": {"$ne": "cleared"}}, P).sort("updated_at", -1).to_list(200)
    maint = await db.work_orders.find({"facility_id": fid, "status": {"$in": ["scheduled", "in_progress", "pending_approval"]}},
                                      P).sort("scheduled_for", 1).limit(10).to_list(10)
    rows = await db.facility_readings.find({"facility_id": fid, "ts": {"$gte": iso(now() - timedelta(hours=1))}},
                                           {**P, "tsd": 0}).sort("ts", 1).to_list(2000)
    return {**(await facility_summary(f, ths)), "equipment_list": eqs, "alert_list": alerts, "maintenance": maint,
            "power_series": _bucket(rows, lambda r: {"ts": r["ts"], "pue": r["pue"], "it_kw": r["it_kw"], "total_kw": r["total_kw"]})}


@router.get("/facilities/{fid}/environment")
async def facility_environment(fid: str, _: dict = Depends(require_role(*STAFF))):
    """Average rack inlet temperature and humidity over the last hour (live chart)."""
    racks = [e["id"] async for e in db.equipment.find({"facility_id": fid, "type": "rack"}, {"id": 1})]
    rows = await db.readings.find({"equipment_id": {"$in": racks}, "ts": {"$gte": iso(now() - timedelta(hours=1))}},
                                  {"_id": 0, "ts": 1, "values": 1}).sort("ts", 1).to_list(20000)
    by_ts: dict[str, list] = {}
    for r in rows:
        by_ts.setdefault(r["ts"][:16], []).append(r["values"])
    out = [{"ts": k + ":00+00:00", "inlet_temp": round(sum(v["inlet_temp"] for v in vs) / len(vs), 2),
            "max_inlet_temp": round(max(v["inlet_temp"] for v in vs), 2),
            "humidity": round(sum(v["humidity"] for v in vs) / len(vs), 2)} for k, vs in sorted(by_ts.items())]
    return out


# ---------- equipment ----------
@router.get("/equipment")
async def list_equipment(facility_id: str | None = None, _: dict = Depends(current_member)):
    q = {"facility_id": facility_id} if facility_id else {}
    return await db.equipment.find(q, {**P, "baseline": 0}).sort("tag", 1).to_list(1000)


@router.get("/equipment/{eid}")
async def get_equipment(eid: str, _: dict = Depends(current_member)):
    e = await db.equipment.find_one({"id": eid}, P)
    if not e:
        raise HTTPException(404, "Not found")
    ths = await load_thresholds()
    proj = {"_id": 0, "id": 1, "tag": 1, "type": 1, "name": 1, "status": 1, "health": 1}
    upstream = await db.equipment.find({"id": {"$in": e.get("depends_on", [])}}, proj).to_list(100)
    downstream = await db.equipment.find({"depends_on": eid}, proj).to_list(100)
    history = await db.work_orders.find({"equipment_id": eid}, P).sort("scheduled_for", -1).limit(20).to_list(20)
    alerts = await db.alerts.find({"equipment_id": eid}, P).sort("created_at", -1).limit(15).to_list(15)
    fac = await db.facilities.find_one({"id": e["facility_id"]}, P)
    vendor = await db.vendors.find_one({"id": e.get("vendor_id")}, P) if e.get("vendor_id") else None
    fcs = [await forecast(e, m, ths) for m in PROFILES[e["type"]] if ths.get((e["type"], m))]
    thr = {m: {"warning": ths[(e["type"], m)]["warning"], "critical": ths[(e["type"], m)]["critical"],
               "direction": ths[(e["type"], m)]["direction"]} for m in PROFILES[e["type"]] if ths.get((e["type"], m))}
    return {"equipment": e, "facility": fac, "vendor": vendor, "upstream": upstream, "downstream": downstream,
            "maintenance": history, "alerts": alerts, "forecasts": fcs, "thresholds": thr,
            "normal": {m: v[0] for m, v in (e.get("baseline") or {}).items()}}


@router.get("/equipment/{eid}/readings")
async def readings(eid: str, minutes: int = 60, _: dict = Depends(current_member)):
    minutes = max(5, min(minutes, 24 * 60))
    rows = await db.readings.find({"equipment_id": eid, "ts": {"$gte": iso(now() - timedelta(minutes=minutes))}},
                                  {"_id": 0, "ts": 1, "values": 1}).sort("ts", 1).to_list(10000)
    return _bucket(rows, lambda r: {"ts": r["ts"], **r["values"]})


@router.post("/equipment")
async def create_equipment(body: EquipmentIn, admin: dict = Depends(require_role("admin"))):
    if await db.equipment.find_one({"tag": body.tag}):
        raise HTTPException(409, "Tag already exists")
    if not await db.facilities.find_one({"id": body.facility_id}):
        raise HTTPException(404, "Facility not found")
    doc = {"id": new_id(), **body.model_dump(), "installed": iso()[:10],
           "baseline": {m: [mu, sd] for m, (mu, sd) in PROFILES[body.type].items()}, "last": {}, "health": 100,
           "status": "ok", "risk": 0, "risk_level": "low", "created_at": iso()}
    await db.equipment.insert_one(dict(doc))
    await audit(admin, "equipment_created", body.tag)
    doc.pop("baseline")
    return doc


@router.put("/equipment/{eid}")
async def update_equipment(eid: str, body: EquipmentIn, admin: dict = Depends(require_role("admin"))):
    data = body.model_dump()
    data["depends_on"] = [d for d in data["depends_on"] if d != eid]
    r = await db.equipment.update_one({"id": eid}, {"$set": data})
    if not r.matched_count:
        raise HTTPException(404, "Not found")
    await audit(admin, "equipment_updated", body.tag, f"depends on {len(data['depends_on'])} item(s)")
    return await db.equipment.find_one({"id": eid}, {**P, "baseline": 0})


# ---------- thresholds, demo faults, audit ----------
@router.get("/thresholds")
async def list_thresholds(_: dict = Depends(require_role(*STAFF))):
    return await db.thresholds.find({}, P).sort([("equipment_type", 1), ("metric", 1)]).to_list(200)


@router.put("/thresholds/{tid}")
async def update_threshold(tid: str, body: ThresholdIn, admin: dict = Depends(require_role("admin"))):
    t = await db.thresholds.find_one({"id": tid}, P)
    if not t:
        raise HTTPException(404, "Not found")
    ok = body.critical > body.warning if t["direction"] == "high" else body.critical < body.warning
    if not ok:
        raise HTTPException(400, "Critical limit must be beyond the warning limit")
    await db.thresholds.update_one({"id": tid}, {"$set": body.model_dump()})
    await audit(admin, "threshold_changed", f"{t['equipment_type']}.{t['metric']}",
                f"warning {t['warning']}->{body.warning}, critical {t['critical']}->{body.critical}")
    return {**t, **body.model_dump()}


@router.get("/demo/faults")
async def list_faults(_: dict = Depends(require_role("admin"))):
    faults = await db.faults.find({"active": True}, P).to_list(100)
    tags = {e["id"]: e["tag"] async for e in db.equipment.find({}, {"id": 1, "tag": 1})}
    return [{**f, "equipment_tag": tags.get(f["equipment_id"], "?"), "label": FAULT_KINDS[f["kind"]]["label"]} for f in faults]


@router.post("/demo/faults")
async def inject_fault(body: FaultIn, admin: dict = Depends(require_role("admin"))):
    e = await db.equipment.find_one({"id": body.equipment_id}, P)
    if not e:
        raise HTTPException(404, "Not found")
    if FAULT_KINDS[body.kind]["type"] != e["type"]:
        raise HTTPException(400, f"{FAULT_KINDS[body.kind]['label']} applies to {FAULT_KINDS[body.kind]['type'].upper()} equipment")
    if await db.faults.find_one({"equipment_id": e["id"], "kind": body.kind, "active": True}):
        raise HTTPException(409, f"{FAULT_KINDS[body.kind]['label']} is already active on {e['tag']}")
    doc = {"id": new_id(), "equipment_id": e["id"], "kind": body.kind, "start": iso(), "active": True}
    await db.faults.insert_one(dict(doc))
    await audit(admin, "demo_fault_injected", e["tag"], FAULT_KINDS[body.kind]["label"])
    return doc


@router.get("/audit")
async def audit_log(limit: int = 200, _: dict = Depends(require_role("admin"))):
    return await db.audit_log.find({}, P).sort("ts", -1).limit(min(limit, 1000)).to_list(1000)


_ = APPROVERS  # re-exported for routers that import from here
