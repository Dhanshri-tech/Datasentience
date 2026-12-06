"""On-call email notifications: critical incident opened, critical approval waiting, vendor SLA overdue.
One email per event (deduped by key) to everyone on the admin-managed on-call list."""

import asyncio
import logging
import os
from html import escape

from emailer import send_email
from lib.db import db
from lib.util import iso, new_id

logger = logging.getLogger("notify")
_tasks: set = set()


def fire(coro) -> None:
    """Run in the background so detection and API calls never wait on email."""
    t = asyncio.create_task(coro)
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)


async def oncall_recipients() -> list[dict]:
    cfg = await db.settings.find_one({"_id": "oncall"}) or {}
    ids = cfg.get("user_ids", [])
    if not ids:
        return []
    return await db.users.find({"user_id": {"$in": ids}, "role": {"$in": ["admin", "manager"]}, "email": {"$nin": [None, ""]}},
                               {"_id": 0, "email": 1, "name": 1}).to_list(100)


def _html(heading: str, lines: list[str], link_path: str | None) -> str:
    base = (os.environ.get("APP_URL") or "").rstrip("/")
    rows = "".join(f'<p style="margin:0 0 8px 0">{escape(line)}</p>' for line in lines)
    button = (f'<p style="margin:20px 0"><a href="{escape(base + link_path)}" style="background:#0EA5E9;color:#ffffff;'
              'padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">Open in DataSentience</a></p>'
              if base.startswith("https://") and link_path else "")
    return ('<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px;'
            'font-family:Arial,sans-serif;font-size:14px;color:#111827">'
            f'<h2 style="margin:0 0 16px 0;font-size:18px">{escape(heading)}</h2>{rows}{button}'
            '<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0"/>'
            '<p style="font-size:12px;color:#6b7280;margin:0">You receive this because you are on the DataSentience on-call list. '
            'An administrator can change the list in Admin → On-call. Readings in this demo are synthetic.</p></td></tr></table>')


async def _send(key: str, kind: str, subject: str, heading: str, lines: list[str], link: str | None) -> None:
    if await db.alert_emails.find_one({"key": key}):
        return
    people = await oncall_recipients()
    doc = {"id": new_id(), "key": key, "kind": kind, "subject": subject, "ts": iso(),
           "recipients": [p["email"] for p in people], "status": "skipped" if not people else "pending", "error": None}
    try:
        await db.alert_emails.insert_one(dict(doc))
    except Exception:  # duplicate key: another task already handled this event
        return
    if not people:
        return
    try:
        pid = await send_email(to=doc["recipients"], subject=subject, html=_html(heading, lines, link), idempotency_key=key)
        await db.alert_emails.update_one({"id": doc["id"]}, {"$set": {"status": "sent", "provider_id": pid}})
    except Exception as e:  # never let an email failure break detection
        detail = getattr(e, "detail", str(e))
        logger.warning("on-call email failed: %s", detail)
        await db.alert_emails.update_one({"id": doc["id"]}, {"$set": {"status": "failed", "error": str(detail)[:200]}})


async def incident_opened(inc: dict) -> None:
    fac = await db.facilities.find_one({"id": inc["facility_id"]}, {"_id": 0}) or {}
    alerts = await db.alerts.find({"id": {"$in": inc["alert_ids"]}}, {"_id": 0, "message": 1}).to_list(10)
    fresh = await db.incidents.find_one({"id": inc["id"]}, {"_id": 0}) or inc
    cause = fresh["root_causes"][0] if fresh.get("root_causes") else None
    lines = [f"Facility: {fac.get('name', '')}", *[f"• {a['message']}" for a in alerts[:5]]]
    if cause:
        lines.append(f"Likely cause ({cause['confidence']}% confidence): {cause['label']}")
    await _send(f"incident-critical-{inc['id']}", "critical_incident", f"[Critical] Incident #{inc['number']} · {fresh['title']} ({fac.get('code', '')})",
                f"Critical incident #{inc['number']} opened", lines, f"/incidents/{inc['id']}")


async def approval_waiting(key: str, title: str, lines: list[str], link: str) -> None:
    await _send(f"approval-{key}", "critical_approval", f"[Approval needed] {title}", "A critical approval is waiting", lines, link)


async def check_sla() -> None:
    for inc in await db.incidents.find({"status": "waiting_vendor", "sla_due": {"$lt": iso()}}, {"_id": 0}).to_list(50):
        em = await db.vendor_emails.find_one({"incident_id": inc["id"], "status": "sent"}, {"_id": 0}, sort=[("sent_at", -1)])
        vendor = em["vendor_name"] if em else "the vendor"
        await _send(f"sla-{inc['id']}-{inc['sla_due']}", "sla_overdue", f"[SLA overdue] Incident #{inc['number']} · {vendor}",
                    "Vendor response is overdue", [f"Incident #{inc['number']}: {inc['title']}", f"Vendor: {vendor}",
                                                   f"SLA was due {inc['sla_due'][:16].replace('T', ' ')} UTC and no reply has been logged."],
                    f"/incidents/{inc['id']}")
