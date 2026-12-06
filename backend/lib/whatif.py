"""What-if scenarios: apply load/airflow changes to current readings and rank which equipment fails first."""

from lib.catalog import METRICS, TYPE_LABELS
from lib.engine import equipment_health, load_thresholds, severity


def _project(eqs: list[dict], load_pct: float, airflow_pct: float, offline: set[str]) -> dict:
    L = 1 + load_pct / 100
    by_id = {e["id"]: e for e in eqs}
    # Effective airflow per CRAC; an offline unit's racks lean on the remaining units in the facility.
    cracs = [e for e in eqs if e["type"] == "crac"]
    online = [c for c in cracs if c["id"] not in offline]
    share = len(cracs) / len(online) if online else 99
    A = {c["id"]: (1 + airflow_pct / 100) * (0 if c["id"] in offline else 1) for c in cracs}
    out: dict[str, dict] = {}
    for e in eqs:
        v = dict(e.get("last") or {})
        t = e["type"]
        if t == "crac":
            v["fan_rpm"] = v.get("fan_rpm", 0) * A[e["id"]]
            stress = (L * share / max(A[e["id"]], 0.05)) if e["id"] not in offline else 0
            if e["id"] not in offline:
                v["supply_temp"] = v.get("supply_temp", 0) + 5 * max(0, stress - 1)
                v["power_kw"] = v.get("power_kw", 0) * min(1.6, L * share)
            else:
                v["power_kw"] = 0
        elif t == "rack":
            my = [x for x in e.get("depends_on", []) if x in A]
            eff = max([A[x] for x in my] or [1])
            if any(x in offline for x in my):
                eff = (1 + airflow_pct / 100) / share
            ratio = L / max(eff, 0.05)
            v["inlet_temp"] = v.get("inlet_temp", 0) + 12 * (ratio - 1)
            v["power_kw"] = v.get("power_kw", 0) * L
        elif t == "server":
            rack = by_id.get(next(iter(e.get("depends_on", [])), ""), {})
            rack_cracs = [x for x in rack.get("depends_on", []) if x in A]
            eff = max([A[x] for x in rack_cracs] or [1])
            if any(x in offline for x in rack_cracs):
                eff = (1 + airflow_pct / 100) / share
            v["load_pct"] = min(100, v.get("load_pct", 0) * L)
            v["cpu_temp"] = v.get("cpu_temp", 0) + 40 * (L - 1) + 15 * max(0, L / max(eff, 0.05) - 1)
        elif t in ("ups", "pdu"):
            v["load_pct"] = v.get("load_pct", 0) * L
            v["power_kw"] = v.get("power_kw", 0) * L
        out[e["id"]] = {k: round(x, 2) for k, x in v.items()}
    return out


async def run(eqs: list[dict], load_pct: float, airflow_pct: float, offline: list[str], ramp_minutes: int) -> dict:
    ths = await load_thresholds()
    projected = _project(eqs, load_pct, airflow_pct, set(offline))
    rows = []
    for e in eqs:
        now_v, new_v = e.get("last") or {}, projected[e["id"]]
        health, status = equipment_health(e, new_v, ths)
        if e["id"] in offline:
            health = 0
        worst, changes = None, []
        for m, nv in new_v.items():
            th = ths.get((e["type"], m))
            cv = now_v.get(m, nv)
            changes.append({"metric": m, "label": METRICS[m]["label"], "unit": METRICS[m]["unit"], "current": cv, "projected": nv,
                            "critical": th["critical"] if th else None, "severity": severity(nv, th)})
            if not th or severity(nv, th) != "critical" or e["id"] in offline:
                continue
            # Linear ramp from current to projected over ramp_minutes: when does it cross the critical limit?
            if severity(cv, th) == "critical":
                mins = 0.0
            else:
                frac = (th["critical"] - cv) / (nv - cv) if nv != cv else 1
                mins = round(max(0.0, min(1.0, frac)) * ramp_minutes, 1)
            if worst is None or mins < worst["minutes"]:
                worst = {"minutes": mins, "metric": m, "label": METRICS[m]["label"]}
        rows.append({"equipment_id": e["id"], "tag": e["tag"], "type": e["type"], "type_label": TYPE_LABELS[e["type"]],
                     "current_health": e.get("health", 100), "current_status": e.get("status", "ok"),
                     "projected_health": health, "projected_status": "offline" if e["id"] in offline else status,
                     "minutes_to_critical": worst["minutes"] if worst else None,
                     "failing_metric": worst["label"] if worst else None,
                     "changes": [c for c in changes if c["critical"] is not None or c["metric"] == "power_kw"]})
    rows.sort(key=lambda r: (r["minutes_to_critical"] if r["minutes_to_critical"] is not None else 1e9, r["projected_health"]))
    return {"results": rows, "failing": sum(1 for r in rows if r["minutes_to_critical"] is not None),
            "warning": sum(1 for r in rows if r["projected_status"] == "warning"), "ramp_minutes": ramp_minutes}
