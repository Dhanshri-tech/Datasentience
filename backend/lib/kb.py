"""Manuals & SOPs knowledge base: text extraction (PDF pages, DOCX sections), passage chunks, cited search."""

import io
import re
import zipfile
from html import unescape

from pypdf import PdfReader

from lib.db import db

CHUNK = 900  # characters per passage


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def extract_pdf(data: bytes) -> list[tuple[str, str]]:
    """[(location label, text)] one entry per page."""
    reader = PdfReader(io.BytesIO(data))
    return [(f"p. {i + 1}", _clean(page.extract_text() or "")) for i, page in enumerate(reader.pages)]


def extract_docx(data: bytes) -> list[tuple[str, str]]:
    """DOCX has no fixed pages: split into sections at headings, labelled by heading text."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        xml = z.read("word/document.xml").decode("utf-8", "ignore")
    sections: list[tuple[str, str]] = []
    label, buf = "Introduction", []
    for para in re.findall(r"<w:p[ >].*?</w:p>", xml, flags=re.S):
        text = _clean(unescape("".join(re.findall(r"<w:t[^>]*>(.*?)</w:t>", para, flags=re.S))))
        if not text:
            continue
        if re.search(r'<w:pStyle w:val="(Heading|Title)', para):
            if buf:
                sections.append((label, " ".join(buf)))
            label, buf = text[:80], []
        else:
            buf.append(text)
    if buf:
        sections.append((label, " ".join(buf)))
    return [(f"§ {i + 1} · {lbl}", txt) for i, (lbl, txt) in enumerate(sections)]


def chunk(parts: list[tuple[str, str]]) -> list[tuple[str, str]]:
    out = []
    for loc, text in parts:
        sentences = re.split(r"(?<=[.!?])\s+", text)
        buf = ""
        for s in sentences:
            if len(buf) + len(s) > CHUNK and buf:
                out.append((loc, buf.strip()))
                buf = ""
            buf += s + " "
        if buf.strip():
            out.append((loc, buf.strip()))
    return out


def _snippet(text: str, terms: list[str], width: int = 320) -> str:
    low = text.lower()
    pos = min([p for p in (low.find(t) for t in terms) if p >= 0] or [0])
    start = max(0, pos - width // 3)
    snip = text[start:start + width]
    return ("…" if start else "") + snip + ("…" if start + width < len(text) else "")


async def search(query: str, limit: int = 5, equipment_type: str | None = None) -> list[dict]:
    q: dict = {"$text": {"$search": query}, "is_deleted": False}
    if equipment_type:
        q["equipment_type"] = {"$in": [equipment_type, None, ""]}
    rows = await db.kb_chunks.find(q, {"_id": 0, "score": {"$meta": "textScore"}}).sort(
        [("score", {"$meta": "textScore"})]).limit(limit).to_list(limit)
    terms = [t for t in re.findall(r"[a-z0-9]+", query.lower()) if len(t) > 2]
    return [{"doc_id": r["doc_id"], "title": r["title"], "location": r["location"], "score": round(r["score"], 2),
             "snippet": _snippet(r["text"], terms)} for r in rows]
