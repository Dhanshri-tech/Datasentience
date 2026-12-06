# DataSentience Code Documentation

## 1. Purpose

DataSentience is a Phase 1 data-center operations platform. It uses **synthetic telemetry** to demonstrate how a facilities team can monitor equipment, detect operating problems, investigate incidents, approve corrective work, coordinate vendors, and preserve an operational audit trail.

The system is intentionally rule-based in this release:

- Telemetry, detection, root-cause ranking, recommendations, forecasting, and What-If results are calculated from deterministic rules and synthetic inputs.
- The Operations Assistant does not generate answers with an LLM. It answers supported operational questions from application data and returns matching passages for manuals/SOPs.
- External actions such as vendor email remain human-approved.

The living product specification is in [`memory/SPEC.md`](memory/SPEC.md).

---

## 2. Architecture at a Glance

```text
React 19 + TypeScript frontend
        │
        │ relative requests to /api
        ▼
Vite development proxy / single-origin deployment
        │
        ▼
FastAPI application
  ├─ Clerk authentication and role checks
  ├─ Operational API routers
  ├─ Synthetic simulation and detection loop
  ├─ Managed email sender
  └─ Managed object storage adapter
        │
        ▼
MongoDB (Motor async client)
```

### Runtime components

| Component | Location | Responsibility |
| --- | --- | --- |
| Backend API | `backend/` | FastAPI endpoints, authorization, simulator, business rules, persistence |
| Frontend | `frontend/` | React operational console, authenticated screens, charts and workflows |
| Database | MongoDB | Equipment, telemetry, incidents, work orders, users, documents, audit data |
| Authentication | Clerk | Email/password sign-in and authenticated user identity |
| Email | `backend/emailer.py` | Managed vendor and critical-notification email delivery |
| Object storage | `backend/storage.py` | Manual/SOP document storage and retrieval |

All application endpoints are exposed under `/api`. The frontend always calls them through the typed helpers in `frontend/src/lib/api.ts`; it does not target the backend host directly.

---

## 3. Repository Layout

```text
backend/
  server.py                 FastAPI app, startup/shutdown lifecycle, router composition
  clerk_auth.py             Clerk configuration and token verification endpoints
  emailer.py                Managed email delivery wrapper
  storage.py                Managed object-storage wrapper
  models/schemas.py         Pydantic request models
  routers/
    ops.py                  Users, facilities, equipment, thresholds, faults, audit log
    incidents.py            Alerts, incidents, recommendations, vendor email workflow
    work.py                 Work orders, vendors, notifications, reports, assistant
    extras.py               Knowledge base, on-call list, critical-email log, What-If API
  lib/
    auth.py                 Role resolution and FastAPI authorization dependencies
    db.py                   Shared Motor database client and index setup
    catalog.py              Equipment metric, threshold, profile, and fault metadata
    engine.py               Simulator, detection, incident analysis, forecasts, scoring
    kb.py                   PDF/DOCX extraction, chunking, and passage search
    notify.py               On-call notification generation and deduplication
    seed_data.py            Demo facilities, equipment, vendors, faults, history
    whatif.py               Read-only scenario calculation
    util.py                 IDs, timestamps, sequencing, audit and timeline helpers

frontend/src/
  App.tsx                   Route table and role gates
  components/               App shell, facility context, assistant, charts, shared UI
  pages/                    One screen per operational area
  lib/api.ts                Typed authenticated fetch/upload/download boundary
  lib/types.ts              TypeScript response interfaces matching backend responses
  lib/format.ts             Formatting and role-capability helpers

memory/
  SPEC.md                   Living product and behavior specification
  test_credentials.md       Internal test-account reference; do not expose externally
```

---

## 4. Application Lifecycle

`backend/server.py` is the backend composition root.

On startup, the FastAPI lifespan handler:

1. Creates or verifies database indexes through `lib.db.ensure_indexes()`.
2. Migrates retired user roles if required.
3. Seeds demo data only when the database has no facilities.
4. Starts the asynchronous simulation loop in `lib.engine.sim_loop()`.

On shutdown, the simulation task is cancelled and the shared Mongo client is closed.

The simulation ticks every 15 seconds. Each tick writes synthetic equipment and facility readings, updates equipment health/risk, runs alert detection, and checks vendor SLA deadlines approximately once per minute.

---

## 5. Authentication and Authorization

### Sign-in

Clerk owns user authentication. The frontend registers its Clerk session-token getter in `frontend/src/lib/api.ts`; the API layer then attaches a bearer token to authenticated requests.

When a person first accesses the application, `lib.auth.current_member()` creates or completes their `users` document. The configured `ADMIN_EMAIL` becomes an administrator after a verified first sign-in. Other users start as operators.

### Roles

| Role | Main capabilities |
| --- | --- |
| **Administrator** | Full system access; users/roles, facilities, equipment, dependencies, thresholds, faults, vendors, audit log, on-call list |
| **Facility Manager** | Operational dashboards and incidents; critical approvals; vendor email sending; reports; What-If simulation |
| **Operator / Engineer** | Dashboards/incidents; non-critical recommendation approvals; work-order creation; vendor-email drafting; incident resolution |
| **Technician** | Assigned work orders, maintenance, and equipment context; can update assigned work status, cost, and notes |

Authorization is enforced in the backend with `require_role(...)` dependencies in `backend/lib/auth.py`. The React route gates improve usability, but they are not the security boundary.

---

## 6. Main Operational Flow

```text
Synthetic readings
  → threshold/outlier detection
  → alerts
  → incident grouping/opening
  → root-cause ranking
  → recommendations
  → human approval
  → work order and/or vendor email
  → vendor response / work completion
  → incident resolution and timeline
```

### Simulation and detection

`backend/lib/engine.py` owns the operational engine.

- Equipment baselines and supported metrics come from `lib/catalog.py`.
- Planned faults alter readings over time, for example fan degradation, battery wear, overheating, or PDU overload.
- Detection evaluates configured warning/critical thresholds and statistical z-score outliers.
- Open alerts are deduplicated by equipment and metric, automatically clear when normal, and can escalate from warning to critical.
- Related alerts join a nearby unresolved incident through equipment dependency traversal; a new critical alert automatically opens an incident when no related incident exists.

### Explainable analysis

When an incident opens or changes, `analyze()` ranks rule-based causes over its dependency scope. Each cause includes evidence comparing current readings with normal values, a confidence percentage, and analysis steps saved to the incident timeline.

Recommendations are generated from the highest-ranked cause. If analysis changes before a decision, earlier pending recommendations are marked `superseded` rather than deleted.

### Health, risk, and PUE

- Equipment health combines the weakest metric score (60%) and the average metric score (40%).
- Facility health combines cooling (40%), power (35%), and environment (25%), then subtracts active alert penalties.
- PUE is calculated as total facility power divided by IT power.

All readings and scores in the MVP are synthetic demo data.

---

## 7. Data Model

MongoDB documents use application-generated string IDs rather than MongoDB `ObjectId` values. The most important collections are:

| Collection | Purpose |
| --- | --- |
| `users` | Clerk-linked profile, app role, notification seen state |
| `facilities` | Facility codes, names, locations, baseline power data |
| `equipment` | Asset identity, type, dependencies, baseline, latest state, health and risk |
| `readings` | Time-stamped synthetic equipment telemetry (short-lived operational history) |
| `facility_readings` | Facility power and PUE readings/history |
| `thresholds` | Per-equipment-type warning and critical limits |
| `faults` | Active/planned synthetic fault injections |
| `alerts` | Threshold and anomaly alerts, acknowledgement and incident relation |
| `incidents` | Grouped issue lifecycle, analysis, causes, resolution |
| `recommendations` | Explainable corrective actions and approval state |
| `work_orders` | Corrective and preventive jobs, approvals, assignees, costs and notes |
| `vendors` | Service provider contact, scope, and SLA settings |
| `vendor_emails` | Draft/sent/replied vendor correspondence and provider delivery ID |
| `timeline` | Immutable-looking incident activity stream used for replay |
| `audit_log` | Administrative and material operational action history |
| `kb_documents` / `kb_chunks` | Manual metadata and searchable text passages |
| `settings` | Admin-managed on-call configuration |
| `alert_emails` | Deduplicated critical-notification delivery log |

The existing demo seed contains facilities **DC-A** and **DC-B**, including CRAC units, UPS units, PDUs, racks, and servers with dependency links.

---

## 8. API Reference

All endpoints below are prefixed with `/api`. Endpoints requiring sign-in use the caller's Clerk bearer token.

### Identity, metadata, and administration (`routers/ops.py`)

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/me` | Signed in | Current user and app role |
| GET | `/meta` | Signed in | Metrics, equipment types, fault labels, role metadata |
| GET | `/users` | Admin | List users and assignable roles |
| PATCH | `/users/{user_id}/role` | Admin | Change an application role |
| GET | `/technicians` | Staff | Technician assignment choices |
| GET/POST | `/facilities` | Signed in/Admin | List or create facilities |
| PUT | `/facilities/{facility_id}` | Admin | Update a facility |
| GET | `/dashboard` | Staff | Cross-facility dashboard summary |
| GET | `/facilities/{facility_id}/overview` | Staff | Facility equipment, alerts, maintenance and power trend |
| GET | `/facilities/{facility_id}/environment` | Staff | Recent aggregate rack temperature/humidity series |
| GET/POST | `/equipment` | Signed in/Admin | List or create equipment |
| GET/PUT | `/equipment/{equipment_id}` | Signed in/Admin | Equipment detail or update |
| GET | `/equipment/{equipment_id}/readings` | Signed in | Recent telemetry readings |
| GET | `/thresholds` | Staff | List detection limits |
| PUT | `/thresholds/{threshold_id}` | Admin | Update threshold limits |
| GET/POST | `/demo/faults` | Admin | List or inject a synthetic fault |
| GET | `/audit` | Admin | Material action audit log |

### Alerts, incidents, recommendations, and vendor correspondence (`routers/incidents.py`)

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/alerts` | Staff | List active or historical alerts |
| POST | `/alerts/{alert_id}/acknowledge` | Staff | Acknowledge an alert |
| POST | `/alerts/{alert_id}/incident` | Staff | Open/group an incident from an alert |
| GET | `/incidents` | Staff | List incidents, optionally by facility/status |
| GET | `/incidents/{incident_id}` | Staff | Full incident workspace data |
| GET | `/incidents/{incident_id}/timeline` | Staff | Ordered operational timeline |
| POST | `/incidents/{incident_id}/status` | Staff | Set open or investigating status |
| POST | `/incidents/{incident_id}/resolve` | Staff | Resolve and confirm/correct root cause |
| POST | `/recommendations/{recommendation_id}/decide` | Staff / manager for P1 | Approve or reject a recommendation |
| POST | `/incidents/{incident_id}/emails` | Staff | Draft a vendor service email |
| PUT | `/emails/{email_id}` | Staff | Edit an unsent vendor-email draft |
| POST | `/emails/{email_id}/send` | Manager/Admin | Send vendor email and begin SLA tracking |
| POST | `/emails/{email_id}/reply` | Staff | Log a vendor reply and return to investigation |

### Work execution, reports, and assistant (`routers/work.py`)

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET/POST | `/work-orders` | Signed in/Staff | List work orders or create one |
| POST | `/work-orders/{work_order_id}/approve` | Manager/Admin | Approve a critical pending work order |
| PATCH | `/work-orders/{work_order_id}` | Assigned tech or staff | Update status, cost, notes, and schedule as permitted |
| GET/POST | `/vendors` | Staff/Admin | List or create vendors |
| PUT | `/vendors/{vendor_id}` | Admin | Update a vendor |
| GET | `/notifications` | Signed in | In-app alerts, approvals, SLA and maintenance notifications |
| POST | `/notifications/seen` | Signed in | Mark current notifications seen |
| GET | `/reports/incidents` | Manager/Admin | Incident-report data |
| GET | `/reports/work-orders` | Manager/Admin | Work-order report data |
| GET | `/reports/pue` | Manager/Admin | Daily PUE report data |
| POST | `/assistant` | Staff | Rule-based operations-assistant query |

### Knowledge base, on-call notifications, and What-If (`routers/extras.py`)

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/kb/documents` | Staff | Upload a PDF or DOCX manual/SOP (20 MB max) |
| GET | `/kb/documents` | Staff | List active knowledge-base documents |
| GET | `/kb/documents/{document_id}/file` | Staff | Authenticated manual download/view |
| DELETE | `/kb/documents/{document_id}` | Manager/Admin | Soft-delete a manual and its passages |
| GET | `/kb/search` | Staff | Return cited matching passages |
| GET/PUT | `/oncall` | Admin | Get or update on-call admin/manager recipients |
| GET | `/alert-emails` | Admin | Critical-email delivery log |
| POST | `/what-if` | Manager/Admin | Run read-only load/airflow/CRAC scenario simulation |

### Request validation

Request body models live in `backend/models/schemas.py`. FastAPI validates the inputs before handlers run, including equipment types, priority, role-sensitive actions, text limits, upload constraints, and What-If boundaries.

Frontend response interfaces live in `frontend/src/lib/types.ts`. These are hand-written mirrors of the backend response shapes and must be updated in the same change as backend contract changes.

---

## 9. Knowledge Base

The Knowledge Base is designed for grounded operational lookup, not generated advice.

1. Staff upload PDF or DOCX files on `/knowledge`.
2. `routers/extras.py` validates the extension, size, readability, and text layer.
3. The original file is stored through `storage.py`.
4. `lib/kb.py` extracts text by PDF page or DOCX section, then stores searchable passages in `kb_chunks`.
5. Search returns passages with document title and a page/section location citation.
6. The assistant prioritizes manual/SOP/procedure questions for knowledge-base search and labels the result as matching passages rather than a generated answer.

Documents are soft-deleted (`is_deleted`) so that application records are not silently destroyed.

---

## 10. Critical Email Notifications

Admins configure on-call recipients in **Admin → On-call**. Eligible recipients are managers and administrators.

`lib/notify.py` sends and records one notification per event key for:

- a critical incident opening or escalation;
- a critical recommendation or work-order approval waiting;
- a vendor SLA becoming overdue.

Notifications run asynchronously from the operational engine and write delivery state to `alert_emails`. The Admin page exposes this delivery log. Demo vendor addresses use the provider's accepted test address until a real vendor directory is configured.

---

## 11. What-If Simulator

The What-If Simulator is a read-only planning tool available to managers and administrators.

Inputs:

- facility;
- load change percentage;
- airflow change percentage;
- CRAC units to treat as offline;
- ramp duration in minutes.

`lib/whatif.py` projects affected equipment metrics, health, and status. It returns a ranked list of likely failures, their triggering metric, and minutes to critical threshold. It never changes live readings, faults, alerts, or work orders.

---

## 12. Frontend Guide

### Routing

`frontend/src/App.tsx` defines all routes. Authenticated pages render inside `AppShell`; signed-out visitors are redirected to `/sign-in`.

| Route | Screen |
| --- | --- |
| `/` | Dashboard |
| `/facility` | Facility overview |
| `/equipment/:id` | Equipment detail, telemetry and forecast |
| `/incidents` | Alerts and incident list |
| `/incidents/:id` | Incident workspace and timeline |
| `/work-orders` | Work-order management |
| `/maintenance` | Maintenance schedule |
| `/vendors` | Vendor directory |
| `/knowledge` | Manuals and SOPs |
| `/what-if` | Scenario simulator |
| `/reports` | Exportable operational reports |
| `/admin` | Administrative controls |

### Data fetching

- `src/lib/api.ts` centralizes JSON requests, uploads, downloads, bearer headers, and API error parsing.
- Pages use TanStack Query for server data and mutations.
- After a mutation, affected query keys should be invalidated rather than manually refetched in component effects.
- `src/lib/types.ts` is the frontend API contract catalogue.

### Shared UI

Key reusable pieces include:

- `AppShell.tsx`: navigation, authenticated layout, facility context, assistant and notifications;
- `FacilityContext.tsx`: selected facility state and current-user query;
- `AssistantDrawer.tsx`: rule-based operations-assistant interface;
- `NotificationBell.tsx`: in-app notification entry point;
- `WorkOrderDialog.tsx`: create/edit work-order interface;
- `charts.tsx`: dashboard, facility, and equipment chart rendering;
- `ds.tsx`: DataSentience display primitives.

---

## 13. Operational and Security Notes

- Never hardcode backend hosts in the frontend. Use the `/api` helper boundary.
- Do not expose `memory/test_credentials.md` to end users or include its values in documentation, tickets, or summaries.
- Configuration and managed integration credentials are environment-managed; do not commit or print them.
- User-facing authorization must always be backed by `require_role(...)` on the API.
- Sensitive records such as manuals and recommendations use soft-state changes where appropriate rather than broad destructive operations.
- Vendor emails require a human manager or administrator send action. The app records the provider delivery ID when available.
- The system currently simulates operational telemetry. It should not be used as a substitute for a production sensor/SCADA integration.

---

## 14. Local Development and Verification

The pod runs the frontend, backend, and MongoDB under Supervisor. Normal code changes hot-reload through Vite and Uvicorn.

For frontend type checking:

```bash
cd /app/frontend && yarn typecheck
```

For backend import verification:

```bash
cd /app/backend && python -c 'import server'
```

For the application test suites:

```bash
cd /app/backend && pytest
```

Use the public preview URL for end-to-end browser verification because that covers the real proxy and ingress route. The backend also runs locally on port 8001 for targeted API diagnosis.

---

## 15. Extension Guidelines

When extending DataSentience:

1. Add Pydantic request/response models before adding a route contract.
2. Register all API endpoints on the composed `/api` router.
3. Add the corresponding TypeScript interface in `frontend/src/lib/types.ts` during the same change.
4. Route frontend calls through `src/lib/api.ts` and TanStack Query.
5. Put new backend domain behavior in a focused router or `lib/` module, not in `server.py`.
6. Preserve auditability for approvals, vendor interactions, alerting, and administrative actions.
7. Keep synthetic/demo behavior clearly labeled until a real telemetry integration is intentionally introduced.
