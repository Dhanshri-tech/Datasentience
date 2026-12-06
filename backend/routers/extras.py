import uuid

import requests
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from starlette.concurrency import run_in_threadpool

from lib import kb, whatif
from lib.auth import APPROVERS, IN_ENV, STAFF, require_role
from lib.db import db
from lib.util import audit, iso, new_id
from models.schemas import OnCallIn, WhatIfIn
from storage import APP_NAME, get_object, put_object

router = APIRouter()
P = {"_id": 0}
staff = require_role(*STAFF)
MAX_BYTES = 20 * 1024 * 1024
MIME = {"pdf": "application/pdf", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}


def _storage_error(e: Exception) -> HTTPException:
    code = getattr(getattr(e, "response", None), "status_code", None)
    msg = {402: "File storage is paused (out of credits). Try again in a few minutes.",
           403: "File storage is turned off for this account.",
           439: "File storage quota reached."}.get(code, "File storage is unavailable right now. Please try again.")
    return HTTPException(503, msg)


# ---------- knowledge base ----------
@router.post("/kb/documents")
async def upload_document(file: UploadFile = File(...), title: str = Form(""), equipment_type: str = Form(""),
                          member: dict = Depends(staff)):
    name = file.filename or "document"
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in MIME:
        raise HTTPException(400, "Only PDF and Word (.docx) files are supported")
    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "File is too large (max 20 MB)")
    try:
        parts = await run_in_threadpool(kb.extract_pdf if ext == "pdf" else kb.extract_docx, data)
    except Exception:
        raise HTTPException(400, "Could not read this file. Is it a valid, unencrypted PDF or .docx?")
    passages = kb.chunk(parts)
    if not passages:
        raise HTTPException(400, "No readable text found (scanned PDFs without a text layer are not supported yet)")
    path = f"{APP_NAME}/manuals/{uuid.uuid4()}.{ext}"
    try:
        stored = await run_in_threadpool(put_object, path, data, MIME[ext])
    except (requests.RequestException, RuntimeError) as e:
        raise _storage_error(e)
    doc = {"id": new_id(), "title": (title.strip() or name.rsplit(".", 1)[0])[:200], "original_filename": name,
           "content_type": MIME[ext], "storage_path": stored["path"], "size": stored.get("size", len(data)),
           "equipment_type": equipment_type if equipment_type in ("rack", "server", "crac", "ups", "pdu") else None,
           "pages": len(parts), "passages": len(passages), "uploaded_by": member.get("name") or member.get("email"),
           "uploaded_by_id": member["user_id"], "created_at": iso(), "is_deleted": False}
    await db.kb_documents.insert_one(dict(doc))
    await db.kb_chunks.insert_many([{"id": new_id(), "doc_id": doc["id"], "title": doc["title"], "location": loc, "text": text,
                                     "equipment_type": doc["equipment_type"], "is_deleted": False} for loc, text in passages])
    await audit(member, "manual_uploaded", doc["title"], f"{len(passages)} passages")
    return doc


@router.get("/kb/documents")
async def list_documents(_: dict = Depends(staff)):
    return await db.kb_documents.find({"is_deleted": False}, P).sort("created_at", -1).to_list(500)


@router.get("/kb/documents/{doc_id}/file")
async def download_document(doc_id: str, _: dict = Depends(staff)):
    doc = await db.kb_documents.find_one({"id": doc_id, "is_deleted": False}, P)
    if not doc:
        raise HTTPException(404, "Document not found")
    try:
        data, _ct = await run_in_threadpool(get_object, doc["storage_path"])
    except (requests.RequestException, RuntimeError) as e:
        raise _storage_error(e)
    return Response(content=data, media_type=doc["content_type"],
                    headers={"Content-Disposition": f'inline; filename="{doc["original_filename"]}"'})


@router.delete("/kb/documents/{doc_id}")
async def remove_document(doc_id: str, member: dict = Depends(require_role(*APPROVERS))):
    doc = await db.kb_documents.find_one({"id": doc_id, "is_deleted": False}, P)
    if not doc:
        raise HTTPException(404, "Document not found")
    await db.kb_documents.update_one({"id": doc_id}, {"$set": {"is_deleted": True, "deleted_at": iso()}})
    await db.kb_chunks.update_many({"doc_id": doc_id}, {"$set": {"is_deleted": True}})
    await audit(member, "manual_removed", doc["title"])
    return {"ok": True}


@router.get("/kb/search")
async def search_kb(q: str, equipment_type: str | None = None, _: dict = Depends(staff)):
    if len(q.strip()) < 2:
        return []
    return await kb.search(q, limit=8, equipment_type=equipment_type)


# ---------- on-call list & email log ----------
@router.get("/oncall")
async def get_oncall(_: dict = Depends(require_role("admin"))):
    cfg = await db.settings.find_one({"_id": "oncall"}) or {}
    eligible = await db.users.find({"role": {"$in": ["admin", "manager"]}, **IN_ENV}, P).to_list(500)
    return {"user_ids": cfg.get("user_ids", []),
            "eligible": [{"user_id": u["user_id"], "name": u.get("name") or u.get("email", ""), "email": u.get("email", ""),
                          "role": u["role"]} for u in eligible]}


@router.put("/oncall")
async def set_oncall(body: OnCallIn, admin: dict = Depends(require_role("admin"))):
    valid = {u["user_id"] async for u in db.users.find({"user_id": {"$in": body.user_ids}, "role": {"$in": ["admin", "manager"]}})}
    ids = [i for i in body.user_ids if i in valid]
    await db.settings.update_one({"_id": "oncall"}, {"$set": {"user_ids": ids, "updated_at": iso()}}, upsert=True)
    await audit(admin, "oncall_updated", "on-call list", f"{len(ids)} recipient(s)")
    return {"user_ids": ids}


@router.get("/alert-emails")
async def alert_email_log(_: dict = Depends(require_role("admin"))):
    return await db.alert_emails.find({}, P).sort("ts", -1).limit(100).to_list(100)


# ---------- what-if simulator ----------
@router.post("/what-if")
async def what_if(body: WhatIfIn, _: dict = Depends(require_role(*APPROVERS))):
    eqs = await db.equipment.find({"facility_id": body.facility_id}, P).to_list(1000)
    if not eqs:
        raise HTTPException(404, "Facility not found")
    ids = {e["id"] for e in eqs}
    offline = [x for x in body.offline_crac_ids if x in ids]
    return await whatif.run(eqs, body.load_pct, body.airflow_pct, offline, body.ramp_minutes)
