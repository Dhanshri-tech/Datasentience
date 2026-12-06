# DataSentience — Spec (Phase 1 MVP)

Data-center operations platform: monitors synthetic equipment telemetry, detects problems, explains likely root cause (rule-based),
and guides recommendation → approval → work order → vendor email, with humans approving every outward action.

## Roles (code: backend/lib/auth.py ROLES)
- admin (Administrator): everything + Admin page (users/roles, facilities, equipment & dependencies, thresholds, audit log, demo fault injection), vendor CRUD.
- manager (Facility Manager): dashboards, incidents, approve critical (P1) recommendations & work orders, send vendor emails, reports.
- operator (default for new sign-ups): dashboards, incidents, approve NON-critical recs, create work orders (P1 → pending_approval), draft/edit vendor emails, log replies, resolve incidents.
- technician: only Work Orders (assigned to them) + Maintenance calendar + equipment pages; updates status/cost/notes.
First admin = ADMIN_EMAIL (dhanshri.official25@gmail.com) on first verified sign-in. Role stored in `users` (keyed by Clerk user_id).

## Backend (FastAPI, all under /api; routers/ops.py, incidents.py, work.py; engine in lib/engine.py)
- Simulator: asyncio loop every 15s (lib/engine.sim_loop) writes `readings` (TTL 24h) and `facility_readings` (PUE), updates equipment health/status/risk, runs detection.
- Detection: thresholds (collection `thresholds`, type+metric) + z-score outliers (anomaly). Alerts dedupe per (equipment, metric), auto-clear when normal, escalate warning→critical.
- Grouping: alert joins an open incident in same facility whose equipment is within 2 dependency hops; otherwise a CRITICAL alert opens a new incident automatically. Warnings can be turned into an incident manually (POST /alerts/{id}/incident).
- Root cause: rank_causes() scores candidate causes over dependency scope with evidence (normal vs current) → confidence %. Recommendations generated per top cause (P1 = critical).
- Vendor email: draft from template (requires ≥1 approved rec) → edit (staff) → send (manager/admin) via Emergent managed email to the vendor directory address; reply-to = sender's email. Incident → waiting_vendor with sla_due; replies logged manually; overdue SLA → notification.
- Resolve incident: confirm/correct root cause; deactivates demo faults on its equipment.
- Notifications computed on request (critical alerts, pending approvals, overdue SLA, upcoming maintenance 7d).
- Reports: /reports/incidents, /reports/work-orders, /reports/pue (CSV built client-side).
- Assistant: POST /assistant, rule-based intents (PUE, health, risk, alerts, incident #N, equipment tag status, maintenance suggestions); says it can't answer otherwise.

## Seed (lib/seed_data.py, auto on first startup when `facilities` empty)
- DC-A (CRAC-01..03, UPS-01..02, PDU-01..04, RACK-A01..A06, SRV-01..04), DC-B (CRAC-04..05, UPS-03..04, PDU-05..07, RACK-B01..B04, SRV-05..07).
- Deps: rack → CRAC + PDU; PDU → UPS; server → rack.
- Planned faults: CRAC-02 fan_degradation (→ critical incident "Cooling airflow loss at CRAC-02", racks A03/A04 overheating), UPS-03 battery_wear (warning, ramps to critical ~2h), SRV-06 overheating (warning → critical within ~15 min).
- Vendors: CoolTech HVAC (crac, 4h SLA), VoltGuard Power (ups/pdu, 8h), ServerCare (server/rack, 24h) — demo address delivered@resend.dev (Resend test inbox) until real ones are entered.
- 6 resolved historical incidents (#1-#6) with completed work orders; preventive work orders for each CRAC (every 6 mo) and UPS (every 3 mo).

## Frontend (Vite React TS)
Routes: /sign-in, /sign-up, / (dashboard), /facility, /equipment/:id, /incidents (?tab=alerts), /incidents/:id (tabs overview/work/vendor/timeline), /work-orders, /maintenance, /vendors, /reports, /admin.
Facility switcher (localStorage) scopes facility/incidents/work-order views. Assistant drawer + notification bell in header.

## Added features (iteration 2)
- **Manuals & SOPs** (/knowledge, routers/extras.py, lib/kb.py): staff upload PDF/.docx (≤20 MB) → stored in Emergent Object Storage (`datasentience/manuals/<uuid>.<ext>`), text extracted per PDF page / per DOCX heading section, chunked into `kb_chunks` (Mongo text index). GET /kb/search returns passages with document title + location (p. N / § N · heading). Managers/admins soft-delete (is_deleted). Assistant: questions with manual/sop/procedure/steps/"how to" → KB passages first; unknown questions fall back to KB passages; no AI writing (user chose "matching passages only").
- **On-call alert emails** (lib/notify.py): admin picks on-call managers/admins (Admin → On-call, `settings._id=oncall`). One email per event to all on-call (deduped by key in `alert_emails`): critical incident opened/escalated, critical approval waiting (P1 recommendations created; operator-created P1 work order), vendor SLA overdue (checked ~every minute in sim loop). Log visible in Admin → On-call.
- **What-If Simulator** (/what-if, managers/admins, lib/whatif.py): load %, airflow %, CRAC units offline, ramp minutes → projected readings per equipment, ranked by minutes to critical (linear ramp). Read-only, no live changes.
- Test fixtures: /app/tests/fixtures/crac_service_manual.pdf (3 pages: fan belt on p. 2), ups_battery_sop.docx (3 sections).
