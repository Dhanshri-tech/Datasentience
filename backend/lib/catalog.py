"""Static knowledge: metrics, normal profiles per equipment type, default thresholds."""

METRICS = {
    "inlet_temp": {"label": "Inlet temperature", "unit": "°C", "category": "cooling"},
    "humidity": {"label": "Humidity", "unit": "%", "category": "environment"},
    "power_kw": {"label": "Power draw", "unit": "kW", "category": "power"},
    "cpu_temp": {"label": "CPU temperature", "unit": "°C", "category": "cooling"},
    "load_pct": {"label": "Load", "unit": "%", "category": "power"},
    "fan_rpm": {"label": "Fan speed", "unit": "RPM", "category": "cooling"},
    "supply_temp": {"label": "Supply air temperature", "unit": "°C", "category": "cooling"},
    "battery_health_pct": {"label": "Battery health", "unit": "%", "category": "power"},
}

# type -> metric -> (normal mean, noise sd)
PROFILES = {
    "rack": {"inlet_temp": (23.0, 0.35), "humidity": (45.0, 0.8), "power_kw": (58.0, 1.5)},
    "server": {"cpu_temp": (58.0, 1.2), "load_pct": (55.0, 3.0), "fan_rpm": (7000.0, 120.0)},
    "crac": {"supply_temp": (17.0, 0.25), "fan_rpm": (1500.0, 15.0), "power_kw": (34.0, 0.8)},
    "ups": {"load_pct": (62.0, 1.5), "battery_health_pct": (97.0, 0.08), "power_kw": (210.0, 4.0)},
    "pdu": {"load_pct": (58.0, 2.0), "power_kw": (88.0, 2.5)},
}

TYPE_LABELS = {"rack": "Rack", "server": "Server", "crac": "CRAC unit", "ups": "UPS", "pdu": "PDU"}

# (type, metric, warn, crit, direction)
DEFAULT_THRESHOLDS = [
    ("rack", "inlet_temp", 27, 32, "high"),
    ("rack", "humidity", 60, 70, "high"),
    ("server", "cpu_temp", 75, 85, "high"),
    ("server", "load_pct", 85, 95, "high"),
    ("crac", "fan_rpm", 1100, 900, "low"),
    ("crac", "supply_temp", 20, 24, "high"),
    ("ups", "battery_health_pct", 80, 70, "low"),
    ("ups", "load_pct", 80, 90, "high"),
    ("pdu", "load_pct", 80, 90, "high"),
]

FAULT_KINDS = {
    "fan_degradation": {"type": "crac", "ramp_min": 35, "label": "CRAC fan degradation"},
    "battery_wear": {"type": "ups", "ramp_min": 120, "label": "UPS battery wear"},
    "overheating": {"type": "server", "ramp_min": 30, "label": "Server overheating"},
    "pdu_overload": {"type": "pdu", "ramp_min": 25, "label": "PDU overload"},
    "humidity_spike": {"type": "crac", "ramp_min": 30, "label": "Humidity control failure"},
}
