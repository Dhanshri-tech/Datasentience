# DataSentience — Data-Center Operations Platform (Phase 1 MVP)

A web platform for data-center teams that watches equipment health, flags problems, explains their likely cause, and guides the fix from start to finish: recommendation → approval → work order → vendor email.
Every action that leaves the system or changes work needs a person to approve it. The AI parts are rule-based for now.

## Who it's for
- **Administrator**: manages users and roles, facilities, equipment, vendors and alert thresholds.
- **Facility Manager**: watches the dashboards, approves recommendations and critical work orders, sends vendor emails.
- **Operator / Engineer**: monitors alerts, investigates incidents, follows recommendations, drafts vendor emails.
- **Technician**: sees the work orders assigned to them and updates their status.

## Core features and experience (Phase 1)
- **Sign-in and roles**: email and password login. dhanshri.official25@gmail.com is the Administrator. Everyone else starts as Operator, and an admin can change their role. Each role only sees the pages and actions it is allowed to use.
- **Demo data that keeps moving**: one organisation with two demo data centers (DC-A and DC-B), each with racks, servers, cooling units (CRAC), UPS and PDUs. A simulator keeps generating temperature, humidity, power, fan speed and load readings. Some of those readings include planned faults (overheating, fan slowdown, battery wear).
- **Unified dashboard**: facility health score (0–100) with cooling, power and environment sub-scores, PUE, uptime, open alerts by severity, top at-risk equipment and a side-by-side comparison of the facilities. Clicking a sub-score shows how it was calculated.
- **Facility view**: live charts, an equipment list with OK/Warning/Critical status, current alerts, and upcoming maintenance.
- **Equipment pages**: health score, risk level, recent readings chart, a simple trend forecast with time-to-threshold, the equipment it depends on (e.g. rack → CRAC, UPS), and its maintenance history.
- **Detection**: thresholds and statistical outlier checks on each reading stream create alerts. Related alerts on the same or dependent equipment are grouped into one incident, and that incident opens automatically for high severity.
- **Explainable root cause**: rule-based analysis ranks likely causes with a confidence %. It shows the evidence (which reading moved most from normal, related upstream equipment) and lists other possible causes with lower confidence.
- **Recommendations and approval**: each incident gets suggested actions with priority and effort. Managers and operators approve or reject them, and a rejection needs a reason. An approved action can become a work order.
- **Work orders and maintenance planner**: create, assign (to a technician or a vendor), schedule and close work orders, with cost tracking. A calendar shows reactive and preventive tasks, and preventive tasks can repeat (e.g. every 6 months).
- **Vendor directory and vendor emails**: vendors are listed with their contacts and the equipment they service. For an approved incident the app drafts an email from a fixed template with the equipment, symptoms, root cause and requested action. The operator edits it, and on approval it is really sent to the vendor's directory address. The incident records it as sent, with an SLA due time. A vendor reply is logged by hand, and an overdue SLA raises a notification.
- **Incident timeline / investigation replay**: a step-by-step view of detection, grouped alerts, each analysis step, approvals, vendor contact and resolution. Each step can be opened to see its evidence chart.
- **Operations assistant chat**: a chat panel on every page. It answers set questions from live data, e.g. "current PUE for DC-A", "highest-risk equipment", "explain incident #12", "suggest maintenance for CRAC-04". When it can't answer, it says so instead of guessing.
- **Notification center**: a bell with new critical alerts, pending approvals, overdue vendor SLAs and upcoming maintenance.
- **Basic reports**: incident summary, work-order history and PUE trend for a chosen date range, with CSV export.
- **Admin settings and audit log**: manage users and roles, facilities, equipment, dependencies, vendors and alert thresholds. Every approval, rejection, email sent and setting change is logged with the user and time.

## User flow
1. Sign in → dashboard showing health across DC-A and DC-B.
2. A critical alert appears → open the incident → see the readings chart, ranked root causes with evidence, and the recommendations.
3. Approve a recommendation → turn it into a work order assigned to a vendor.
4. Open the vendor tab → review and edit the drafted email → approve and send → the incident moves to "Waiting on Vendor".
5. Log the vendor's reply → finish the work order → resolve the incident and confirm or correct the root cause.
6. Replay the investigation on the timeline. Managers check reports, and admins check the audit log.

## UI/UX feel
A professional, dark enterprise control-room look, like a modern DCIM/CMMS tool. It uses dense but readable data panels, colour-coded severity, gauges for health scores, and live-updating charts. It has a side navigation, a facility switcher and a chat panel that is always available. It is built for desktop first and still works on tablet.

## Implementation phases
- **Phase 1 — MVP (built now)**: everything listed under Core features above, with rule-based detection, root cause, recommendations, assistant and email drafts.
- **Phase 2**: a real AI model for root-cause explanations, recommendations, email drafts and assistant answers. A knowledge base (upload manuals/SOPs, search with cited answers). Email alerts to staff for critical incidents and approval requests. Reports on a schedule, and PDF export.
- **Phase 3**: what-if simulation (e.g. +20% load, −15% airflow), deeper energy and carbon analytics with forecasts, an interactive dependency-map diagram, a learning loop from operator feedback with accuracy metrics, AI/system monitoring dashboards, automatic tracking of vendor email replies, and connecting real sensors / bulk CSV import.

## Assumptions
- All readings are synthetic demo data, and the app labels them as such. No real sensors are connected in Phase 1.
- One organisation with two demo facilities. More facilities can be added by an admin.
- "AI" in Phase 1 means rules, statistics and templates, not a language model, so text is consistent but fixed in style. The assistant only answers the question types it knows.
- The demo faults are built in, so the root-cause analysis can be checked against them.
- Vendor emails go only to addresses stored in the vendor directory. They are sent from Emergent's shared sender address under the name "DataSentience", with replies directed to the sending user's email. Demo vendors use test addresses until real ones are entered.
- Vendor replies are logged by hand in Phase 1. Nothing is read from an inbox.
- New users sign up themselves and get the Operator role. A Technician sees only the work orders assigned to them, and vendors do not log in.
- Only Facility Managers and Administrators can approve critical work orders and send vendor emails. Operators can draft emails and approve non-critical recommendations.
- Health scores use a simple weighted formula of alert count/severity and equipment status. The thresholds have sensible defaults that admins can change.
- PUE = total facility power ÷ IT power, calculated from the simulated meters.
- Currency for maintenance costs is USD, and times are shown in the viewer's local time zone.
