"""Demo seed: one organisation, DC-A and DC-B, equipment, vendors, thresholds, planned faults, history."""

import random
from datetime import timedelta

from lib.catalog import DEFAULT_THRESHOLDS, PROFILES
from lib.db import db
from lib.engine import CAUSE_LABELS, backfill
from lib.util import iso, new_id, next_seq, now

FACILITIES = [
    {"code": "DC-A", "name": "DC-A · North Campus", "location": "Building 1, North Campus", "lighting_kw": 12, "it_base_kw": 345,
     "cracs": 3, "ups": 2, "pdus": 4, "racks": 6, "servers": 4},
    {"code": "DC-B", "name": "DC-B · East Campus", "location": "Building 4, East Campus", "lighting_kw": 9, "it_base_kw": 230,
     "cracs": 2, "ups": 2, "pdus": 3, "racks": 4, "servers": 3},
]
VENDORS = [
    {"name": "CoolTech HVAC Services", "contact_name": "Maria Lopez", "email": "delivered@resend.dev",
     "phone": "+1 555 0110", "services": ["crac"], "sla_hours": 4},
    {"name": "VoltGuard Power Systems", "contact_name": "Daniel Kim", "email": "delivered@resend.dev",
     "phone": "+1 555 0140", "services": ["ups", "pdu"], "sla_hours": 8},
    {"name": "ServerCare Hardware", "contact_name": "Priya Shah", "email": "delivered@resend.dev",
     "phone": "+1 555 0175", "services": ["server", "rack"], "sla_hours": 24},
]


def _eq(fac_id, tag, typ, name, deps, vendor_id, rng):
    base = {m: [round(mu * (1 + rng.uniform(-0.03, 0.03)), 2), sd] for m, (mu, sd) in PROFILES[typ].items()}
    return {"id": new_id(), "facility_id": fac_id, "tag": tag, "type": typ, "name": name, "depends_on": deps,
            "vendor_id": vendor_id, "model": {"crac": "Liebert DS-70", "ups": "Galaxy VX 500kVA", "pdu": "APC 9000",
                                              "rack": "42U Enclosure", "server": "PowerEdge R760"}[typ],
            "installed": "2021-03-15", "baseline": base, "last": {}, "health": 100, "status": "ok", "risk": 0,
            "risk_level": "low", "created_at": iso()}


async def seed(force: bool = False) -> bool:
    if not force and await db.facilities.count_documents({}) > 0:
        return False
    rng = random.Random(42)
    vendors = []
    for v in VENDORS:
        doc = {"id": new_id(), **v, "created_at": iso()}
        vendors.append(doc)
    await db.vendors.insert_many([dict(v) for v in vendors])
    vend = {s: v["id"] for v in vendors for s in v["services"]}

    await db.thresholds.insert_many([{"id": new_id(), "equipment_type": t, "metric": m, "warning": w, "critical": c,
                                      "direction": d} for t, m, w, c, d in DEFAULT_THRESHOLDS])
    n = {"crac": 0, "ups": 0, "pdu": 0, "server": 0}
    all_eq = []
    for f in FACILITIES:
        fac = {"id": new_id(), "code": f["code"], "name": f["name"], "location": f["location"],
               "lighting_kw": f["lighting_kw"], "it_base_kw": f["it_base_kw"], "created_at": iso()}
        await db.facilities.insert_one(dict(fac))
        letter = f["code"][-1]
        cracs, upss, pdus, racks = [], [], [], []
        for _ in range(f["cracs"]):
            n["crac"] += 1
            cracs.append(_eq(fac["id"], f"CRAC-{n['crac']:02d}", "crac", f"Computer room air conditioner {n['crac']}", [], vend["crac"], rng))
        for _ in range(f["ups"]):
            n["ups"] += 1
            upss.append(_eq(fac["id"], f"UPS-{n['ups']:02d}", "ups", f"Uninterruptible power supply {n['ups']}", [], vend["ups"], rng))
        for i in range(f["pdus"]):
            n["pdu"] += 1
            pdus.append(_eq(fac["id"], f"PDU-{n['pdu']:02d}", "pdu", f"Power distribution unit {n['pdu']}",
                            [upss[min(i // 2, len(upss) - 1)]["id"]], vend["pdu"], rng))
        for i in range(f["racks"]):
            racks.append(_eq(fac["id"], f"RACK-{letter}{i + 1:02d}", "rack", f"Rack row {letter}, position {i + 1}",
                             [cracs[min(i // 2, len(cracs) - 1)]["id"], pdus[i % len(pdus)]["id"]], vend["rack"], rng))
        servers = []
        for i in range(f["servers"]):
            n["server"] += 1
            servers.append(_eq(fac["id"], f"SRV-{n['server']:02d}", "server", f"Compute node {n['server']}",
                               [racks[i]["id"]], vend["server"], rng))
        all_eq += cracs + upss + pdus + racks + servers
    await db.equipment.insert_many([dict(e) for e in all_eq])
    tag = {e["tag"]: e for e in all_eq}

    # Planned demo faults (synthetic) so root-cause analysis can be checked against known truth.
    await db.faults.insert_many([
        {"id": new_id(), "equipment_id": tag["CRAC-02"]["id"], "kind": "fan_degradation", "start": iso(now() - timedelta(minutes=40)), "active": True},
        {"id": new_id(), "equipment_id": tag["UPS-03"]["id"], "kind": "battery_wear", "start": iso(now() - timedelta(minutes=85)), "active": True},
        {"id": new_id(), "equipment_id": tag["SRV-06"]["id"], "kind": "overheating", "start": iso(now() - timedelta(minutes=12)), "active": True},
    ])

    # History: resolved incidents with completed work orders (feeds reports and maintenance history).
    history = [("CRAC-01", "cooling_loss", 18, 1450), ("UPS-01", "ups_battery", 14, 3200), ("PDU-06", "pdu_overload", 11, 380),
               ("SRV-02", "server_thermal", 8, 260), ("CRAC-05", "humidity_control", 5, 890), ("RACK-A05", "hot_spot", 3, 120)]
    for t, key, days, cost in history:
        e = tag[t]
        num = await next_seq("incident")
        created = now() - timedelta(days=days, hours=rng.randint(1, 10))
        resolved = created + timedelta(hours=rng.randint(3, 20))
        inc_id = new_id()
        label = CAUSE_LABELS[key].format(tag=t)
        await db.incidents.insert_one({
            "id": inc_id, "number": num, "facility_id": e["facility_id"], "severity": "critical", "status": "resolved",
            "title": label.split(" (")[0], "equipment_ids": [e["id"]], "alert_ids": [], "primary_equipment_id": e["id"],
            "root_causes": [{"key": key, "label": label, "equipment_id": e["id"], "equipment_tag": t, "confidence": 74, "evidence": []}],
            "analysis_steps": [], "created_at": iso(created), "updated_at": iso(resolved), "opened_by": "auto", "sla_due": None,
            "resolved_at": iso(resolved), "resolution": {"confirmed": True, "actual_cause": label, "note": "Historical demo record"}})
        for ts, kind, title in [(created, "detected", f"Detected on {t}"), (created, "incident_opened", f"Incident #{num} opened"),
                                (resolved, "resolved", "Incident resolved")]:
            await db.timeline.insert_one({"id": new_id(), "incident_id": inc_id, "ts": iso(ts), "kind": kind, "title": title,
                                          "detail": "", "data": {}})
        await db.work_orders.insert_one(_wo(e, f"Corrective repair after incident #{num}", "reactive", "completed", created,
                                            cost, cost, inc_id, vendors))
    # Upcoming preventive maintenance (recurring)
    for i, e in enumerate([x for x in all_eq if x["type"] in ("crac", "ups")]):
        months = 6 if e["type"] == "crac" else 3
        when = now() + timedelta(days=3 + i * 4)
        await db.work_orders.insert_one(_wo(e, f"Preventive maintenance: {e['tag']}", "preventive", "scheduled", when,
                                            450 if e["type"] == "crac" else 600, None, None, vendors, months))
    async for w in db.work_orders.find({"number": 0}, {"_id": 0, "id": 1}).sort("created_at", 1):
        await db.work_orders.update_one({"id": w["id"]}, {"$set": {"number": await next_seq("work_order")}})
    await backfill()
    return True


def _wo(e, title, kind, status, when, est, actual, inc_id, vendors, months=None):
    v = next(v for v in vendors if e["type"] in v["services"])
    return {"id": new_id(), "number": 0, "title": title, "description": f"{title} on {e['name']}", "facility_id": e["facility_id"],
            "equipment_id": e["id"], "equipment_tag": e["tag"], "incident_id": inc_id, "recommendation_id": None, "kind": kind,
            "priority": "P2", "critical": False, "approval": "not_required", "status": status, "assignee_type": "vendor",
            "assignee_id": v["id"], "assignee_name": v["name"], "scheduled_for": iso(when), "cost_estimate": est,
            "cost_actual": actual, "recurrence_months": months, "created_at": iso(when - timedelta(days=1)),
            "completed_at": iso(when + timedelta(hours=6)) if status == "completed" else None, "notes": []}
