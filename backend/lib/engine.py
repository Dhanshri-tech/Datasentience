"""Rule-based engine: synthetic telemetry, detection, health scoring, root cause, recommendations, forecast."""

import asyncio
import logging
import random
from collections import deque
from datetime import timedelta
from statistics import mean, pstdev

from lib import notify
from lib.catalog import FAULT_KINDS, METRICS, PROFILES
from lib.db import db
from lib.util import iso, new_id, next_seq, now, parse, timeline

logger = logging.getLogger("engine")
TICK_SECONDS = 15
WINDOW: dict[tuple, deque] = {}
_lock = asyncio.Lock()


# ---------- thresholds & scoring ----------
async def load_thresholds() -> dict:
    return {(t["equipment_type"], t["metric"]): t async for t in db.thresholds.find({}, {"_id": 0})}


def badness(eq: dict, metric: str, value: float, th: dict | None) -> float:
    """0 = normal, 1 = at critical threshold."""
    if not th:
        return 0.0
    m = (eq.get("baseline", {}).get(metric) or PROFILES[eq["type"]][metric])[0]
    span = (th["critical"] - m) if th["direction"] == "high" else (m - th["critical"])
    if span <= 0:
        return 0.0
    return ((value - m) if th["direction"] == "high" else (m - value)) / span


def severity(value: float, th: dict | None) -> str | None:
    if not th:
        return None
    hi = th["direction"] == "high"
    if (value >= th["critical"]) if hi else (value <= th["critical"]):
        return "critical"
    if (value >= th["warning"]) if hi else (value <= th["warning"]):
        return "warning"
    return None


def metric_score(eq: dict, metric: str, value: float, th: dict | None) -> float | None:
    if not th:
        return None
    b = badness(eq, metric, value, th)
    w = max(0.05, min(0.95, badness(eq, metric, th["warning"], th)))
    if b <= 0:
        return 100.0
    if b < w:
        return 100 - 20 * b / w
    if b < 1:
        return 80 - 40 * (b - w) / (1 - w)
    return max(0.0, 40 - 80 * (b - 1))


def equipment_health(eq: dict, values: dict, ths: dict) -> tuple[int, str]:
    scores, worst = [], None
    for metric, v in values.items():
        th = ths.get((eq["type"], metric))
        s = metric_score(eq, metric, v, th)
        if s is not None:
            scores.append(s)
        sev = severity(v, th)
        if sev == "critical" or (sev == "warning" and worst is None):
            worst = sev
    health = round(0.6 * min(scores) + 0.4 * mean(scores)) if scores else 100
    status = {"critical": "critical", "warning": "warning", None: "ok"}[worst]
    return health, status


def risk_level(health: int) -> str:
    return "low" if health >= 85 else "medium" if health >= 65 else "high" if health >= 40 else "critical"


# ---------- simulation ----------
def fault_effects(eqs: list[dict], faults: list[dict], at) -> dict:
    eff: dict[str, dict[str, float]] = {}

    def add(eid, metric, d):
        eff.setdefault(eid, {})[metric] = eff.get(eid, {}).get(metric, 0) + d

    for f in faults:
        if not f.get("active"):
            continue
        start = parse(f["start"])
        ramp = FAULT_KINDS[f["kind"]]["ramp_min"]
        x = max(0.0, min(1.0, (at - start).total_seconds() / 60 / ramp))
        if x <= 0:
            continue
        eid, k = f["equipment_id"], f["kind"]
        racks = [e for e in eqs if e["type"] == "rack" and eid in e.get("depends_on", [])]
        if k == "fan_degradation":
            add(eid, "fan_rpm", -760 * x); add(eid, "supply_temp", 6.5 * x); add(eid, "power_kw", -8 * x)
            rack_ids = {r["id"] for r in racks}
            for r in racks:
                add(r["id"], "inlet_temp", 10.5 * x)
            for s in eqs:
                if s["type"] == "server" and rack_ids & set(s.get("depends_on", [])):
                    add(s["id"], "cpu_temp", 14 * x); add(s["id"], "fan_rpm", 1500 * x)
        elif k == "humidity_spike":
            for r in racks:
                add(r["id"], "humidity", 27 * x)
        elif k == "battery_wear":
            add(eid, "battery_health_pct", -30 * x)
        elif k == "overheating":
            add(eid, "cpu_temp", 32 * x); add(eid, "fan_rpm", 2500 * x)
        elif k == "pdu_overload":
            add(eid, "load_pct", 36 * x); add(eid, "power_kw", 45 * x)
            pdu = next((e for e in eqs if e["id"] == eid), None)
            for up in (pdu or {}).get("depends_on", []):
                add(up, "load_pct", 12 * x)
    return eff


def simulate(eq: dict, eff: dict, rng: random.Random) -> dict:
    out = {}
    for metric, (m, sd) in (eq.get("baseline") or PROFILES[eq["type"]]).items():
        out[metric] = round(m + rng.gauss(0, sd) + eff.get(eq["id"], {}).get(metric, 0), 2)
    return out


def facility_power(fac: dict, eqs: list[dict], vals: dict) -> dict:
    it = sum(vals[e["id"]].get("power_kw", 0) for e in eqs if e["type"] == "rack")
    cooling = sum(vals[e["id"]].get("power_kw", 0) for e in eqs if e["type"] == "crac")
    total = it + cooling + it * 0.05 + fac.get("lighting_kw", 10)
    return {"it_kw": round(it, 1), "total_kw": round(total, 1), "pue": round(total / it, 3) if it else 0}


async def backfill(hours: int = 3, step_min: int = 1) -> None:
    eqs = await db.equipment.find({}, {"_id": 0}).to_list(1000)
    faults = await db.faults.find({}, {"_id": 0}).to_list(100)
    facs = await db.facilities.find({}, {"_id": 0}).to_list(100)
    rng, t0, docs, fdocs = random.Random(7), now() - timedelta(hours=hours), [], []
    for i in range(int(hours * 60 / step_min)):
        at = t0 + timedelta(minutes=i * step_min)
        eff = fault_effects(eqs, faults, at)
        vals = {e["id"]: simulate(e, eff, rng) for e in eqs}
        for e in eqs:
            docs.append({"equipment_id": e["id"], "facility_id": e["facility_id"], "ts": iso(at), "tsd": at,
                         "values": vals[e["id"]]})
        for f in facs:
            fdocs.append({"facility_id": f["id"], "ts": iso(at), "tsd": at,
                          **facility_power(f, [e for e in eqs if e["facility_id"] == f["id"]], vals)})
    if docs:
        await db.readings.insert_many(docs)
    # 30 days of hourly facility meters for PUE trend reports
    for f in facs:
        hist = []
        for h in range(30 * 24, hours, -1):
            at = now() - timedelta(hours=h)
            it = f.get("it_base_kw", 340) * (1 + 0.06 * rng.random() + 0.04 * ((at.hour - 12) / 12) ** 2)
            pue = 1.36 + 0.05 * rng.random() + (0.03 if 12 <= at.hour <= 17 else 0)
            hist.append({"facility_id": f["id"], "ts": iso(at), "tsd": at, "it_kw": round(it, 1),
                         "total_kw": round(it * pue, 1), "pue": round(pue, 3)})
        fdocs.extend(hist)
    if fdocs:
        await db.facility_readings.insert_many(fdocs)


async def tick() -> None:
    async with _lock:
        eqs = await db.equipment.find({}, {"_id": 0}).to_list(1000)
        if not eqs:
            return
        faults = await db.faults.find({"active": True}, {"_id": 0}).to_list(100)
        facs = await db.facilities.find({}, {"_id": 0}).to_list(100)
        ths = await load_thresholds()
        at, rng = now(), random.Random()
        eff = fault_effects(eqs, faults, at)
        vals = {e["id"]: simulate(e, eff, rng) for e in eqs}
        ts = iso(at)
        await db.readings.insert_many([{"equipment_id": e["id"], "facility_id": e["facility_id"], "ts": ts, "tsd": at,
                                        "values": vals[e["id"]]} for e in eqs])
        await db.facility_readings.insert_many([
            {"facility_id": f["id"], "ts": ts, "tsd": at,
             **facility_power(f, [e for e in eqs if e["facility_id"] == f["id"]], vals)} for f in facs])
        for e in eqs:
            health, status = equipment_health(e, vals[e["id"]], ths)
            e.update(last=vals[e["id"]], health=health, status=status)
            await db.equipment.update_one({"id": e["id"]}, {"$set": {
                "last": vals[e["id"]], "last_ts": ts, "health": health, "status": status,
                "risk": 100 - health, "risk_level": risk_level(health)}})
        await detect(eqs, vals, ths)


async def sim_loop() -> None:
    n = 0
    while True:
        try:
            await tick()
            if n % 4 == 0:  # about once a minute
                await notify.check_sla()
        except Exception:  # keep the simulator alive; one bad tick must not stop telemetry
            logger.exception("simulator tick failed")
        n += 1
        await asyncio.sleep(TICK_SECONDS)


# ---------- detection & grouping ----------
async def detect(eqs: list[dict], vals: dict, ths: dict) -> None:
    eq_map = {e["id"]: e for e in eqs}
    open_alerts = {(a["equipment_id"], a["metric"]): a async for a in db.alerts.find({"status": {"$ne": "cleared"}}, {"_id": 0})}
    ts = iso()
    for e in eqs:
        for metric, v in vals[e["id"]].items():
            win = WINDOW.setdefault((e["id"], metric), deque(maxlen=40))
            th = ths.get((e["type"], metric))
            sev, kind = severity(v, th), "threshold"
            z = 0.0
            if len(win) >= 20 and pstdev(win) > 0:
                z = (v - mean(win)) / pstdev(win)
            if sev is None and abs(z) > 4.5:
                sev, kind = "warning", "anomaly"
            win.append(v)
            existing = open_alerts.get((e["id"], metric))
            label = METRICS[metric]["label"]
            if existing:
                if sev is None and (existing["kind"] == "threshold" or abs(z) < 2):
                    await db.alerts.update_one({"id": existing["id"]}, {"$set": {"status": "cleared", "cleared_at": ts, "value": v}})
                    if existing.get("incident_id"):
                        await timeline(existing["incident_id"], "alert_cleared", f"{e['tag']} {label} back to normal",
                                       f"Value {v} {METRICS[metric]['unit']}", {"equipment_id": e["id"], "metric": metric})
                elif sev == "critical" and existing["severity"] == "warning":
                    existing.update(severity="critical", value=v)
                    await db.alerts.update_one({"id": existing["id"]}, {"$set": {"severity": "critical", "value": v, "updated_at": ts,
                                                                                "message": _msg(e, metric, v, th, "critical", kind)}})
                    await group_alert(existing, eq_map, escalated=True)
                else:
                    await db.alerts.update_one({"id": existing["id"]}, {"$set": {"value": v, "updated_at": ts}})
            elif sev:
                alert = {"id": new_id(), "facility_id": e["facility_id"], "equipment_id": e["id"], "equipment_tag": e["tag"],
                         "metric": metric, "kind": kind, "severity": sev, "value": v,
                         "threshold": th[sev] if (th and kind == "threshold") else None,
                         "status": "open", "created_at": ts, "updated_at": ts, "incident_id": None,
                         "message": _msg(e, metric, v, th, sev, kind)}
                await db.alerts.insert_one(dict(alert))
                await group_alert(alert, eq_map)


def _msg(e, metric, v, th, sev, kind) -> str:
    meta = METRICS[metric]
    if kind == "anomaly":
        return f"{meta['label']} on {e['tag']} is a statistical outlier ({v} {meta['unit']})"
    word = "above" if th["direction"] == "high" else "below"
    return f"{meta['label']} on {e['tag']} is {v} {meta['unit']}, {word} the {sev} limit of {th[sev]} {meta['unit']}"


def related_ids(eid: str, eq_map: dict, depth: int = 2) -> set[str]:
    seen, frontier = {eid}, {eid}
    for _ in range(depth):
        nxt = set()
        for x in frontier:
            nxt |= set(eq_map.get(x, {}).get("depends_on", []))
            nxt |= {e["id"] for e in eq_map.values() if x in e.get("depends_on", [])}
        nxt -= seen
        seen |= nxt
        frontier = nxt
    return seen


async def group_alert(alert: dict, eq_map: dict, escalated: bool = False) -> None:
    rel = related_ids(alert["equipment_id"], eq_map)
    inc = await db.incidents.find_one({"facility_id": alert["facility_id"], "status": {"$nin": ["resolved"]},
                                       "equipment_ids": {"$in": list(rel)}}, {"_id": 0})
    data = {"equipment_id": alert["equipment_id"], "metric": alert["metric"]}
    if inc:
        if alert["id"] in inc["alert_ids"] and not escalated:
            return
        upd = {"$addToSet": {"alert_ids": alert["id"], "equipment_ids": alert["equipment_id"]}}
        if alert["severity"] == "critical" and inc["severity"] != "critical":
            upd["$set"] = {"severity": "critical"}
            notify.fire(notify.incident_opened({**inc, "severity": "critical"}))
        await db.incidents.update_one({"id": inc["id"]}, upd)
        await db.alerts.update_one({"id": alert["id"]}, {"$set": {"incident_id": inc["id"]}})
        await timeline(inc["id"], "alert_grouped", f"{'Escalated' if escalated else 'Grouped'} alert: {alert['equipment_tag']}",
                       alert["message"], data)
        await analyze(inc["id"])
    elif alert["severity"] == "critical":
        await open_incident([alert], eq_map)


async def open_incident(alerts: list[dict], eq_map: dict | None = None, opened_by: str = "auto") -> dict:
    a0 = alerts[0]
    num = await next_seq("incident")
    inc = {"id": new_id(), "number": num, "facility_id": a0["facility_id"], "severity": a0["severity"],
           "status": "open", "title": f"{METRICS[a0['metric']]['label']} on {a0['equipment_tag']}",
           "equipment_ids": list({a["equipment_id"] for a in alerts}), "alert_ids": [a["id"] for a in alerts],
           "primary_equipment_id": a0["equipment_id"], "root_causes": [], "analysis_steps": [],
           "created_at": iso(), "updated_at": iso(), "opened_by": opened_by, "sla_due": None, "resolution": None}
    await db.incidents.insert_one(dict(inc))
    await db.alerts.update_many({"id": {"$in": inc["alert_ids"]}}, {"$set": {"incident_id": inc["id"]}})
    for a in alerts:
        await timeline(inc["id"], "detected", f"Detected: {a['equipment_tag']} {METRICS[a['metric']]['label']}",
                       a["message"], {"equipment_id": a["equipment_id"], "metric": a["metric"]}, ts=a["created_at"])
    await timeline(inc["id"], "incident_opened", f"Incident #{num} opened",
                   "Opened automatically for high severity" if opened_by == "auto" else f"Opened by {opened_by}")
    await analyze(inc["id"])
    if inc["severity"] == "critical":
        notify.fire(notify.incident_opened(inc))
    return inc


# ---------- explainable root cause ----------
RECS = {
    "cooling_loss": [("Inspect and replace the fan motor/belt on {tag}", "P1", "3h · vendor + 1 technician", "vendor"),
                     ("Raise output on adjacent CRAC units to cover the affected racks", "P2", "30m · operator", "technician"),
                     ("Add a preventive fan bearing check every 6 months for {tag}", "P3", "2h · technician", "technician")],
    "humidity_control": [("Service the humidifier/dehumidifier on {tag}", "P1", "2h · vendor", "vendor"),
                         ("Check room seals and door closures near the affected racks", "P3", "1h · technician", "technician")],
    "hot_spot": [("Check blanking panels and perforated floor tiles at {tag}", "P2", "1h · technician", "technician"),
                 ("Move high-density servers out of {tag}", "P3", "4h · operator", "technician")],
    "server_thermal": [("Migrate workloads off {tag} and replace its fan module", "P1", "2h · technician", "technician"),
                       ("Clean heatsink and re-apply thermal paste on {tag}", "P2", "1h · technician", "technician")],
    "it_load_surge": [("Rebalance workloads away from {tag}", "P2", "1h · operator", "technician")],
    "ups_battery": [("Replace the battery string on {tag}", "P1", "4h · vendor", "vendor"),
                    ("Run a battery impedance test on {tag}", "P2", "1h · technician", "technician"),
                    ("Shift non-critical load off {tag} until batteries are replaced", "P2", "30m · operator", "technician")],
    "ups_overload": [("Rebalance load between UPS units to bring {tag} under 80%", "P1", "1h · technician", "technician")],
    "pdu_overload": [("Move circuits off {tag} to a less-loaded PDU", "P1", "1h · technician", "technician"),
                     ("Audit power budget for racks on {tag}", "P3", "2h · operator", "technician")],
    "sensor_drift": [("Recalibrate or replace the sensor on {tag}", "P3", "30m · technician", "technician")],
}
CAUSE_LABELS = {
    "cooling_loss": "Cooling airflow loss at {tag} (fan degradation)",
    "humidity_control": "Humidity control failure at {tag}",
    "hot_spot": "Local hot spot / airflow obstruction at {tag}",
    "server_thermal": "Server thermal fault (fan or heatsink) on {tag}",
    "it_load_surge": "IT workload surge on {tag}",
    "ups_battery": "UPS battery cell degradation on {tag}",
    "ups_overload": "Power overload on {tag}",
    "pdu_overload": "PDU circuit overload on {tag}",
    "sensor_drift": "Sensor calibration drift on {tag}",
}


def _ev(e: dict, metric: str) -> dict:
    normal = (e.get("baseline", {}).get(metric) or PROFILES[e["type"]][metric])[0]
    cur = (e.get("last") or {}).get(metric, normal)
    return {"equipment_id": e["id"], "tag": e["tag"], "metric": metric, "label": METRICS[metric]["label"],
            "unit": METRICS[metric]["unit"], "normal": round(normal, 1), "current": round(cur, 1),
            "deviation_pct": round((cur - normal) / normal * 100, 1) if normal else 0}


def rank_causes(scope: list[dict], fac_eqs: list[dict], ths: dict, primary: dict) -> list[dict]:
    def d(e, metric):
        v = (e.get("last") or {}).get(metric)
        if v is None:
            return 0.0
        return max(0.0, min(1.5, badness(e, metric, v, ths.get((e["type"], metric)))))

    by_id = {e["id"]: e for e in fac_eqs}
    cands = []
    for e in scope:
        if e["type"] == "crac":
            racks = [r for r in fac_eqs if r["type"] == "rack" and e["id"] in r.get("depends_on", [])]
            rt = mean([d(r, "inlet_temp") for r in racks]) if racks else 0
            fan, sup = d(e, "fan_rpm"), d(e, "supply_temp")
            cands.append(("cooling_loss", e, fan * 1.2 + sup * 0.4 + rt * (0.6 if fan + sup > 0.15 else 0.15),
                          [_ev(e, "fan_rpm"), _ev(e, "supply_temp")] + [_ev(r, "inlet_temp") for r in racks[:3]]))
            hum = mean([d(r, "humidity") for r in racks]) if racks else 0
            cands.append(("humidity_control", e, hum * 1.3, [_ev(r, "humidity") for r in racks[:3]]))
        elif e["type"] == "rack":
            cracs = [by_id[x] for x in e.get("depends_on", []) if x in by_id and by_id[x]["type"] == "crac"]
            crac_ok = 1 - min(1, max([d(c, "fan_rpm") + d(c, "supply_temp") for c in cracs] or [0]))
            cands.append(("hot_spot", e, d(e, "inlet_temp") * 0.9 * crac_ok, [_ev(e, "inlet_temp")]))
        elif e["type"] == "server":
            rack = next((by_id[x] for x in e.get("depends_on", []) if x in by_id), None)
            rt = d(rack, "inlet_temp") if rack else 0
            ev = [_ev(e, "cpu_temp"), _ev(e, "fan_rpm")] + ([_ev(rack, "inlet_temp")] if rack else [])
            cands.append(("server_thermal", e, d(e, "cpu_temp") * 1.1 * (1 - min(1, rt)), ev))
            cands.append(("it_load_surge", e, d(e, "load_pct"), [_ev(e, "load_pct")]))
        elif e["type"] == "ups":
            cands.append(("ups_battery", e, d(e, "battery_health_pct") * 1.3, [_ev(e, "battery_health_pct")]))
            cands.append(("ups_overload", e, d(e, "load_pct"), [_ev(e, "load_pct")]))
        elif e["type"] == "pdu":
            cands.append(("pdu_overload", e, d(e, "load_pct") * 1.1, [_ev(e, "load_pct"), _ev(e, "power_kw")]))
    pm = next(iter((primary.get("last") or {}).keys()), None)
    cands.append(("sensor_drift", primary, 0.12, [_ev(primary, pm)] if pm else []))
    cands = sorted([c for c in cands if c[2] > 0.04], key=lambda c: -c[2])[:5]
    total = sum(c[2] for c in cands) or 1
    return [{"key": k, "label": CAUSE_LABELS[k].format(tag=e["tag"]), "equipment_id": e["id"], "equipment_tag": e["tag"],
             "confidence": round(s / total * 100), "evidence": ev} for k, e, s, ev in cands]


async def analyze(incident_id: str) -> None:
    inc = await db.incidents.find_one({"id": incident_id}, {"_id": 0})
    if not inc:
        return
    fac_eqs = await db.equipment.find({"facility_id": inc["facility_id"]}, {"_id": 0}).to_list(1000)
    eq_map = {e["id"]: e for e in fac_eqs}
    ths = await load_thresholds()
    scope_ids: set[str] = set()
    for eid in inc["equipment_ids"]:
        scope_ids |= related_ids(eid, eq_map)
    scope = [eq_map[i] for i in scope_ids if i in eq_map]
    primary = eq_map.get(inc["primary_equipment_id"]) or scope[0]
    causes = rank_causes(scope, fac_eqs, ths, primary)
    if not causes:
        return
    movers = sorted([_ev(e, m) | {"b": badness(e, m, (e.get("last") or {}).get(m, 0), ths.get((e["type"], m)))}
                     for e in scope for m in (e.get("last") or {}) if ths.get((e["type"], m))], key=lambda x: -x["b"])
    top = causes[0]
    prev_top = inc["root_causes"][0]["key"] + inc["root_causes"][0]["equipment_id"] if inc["root_causes"] else None
    upstream = [eq_map[x] for x in primary.get("depends_on", []) if x in eq_map]
    steps = [
        {"title": "Collected dependency scope", "detail": f"{len(scope)} equipment linked to the alerts: " +
         ", ".join(sorted(e["tag"] for e in scope)), "data": {}},
        {"title": "Found the largest deviation from normal",
         "detail": (f"{movers[0]['tag']} {movers[0]['label']} is {movers[0]['current']} {movers[0]['unit']} "
                    f"vs {movers[0]['normal']} normal ({movers[0]['deviation_pct']:+}%)") if movers else "No deviations",
         "data": {"equipment_id": movers[0]["equipment_id"], "metric": movers[0]["metric"]} if movers else {}},
        {"title": "Checked upstream equipment",
         "detail": ", ".join(f"{u['tag']}: {u.get('status', 'ok').upper()}" for u in upstream) or f"{primary['tag']} has no upstream dependencies",
         "data": {"equipment_id": upstream[0]["id"], "metric": next(iter(upstream[0].get("last") or {"x": 0}))} if upstream and upstream[0].get("last") else {}},
        {"title": "Ranked candidate causes", "detail": "; ".join(f"{c['label']} {c['confidence']}%" for c in causes),
         "data": {"equipment_id": top["equipment_id"], "metric": top["evidence"][0]["metric"]} if top["evidence"] else {}},
    ]
    title = CAUSE_LABELS[top["key"]].format(tag=top["equipment_tag"]).split(" (")[0]
    await db.incidents.update_one({"id": incident_id}, {"$set": {"root_causes": causes, "analysis_steps": steps,
                                                                 "title": title, "analysis_at": iso(), "updated_at": iso()}})
    if prev_top != top["key"] + top["equipment_id"]:
        for s in steps:
            await timeline(incident_id, "analysis", s["title"], s["detail"], s["data"])
        await make_recommendations(inc, top)


async def make_recommendations(inc: dict, top: dict) -> None:
    decided = await db.recommendations.count_documents({"incident_id": inc["id"], "status": {"$in": ["approved", "rejected"]}})
    if decided:
        return
    await db.recommendations.update_many({"incident_id": inc["id"], "status": "pending"}, {"$set": {"status": "superseded"}})
    docs = [{"id": new_id(), "incident_id": inc["id"], "facility_id": inc["facility_id"], "cause_key": top["key"],
             "equipment_id": top["equipment_id"], "equipment_tag": top["equipment_tag"], "action": a.format(tag=top["equipment_tag"]),
             "priority": p, "effort": eff, "assign_hint": hint, "critical": p == "P1", "status": "pending",
             "created_at": iso(), "decided_by": None, "decided_at": None, "reason": None, "work_order_id": None}
            for a, p, eff, hint in RECS[top["key"]]]
    await db.recommendations.insert_many(docs)
    await timeline(inc["id"], "recommendations", f"{len(docs)} actions recommended",
                   "; ".join(f"[{d['priority']}] {d['action']}" for d in docs))
    crit = [d for d in docs if d["critical"]]
    if crit:
        notify.fire(notify.approval_waiting(f"rec-{crit[0]['id']}", f"Incident #{inc['number']} · {top['equipment_tag']}",
                                            [f"Critical recommendation for incident #{inc['number']} needs a Facility Manager or Administrator:",
                                             *[f"• [{d['priority']}] {d['action']} ({d['effort']})" for d in crit],
                                             f"Likely cause: {top['label']} ({top['confidence']}%)"], f"/incidents/{inc['id']}"))


# ---------- facility scores ----------
async def facility_scores(fac_id: str, ths: dict | None = None) -> dict:
    ths = ths or await load_thresholds()
    eqs = await db.equipment.find({"facility_id": fac_id}, {"_id": 0}).to_list(1000)
    alerts = await db.alerts.find({"facility_id": fac_id, "status": {"$ne": "cleared"}}, {"_id": 0}).to_list(1000)
    subs = {}
    for cat in ("cooling", "power", "environment"):
        scores, worst = [], []
        for e in eqs:
            for m, v in (e.get("last") or {}).items():
                if METRICS[m]["category"] != cat:
                    continue
                s = metric_score(e, m, v, ths.get((e["type"], m)))
                if s is not None:
                    scores.append(s)
                    worst.append((s, e["tag"], METRICS[m]["label"]))
        cat_alerts = [a for a in alerts if METRICS[a["metric"]]["category"] == cat]
        penalty = sum(8 if a["severity"] == "critical" else 3 for a in cat_alerts)
        base = (0.6 * mean(scores) + 0.4 * min(scores)) if scores else 100
        val = max(0, round(base - penalty))
        worst.sort()
        subs[cat] = {"score": val, "explain": [
            f"Average of {len(scores)} {cat} readings scored against thresholds: {round(mean(scores) if scores else 100)}",
            f"Weakest reading: {worst[0][1]} {worst[0][2]} scored {round(worst[0][0])}" if worst else "No readings",
            f"Weighted 60% average + 40% weakest = {round(base)}",
            f"Alert penalty: {len([a for a in cat_alerts if a['severity'] == 'critical'])} critical x 8 + "
            f"{len([a for a in cat_alerts if a['severity'] == 'warning'])} warning x 3 = -{penalty}",
        ]}
    overall = round(0.4 * subs["cooling"]["score"] + 0.35 * subs["power"]["score"] + 0.25 * subs["environment"]["score"])
    return {"overall": overall, "cooling": subs["cooling"], "power": subs["power"], "environment": subs["environment"],
            "formula": "Overall = 40% cooling + 35% power + 25% environment"}


# ---------- forecast ----------
async def forecast(eq: dict, metric: str, ths: dict) -> dict:
    since = iso(now() - timedelta(minutes=45))
    rows = await db.readings.find({"equipment_id": eq["id"], "ts": {"$gte": since}}, {"_id": 0, "ts": 1, "values": 1}).sort("ts", 1).to_list(1000)
    pts = [(parse(r["ts"]), r["values"].get(metric)) for r in rows if r["values"].get(metric) is not None]
    th = ths.get((eq["type"], metric))
    if len(pts) < 5:
        return {"metric": metric, "points": [], "slope_per_hour": 0, "hours_to_threshold": None, "threshold": th["critical"] if th else None}
    t0 = pts[0][0]
    xs = [(t - t0).total_seconds() / 3600 for t, _ in pts]
    ys = [v for _, v in pts]
    mx, my = mean(xs), mean(ys)
    var = sum((x - mx) ** 2 for x in xs) or 1e-9
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / var
    icpt = my - slope * mx
    xn = xs[-1]
    points = [{"ts": iso(t0 + timedelta(hours=xn + h / 12)), "value": round(icpt + slope * (xn + h / 12), 2)} for h in range(0, 13)]
    hours = None
    if th:
        cur = icpt + slope * xn
        gap = th["critical"] - cur
        toward = (slope > 0 and gap > 0) if th["direction"] == "high" else (slope < 0 and gap < 0)
        if severity(cur, th) == "critical":
            hours = 0.0
        elif toward and abs(slope) > 1e-6:
            hours = round(gap / slope, 2)
    return {"metric": metric, "points": points, "slope_per_hour": round(slope, 3), "hours_to_threshold": hours,
            "threshold": th["critical"] if th else None}
