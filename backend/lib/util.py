import uuid
from datetime import datetime, timedelta, timezone

from pymongo import ReturnDocument

from lib.db import db


def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime | None = None) -> str:
    return (dt or now()).astimezone(timezone.utc).isoformat()


def parse(s: str) -> datetime:
    dt = datetime.fromisoformat(s)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def ago(**kw) -> str:
    return iso(now() - timedelta(**kw))


def new_id() -> str:
    return str(uuid.uuid4())


async def next_seq(name: str) -> int:
    doc = await db.counters.find_one_and_update({"_id": name}, {"$inc": {"seq": 1}}, upsert=True,
                                                return_document=ReturnDocument.AFTER)
    return doc["seq"]


async def audit(member: dict | None, action: str, target: str, detail: str = "") -> None:
    await db.audit_log.insert_one({
        "id": new_id(), "ts": iso(), "action": action, "target": target, "detail": detail,
        "user_id": member["user_id"] if member else "system",
        "user_name": (member.get("name") or member.get("email")) if member else "System",
    })


async def timeline(incident_id: str, kind: str, title: str, detail: str = "", data: dict | None = None,
                   ts: str | None = None) -> None:
    await db.timeline.insert_one({"id": new_id(), "incident_id": incident_id, "ts": ts or iso(), "kind": kind,
                                  "title": title, "detail": detail, "data": data or {}})
