#!/usr/bin/env python3
"""Website 1.0 Studio — Zero-dependency local editor & preview server."""

from __future__ import annotations

import argparse
import base64
import binascii
from datetime import datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import struct
import subprocess
import sys
import threading
import time
from typing import Any
from urllib.parse import unquote, urlparse
import webbrowser

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "data"
SITE_JSON_PATH = DATA_DIR / "site.json"
NOTES_JSON_PATH = DATA_DIR / "notes.json"
UPLOADS_DIR = REPO_ROOT / "assets" / "uploads"

# Reuse shared frontmatter, collection, and index-builder logic in-process
sys.path.insert(0, str(REPO_ROOT / "scripts"))
import build_essays_index as indexer  # noqa: E402

SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$")
COLLECTION_ROUTE_RE = re.compile(r"^/api/(readings|essays|projects)(?:/(.*))?$")
DATA_URL_RE = re.compile(
    r"^data:([a-zA-Z0-9.+/-]+)(?:;[a-zA-Z0-9=._-]+)*;base64,([A-Za-z0-9+/=\s]+)$"
)
SAFE_LINK_RE = re.compile(
    r"^(https?://\S+|mailto:\S+|/\S*|\.{1,2}/\S*|[a-zA-Z0-9_\-./]+(\?[^#\s]*)?(#[^\s]*)?)$",
    re.IGNORECASE,
)
VALID_NOTE_TYPES = {"note", "link", "image"}
ALLOWED_UPLOAD_MIMES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
}
MAX_UPLOAD_BYTES = 8 * 1024 * 1024  # 8 MB
MAX_JSON_BODY_BYTES = 12 * 1024 * 1024  # Headroom for 8 MB base64 upload

WRITE_LOCK = threading.Lock()


class ApiError(Exception):
    def __init__(self, status: HTTPStatus, message: str, extra: dict[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.payload = {"error": message, **(extra or {})}


def ensure_within(base_dir: Path, target: Path) -> Path:
    resolved_base = base_dir.resolve()
    resolved_target = target.resolve()
    try:
        resolved_target.relative_to(resolved_base)
    except ValueError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Path escapes allowed directory") from exc
    return resolved_target


def validate_slug(slug: str) -> str:
    cleaned = slug.strip()
    if not SLUG_RE.match(cleaned):
        raise ApiError(
            HTTPStatus.BAD_REQUEST,
            "Invalid slug. Use letters, numbers, hyphens, or underscores only.",
        )
    return cleaned


def validate_date(raw_date: Any) -> str:
    try:
        return indexer.validate_date(raw_date)
    except ValueError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc


def validate_optional_link(raw_link: Any) -> str:
    if raw_link is None:
        return ""
    cleaned = str(raw_link).strip()
    if not cleaned:
        return ""
    if not SAFE_LINK_RE.match(cleaned) or cleaned.lower().startswith("javascript:"):
        raise ApiError(
            HTTPStatus.BAD_REQUEST,
            "Invalid link URL. Use an http(s):// URL or a safe relative path.",
        )
    return cleaned


def slugify_title(title: str, fallback: str = "item") -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug[:80].rstrip("-") or fallback


def yaml_scalar(value: str) -> str:
    """Format a safe YAML scalar compatible with build_essays_index.py & markdown.js."""
    s = value.replace("\r\n", "\n").replace("\r", "\n").replace("\n", " ").strip()
    if not s:
        return '""'
    needs_quotes = (
        s.lower() in {"true", "false", "null", "yes", "no", "on", "off", "~"}
        or s[0] in {"-", "?", ":", "[", "]", "{", "}", "#", "&", "*", "!", "|", ">", "'", '"', "%", "@", "`"}
        or ": " in s
        or " #" in s
        or '"' in s
        or "'" in s
        or s.endswith(":")
    )
    if needs_quotes:
        return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return s


def serialize_markdown_doc(
    *,
    title: str,
    date_str: str,
    summary: str,
    draft: bool,
    body: str,
    link: str = "",
    pinned: bool = False,
    reading_period: str = "",
    sources: list[str] | None = None,
) -> str:
    lines = ["---", f"title: {yaml_scalar(title)}", f"date: {date_str}"]
    if link.strip():
        lines.append(f"link: {yaml_scalar(link.strip())}")
    if pinned:
        lines.append("pinned: true")
    if reading_period.strip():
        lines.append(f"readingPeriod: {yaml_scalar(reading_period.strip())}")
    clean_sources = [s.strip() for s in (sources or []) if s.strip()]
    if clean_sources:
        lines.append("sources:")
        for src in clean_sources:
            lines.append(f"  - {yaml_scalar(src)}")
    if summary.strip():
        lines.append(f"summary: {yaml_scalar(summary.strip())}")
    if draft:
        lines.append("draft: true")
    lines.append("---")

    clean_body = body.replace("\r\n", "\n").replace("\r", "\n").lstrip("\n").rstrip()
    return "\n".join(lines) + (f"\n\n{clean_body}\n" if clean_body else "\n")


def parse_collection_payload(
    payload: Any, *, include_link: bool, include_reading_meta: bool, label: str
) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{label} payload must be a JSON object.")
    title = str(payload.get("title") or "").strip()
    if not title:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Title is required and cannot be empty.")
    reading_period = ""
    sources: list[str] = []
    if include_reading_meta:
        reading_period = str(payload.get("readingPeriod") or "").strip()
        raw_sources = payload.get("sources")
        if isinstance(raw_sources, list):
            sources = [str(s).strip() for s in raw_sources if str(s).strip()]
        elif isinstance(raw_sources, str):
            sources = [line.strip() for line in raw_sources.splitlines() if line.strip()]
    return {
        "title": title,
        "date_str": validate_date(payload.get("date")),
        "link": validate_optional_link(payload.get("link")) if include_link else "",
        "pinned": bool(payload.get("pinned", False)) if include_link else False,
        "reading_period": reading_period,
        "sources": sources,
        "summary": str(payload.get("summary") or "").strip(),
        "draft": bool(payload.get("draft", False)),
        "body": str(payload.get("body") or ""),
    }


def run_cmd(args: list[str], *, timeout: int = 15) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args, cwd=REPO_ROOT, capture_output=True, text=True, timeout=timeout, check=False
        )
        return proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired:
        return 124, "", f"Command timed out after {timeout}s: {' '.join(args)}"
    except FileNotFoundError:
        return 127, "", f"Command not found: {args[0]}"
    except OSError as exc:
        return 1, "", str(exc)


def sanitize_remote_url(url: str) -> str:
    return re.sub(r"(https?://)[^@\s/]+@", r"\1", url.strip())


def parse_owner_repo(remote_url: str) -> tuple[str, str] | None:
    m = re.search(r"github\.com[:/]([^/\s]+)/([^/\s]+?)(?:\.git)?$", remote_url.strip())
    return (m.group(1), m.group(2)) if m else None


def parse_gh_account(auth_output: str) -> str:
    m = re.search(r"Logged in to github\.com (?:account|as) ([^\s(]+)", auth_output)
    return m.group(1).strip() if m else ""


def get_github_status() -> dict[str, Any]:
    site_repo = indexer.load_repo_metadata()
    owner, repo_name = site_repo["owner"], site_repo["name"]

    rc_branch, out_branch, _ = run_cmd(["git", "branch", "--show-current"], timeout=5)
    branch = out_branch.strip() if rc_branch == 0 and out_branch.strip() else site_repo["branch"]

    rc_remote, out_remote, _ = run_cmd(["git", "remote", "get-url", "origin"], timeout=5)
    remote_url = sanitize_remote_url(out_remote) if rc_remote == 0 else ""
    if remote_url and not owner:
        parsed = parse_owner_repo(remote_url)
        if parsed:
            owner, repo_name = parsed

    rc_status, out_status, _ = run_cmd(["git", "status", "--porcelain"], timeout=5)
    changes = [
        {"status": line[:2].strip() or "?", "path": line[3:].strip()}
        for line in (out_status.splitlines() if rc_status == 0 else [])
        if len(line) >= 4
    ]

    rc_log, out_log, _ = run_cmd(["git", "log", "-1", "--format=%h|%s|%cI"], timeout=5)
    last_commit = None
    if rc_log == 0 and out_log.strip():
        parts = out_log.strip().split("|", 2)
        if len(parts) == 3:
            last_commit = {"hash": parts[0], "subject": parts[1], "date": parts[2]}

    rc_email, out_email, _ = run_cmd(["git", "config", "user.email"], timeout=5)
    git_email = out_email.strip() if rc_email == 0 else ""

    # Never return raw gh auth output or tokens
    rc_gh, out_gh, err_gh = run_cmd(["gh", "auth", "status"], timeout=6)
    gh_account = parse_gh_account(f"{out_gh}\n{err_gh}") if rc_gh == 0 else ""
    gh_authenticated = bool(gh_account)

    default_pages_url = f"https://{owner}.github.io/{repo_name}/"
    pages_info: dict[str, Any] = {
        "htmlUrl": default_pages_url,
        "status": "unknown",
        "available": False,
    }
    latest_run: dict[str, Any] | None = None
    online = False

    if owner and repo_name and gh_authenticated:
        rc_pages, out_pages, _ = run_cmd(["gh", "api", f"repos/{owner}/{repo_name}/pages"], timeout=8)
        if rc_pages == 0 and out_pages.strip():
            try:
                pdata = json.loads(out_pages)
                online = True
                pages_info = {
                    "htmlUrl": pdata.get("html_url") or default_pages_url,
                    "status": pdata.get("status") or "active",
                    "buildType": pdata.get("build_type") or "",
                    "available": True,
                }
            except json.JSONDecodeError:
                pass

        rc_run, out_run, _ = run_cmd(
            [
                "gh", "run", "list", "-R", f"{owner}/{repo_name}", "--limit", "1",
                "--json", "status,conclusion,url,createdAt,displayTitle,headSha",
            ],
            timeout=8,
        )
        if rc_run == 0 and out_run.strip():
            try:
                runs = json.loads(out_run)
                online = True
                if isinstance(runs, list) and runs:
                    r0 = runs[0]
                    latest_run = {
                        "status": r0.get("status") or "",
                        "conclusion": r0.get("conclusion") or "",
                        "url": r0.get("url") or "",
                        "createdAt": r0.get("createdAt") or "",
                        "displayTitle": r0.get("displayTitle") or "",
                        "headSha": (r0.get("headSha") or "")[:7],
                    }
            except json.JSONDecodeError:
                pass

    return {
        "ok": True,
        "git": {
            "branch": branch,
            "remoteUrl": remote_url,
            "dirty": len(changes) > 0,
            "changes": changes,
            "lastCommit": last_commit,
            "userEmail": git_email,
        },
        "github": {
            "owner": owner,
            "repo": repo_name,
            "fullName": f"{owner}/{repo_name}",
            "account": gh_account,
            "authenticated": gh_authenticated,
            "online": online,
        },
        "pages": pages_info,
        "latestRun": latest_run,
    }


def validate_site_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Site configuration must be a JSON object.")

    site_title = str(payload.get("siteTitle") or "").strip()
    name = str(payload.get("name") or "").strip()
    if not site_title:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Site title is required.")
    if not name:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Name is required.")

    raw_gh = payload.get("github") if isinstance(payload.get("github"), dict) else {}
    raw_bio = payload.get("bio") if isinstance(payload.get("bio"), list) else []
    raw_imgs = payload.get("bioImages") if isinstance(payload.get("bioImages"), list) else []
    raw_socials = payload.get("socials") if isinstance(payload.get("socials"), list) else []

    raw_order = payload.get("projectOrder") if isinstance(payload.get("projectOrder"), dict) else {}
    def clean_slug_list(val: Any) -> list[str]:
        if not isinstance(val, list):
            return []
        seen: set[str] = set()
        out: list[str] = []
        for item in val:
            s = str(item or "").strip()
            if s and s not in seen:
                seen.add(s)
                out.append(s)
        return out

    raw_about = payload.get("sectionAbout") if isinstance(payload.get("sectionAbout"), dict) else {}
    legacy_readings_about = str(payload.get("readingsAbout") or "").replace("\r\n", "\n").strip()

    return {
        "siteTitle": site_title,
        "name": name,
        "subtitle": str(payload.get("subtitle") or "").strip(),
        "avatar": str(payload.get("avatar") or "assets/avatar.svg").strip(),
        "github": {
            "owner": str(raw_gh.get("owner") or "kenmiltonpanedatamog").strip(),
            "repo": str(raw_gh.get("repo") or "Website1.0").strip(),
            "branch": str(raw_gh.get("branch") or "main").strip(),
            "readingsPath": str(raw_gh.get("readingsPath") or "readings").strip(),
            "essaysPath": str(raw_gh.get("essaysPath") or "essays").strip(),
            "projectsPath": str(raw_gh.get("projectsPath") or "projects").strip(),
        },
        "bio": [str(p).strip() for p in raw_bio if str(p).strip()],
        "bioImages": [
            {
                "src": str(item.get("src") or "").strip(),
                "alt": str(item.get("alt") or "").strip(),
                "caption": str(item.get("caption") or "").strip(),
            }
            for item in raw_imgs
            if isinstance(item, dict) and str(item.get("src") or "").strip()
        ],
        "socials": [
            {
                "label": str(item.get("label") or "").strip(),
                "url": str(item.get("url") or "").strip(),
            }
            for item in raw_socials
            if isinstance(item, dict)
            and str(item.get("label") or "").strip()
            and str(item.get("url") or "").strip()
        ],
        "footerNote": str(payload.get("footerNote") or "").strip(),
        "sectionAbout": {
            "projects": str(raw_about.get("projects") or "").replace("\r\n", "\n").strip(),
            "readings": str(raw_about.get("readings") or legacy_readings_about).replace("\r\n", "\n").strip(),
            "essays": str(raw_about.get("essays") or "").replace("\r\n", "\n").strip(),
            "notes": str(raw_about.get("notes") or "").replace("\r\n", "\n").strip(),
        },
        "projectOrder": {
            "pinned": clean_slug_list(raw_order.get("pinned")),
            "all": clean_slug_list(raw_order.get("all")),
        },
    }


def validate_notes_payload(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, list):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Notes payload must be a JSON array.")
    cleaned: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, raw in enumerate(payload, start=1):
        if not isinstance(raw, dict):
            raise ApiError(HTTPStatus.BAD_REQUEST, f"Note #{idx} must be an object.")
        pin_type = str(raw.get("type") or "note").strip().lower()
        if pin_type not in VALID_NOTE_TYPES:
            raise ApiError(
                HTTPStatus.BAD_REQUEST,
                f"Note #{idx} has invalid type '{pin_type}'. Expected one of: note, link, image.",
            )
        title = str(raw.get("title") or "").strip()
        if not title:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"Note #{idx} requires a non-empty title.")
        raw_date = str(raw.get("date") or "").strip()
        date_str = validate_date(raw_date) if raw_date else ""

        pin_id = str(raw.get("id") or f"note-{idx}").strip()
        if not pin_id or pin_id in seen_ids:
            pin_id = f"note-{idx}-{int(time.time())}"
        seen_ids.add(pin_id)

        cleaned.append(
            {
                "id": pin_id,
                "type": pin_type,
                "title": title,
                "body": str(raw.get("body") or "").strip(),
                "url": str(raw.get("url") or "").strip(),
                "source": str(raw.get("source") or "").strip(),
                "image": str(raw.get("image") or "").strip(),
                "pinnedHome": bool(raw.get("pinnedHome", False)),
                "date": date_str,
            }
        )
    return cleaned


_PNG_KEEP_CHUNKS = {
    b"IHDR", b"PLTE", b"IDAT", b"IEND",
    b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"bKGD", b"pHYs",
    b"acTL", b"fcTL", b"fdAT",
}


def strip_jpeg_metadata(data: bytes) -> bytes:
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return data
    out = bytearray(b"\xff\xd8")
    i = 2
    n = len(data)
    while i < n:
        if data[i] != 0xFF:
            return data
        while i < n and data[i] == 0xFF:
            i += 1
        if i >= n:
            break
        marker = data[i]
        i += 1
        # Start of Scan: copy remainder verbatim
        if marker == 0xDA:
            out.extend((0xFF, marker))
            out.extend(data[i:])
            return bytes(out)
        # End of Image
        if marker == 0xD9:
            out.extend((0xFF, marker))
            return bytes(out)
        # Standalone markers without length
        if marker == 0x01 or 0xD0 <= marker <= 0xD7:
            out.extend((0xFF, marker))
            continue
        if i + 2 > n:
            return data
        seg_len = struct.unpack(">H", data[i : i + 2])[0]
        if seg_len < 2 or i + seg_len > n:
            return data
        # Drop APP1-APP15 (EXIF, XMP, IPTC, ICC, etc.) and COM
        if not (0xE1 <= marker <= 0xEF or marker == 0xFE):
            out.extend((0xFF, marker))
            out.extend(data[i : i + seg_len])
        i += seg_len
    return bytes(out)


def strip_png_metadata(data: bytes) -> bytes:
    sig = b"\x89PNG\r\n\x1a\n"
    if len(data) < 8 or data[:8] != sig:
        return data
    out = bytearray(sig)
    i = 8
    n = len(data)
    while i + 8 <= n:
        length = struct.unpack(">I", data[i : i + 4])[0]
        chunk_type = data[i + 4 : i + 8]
        chunk_end = i + 12 + length
        if chunk_end > n:
            return data
        if chunk_type in _PNG_KEEP_CHUNKS:
            out.extend(data[i:chunk_end])
        i = chunk_end
        if chunk_type == b"IEND":
            break
    return bytes(out)


def strip_webp_metadata(data: bytes) -> bytes:
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return data
    body = bytearray()
    i = 12
    n = len(data)
    while i + 8 <= n:
        fourcc = data[i : i + 4]
        size = struct.unpack("<I", data[i + 4 : i + 8])[0]
        payload_start = i + 8
        payload_end = payload_start + size
        if payload_end > n:
            return data
        padded_end = payload_end + (size & 1)
        if fourcc not in (b"EXIF", b"XMP "):
            chunk = bytearray(data[i : min(padded_end, n)])
            if fourcc == b"VP8X" and size >= 1:
                # Clear EXIF (0x08) and XMP (0x04) metadata flags
                chunk[8] &= ~0x0C
            body.extend(chunk)
        i = padded_end
    out = bytearray(b"RIFF")
    out.extend(struct.pack("<I", 4 + len(body)))
    out.extend(b"WEBP")
    out.extend(body)
    return bytes(out)


def strip_gif_metadata(data: bytes) -> bytes:
    if len(data) < 13 or data[:6] not in (b"GIF87a", b"GIF89a"):
        return data
    packed = data[10]
    pos = 13
    if packed & 0x80:
        gct_size = 3 * (2 ** ((packed & 0x07) + 1))
        pos += gct_size
    if pos > len(data):
        return data
    out = bytearray(data[:pos])
    n = len(data)
    while pos < n:
        intro = data[pos]
        if intro == 0x3B:  # Trailer
            out.append(0x3B)
            break
        if intro == 0x21:  # Extension
            if pos + 2 > n:
                return data
            label = data[pos + 1]
            ext_start = pos
            pos += 2
            is_xmp = False
            if label == 0xFF and pos < n and data[pos] == 11:
                if data[pos + 1 : pos + 12] == b"XMP DataXMP":
                    is_xmp = True
            while pos < n:
                sub_len = data[pos]
                pos += 1
                if sub_len == 0:
                    break
                pos += sub_len
                if pos > n:
                    return data
            if label != 0xFE and not is_xmp:
                out.extend(data[ext_start:pos])
        elif intro == 0x2C:  # Image Descriptor
            if pos + 10 > n:
                return data
            img_start = pos
            img_packed = data[pos + 9]
            pos += 10
            if img_packed & 0x80:
                lct_size = 3 * (2 ** ((img_packed & 0x07) + 1))
                pos += lct_size
            if pos >= n:
                return data
            pos += 1  # LZW minimum code size
            while pos < n:
                sub_len = data[pos]
                pos += 1
                if sub_len == 0:
                    break
                pos += sub_len
                if pos > n:
                    return data
            out.extend(data[img_start:pos])
        else:
            return data
    return bytes(out)


def strip_svg_metadata(data: bytes) -> bytes:
    text = data.decode("utf-8", errors="replace")
    text = re.sub(r"<!--[\s\S]*?-->", "", text)
    text = re.sub(r"<metadata\b[^>]*>[\s\S]*?</metadata>", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<title\b[^>]*>[\s\S]*?</title>", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<desc\b[^>]*>[\s\S]*?</desc>", "", text, flags=re.IGNORECASE)
    text = re.sub(r'\s+(?:inkscape|sodipodi):[a-zA-Z0-9_.-]+="[^"]*"', "", text)
    text = re.sub(r"\s+(?:inkscape|sodipodi):[a-zA-Z0-9_.-]+='[^']*'", "", text)
    return text.encode("utf-8")


def strip_image_metadata(raw_bytes: bytes, mime: str) -> bytes:
    try:
        if mime in ("image/jpeg", "image/jpg"):
            return strip_jpeg_metadata(raw_bytes)
        if mime == "image/png":
            return strip_png_metadata(raw_bytes)
        if mime == "image/webp":
            return strip_webp_metadata(raw_bytes)
        if mime == "image/gif":
            return strip_gif_metadata(raw_bytes)
        if mime == "image/svg+xml":
            return strip_svg_metadata(raw_bytes)
    except Exception:
        return raw_bytes
    return raw_bytes


def handle_upload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Upload payload must be a JSON object.")
    data_url = str(payload.get("dataUrl") or "").strip()
    m = DATA_URL_RE.match(data_url)
    if not m:
        raise ApiError(
            HTTPStatus.BAD_REQUEST,
            "Invalid dataUrl. Expected a base64-encoded image data URI.",
        )

    mime = m.group(1).lower()
    if mime not in ALLOWED_UPLOAD_MIMES:
        raise ApiError(
            HTTPStatus.BAD_REQUEST,
            f"Unsupported image MIME type '{mime}'. Allowed: PNG, JPG, GIF, WEBP, SVG.",
        )

    try:
        raw_bytes = base64.b64decode(re.sub(r"\s+", "", m.group(2)), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Malformed base64 image data.") from exc

    if not raw_bytes:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Uploaded image is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ApiError(
            HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
            "Image exceeds maximum allowed size of 8 MB.",
        )

    cleaned_bytes = strip_image_metadata(raw_bytes, mime)
    ext = ALLOWED_UPLOAD_MIMES[mime]

    with WRITE_LOCK:
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        candidate = f"{secrets.token_hex(8)}{ext}"
        dest = ensure_within(UPLOADS_DIR, UPLOADS_DIR / candidate)
        while dest.exists():
            candidate = f"{secrets.token_hex(8)}{ext}"
            dest = ensure_within(UPLOADS_DIR, UPLOADS_DIR / candidate)
        dest.write_bytes(cleaned_bytes)

    return {
        "ok": True,
        "path": f"assets/uploads/{candidate}",
        "filename": candidate,
        "bytes": len(cleaned_bytes),
        "metadataStripped": True,
    }


def handle_github_pull() -> dict[str, Any]:
    with WRITE_LOCK:
        rc_st, out_st, _ = run_cmd(["git", "status", "--porcelain"], timeout=5)
        if rc_st != 0:
            raise ApiError(HTTPStatus.INTERNAL_SERVER_ERROR, "Failed to inspect git status.", {"ok": False})
        if out_st.strip():
            raise ApiError(
                HTTPStatus.CONFLICT,
                "Working tree has uncommitted local changes. Commit & publish your changes before pulling.",
                {"ok": False},
            )

        rc_br, out_br, _ = run_cmd(["git", "branch", "--show-current"], timeout=5)
        branch = out_br.strip() if rc_br == 0 and out_br.strip() else "main"
        rc_pull, out_pull, err_pull = run_cmd(["git", "pull", "--rebase", "origin", branch], timeout=45)
        idx_result = indexer.build_all_indexes() if rc_pull == 0 else None

    output = "\n".join(part for part in (out_pull.strip(), err_pull.strip()) if part)
    if rc_pull != 0:
        raise ApiError(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            f"git pull --rebase failed (exit {rc_pull}).",
            {"ok": False, "branch": branch, "output": output},
        )
    return {
        "ok": True,
        "branch": branch,
        "output": output or "Already up to date.",
        "indexOutput": idx_result["stdout"] if idx_result else "",
    }


def handle_github_publish(payload: Any) -> dict[str, Any]:
    raw_msg = payload.get("message") if isinstance(payload, dict) else ""
    commit_msg = (
        raw_msg.strip()
        if isinstance(raw_msg, str) and raw_msg.strip()
        else "Update site content via Website 1.0 Studio"
    )
    logs: list[str] = []

    with WRITE_LOCK:
        rc_email, out_email, _ = run_cmd(["git", "config", "user.email"], timeout=5)
        if rc_email == 0 and out_email.strip():
            logs.append(f"git user.email: {out_email.strip()}")

        idx1 = indexer.build_all_indexes()
        if idx1["stdout"]:
            logs.append(idx1["stdout"])
        if not idx1["ok"]:
            err_text = idx1["stderr"] or "Failed to build readings/index.json, essays/index.json & projects/index.json"
            logs.append(err_text)
            raise ApiError(
                HTTPStatus.BAD_REQUEST,
                f"Index validation failed: {err_text}",
                {"ok": False, "output": "\n".join(logs)},
            )

        pruned = indexer.prune_unused_uploads(min_age_seconds=0.0)
        if pruned:
            logs.append(f"Pruned {len(pruned)} unused upload(s): {', '.join(pruned)}")

        rc_add, out_add, err_add = run_cmd(["git", "add", "-A"], timeout=15)
        if rc_add != 0:
            logs.append(err_add.strip() or out_add.strip())
            raise ApiError(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "Failed to stage changes with git add -A.",
                {"ok": False, "output": "\n".join(logs)},
            )

        rc_diff, _, _ = run_cmd(["git", "diff", "--cached", "--quiet"], timeout=5)
        committed = False
        if rc_diff != 0:
            rc_commit, out_commit, err_commit = run_cmd(["git", "commit", "-m", commit_msg], timeout=20)
            logs.extend(s for s in (out_commit.strip(), err_commit.strip()) if s)
            if rc_commit != 0:
                raise ApiError(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    "git commit failed.",
                    {"ok": False, "output": "\n".join(logs)},
                )
            committed = True

            # Refresh indexes to record the fresh commit timestamps
            idx2 = indexer.build_all_indexes()
            if idx2["ok"]:
                rc_idx_diff, _, _ = run_cmd(
                    ["git", "diff", "--quiet", "--", "readings/index.json", "essays/index.json", "projects/index.json"],
                    timeout=5,
                )
                if rc_idx_diff != 0:
                    run_cmd(["git", "add", "readings/index.json", "essays/index.json", "projects/index.json"], timeout=10)
                    rc_am, out_am, err_am = run_cmd(["git", "commit", "--amend", "--no-edit"], timeout=20)
                    logs.append(
                        "Refreshed readings/index.json, essays/index.json and projects/index.json with new commit timestamps."
                        if rc_am == 0
                        else (err_am.strip() or out_am.strip())
                    )
        else:
            logs.append("No new local changes to commit.")

        rc_hash, out_hash, _ = run_cmd(["git", "rev-parse", "--short", "HEAD"], timeout=5)
        commit_hash = out_hash.strip() if rc_hash == 0 else ""

        rc_br, out_br, _ = run_cmd(["git", "branch", "--show-current"], timeout=5)
        branch = out_br.strip() if rc_br == 0 and out_br.strip() else "main"

        rc_push, out_push, err_push = run_cmd(["git", "push", "origin", branch], timeout=60)
        logs.extend(s for s in (out_push.strip(), err_push.strip()) if s)

    site_repo = indexer.load_repo_metadata()
    pages_url = f"https://{site_repo['owner']}.github.io/{site_repo['name']}/"
    result = {
        "ok": rc_push == 0,
        "committed": committed,
        "pushed": rc_push == 0,
        "commitHash": commit_hash,
        "branch": branch,
        "message": commit_msg,
        "output": "\n".join(logs),
        "pagesUrl": pages_url,
    }
    if rc_push != 0:
        raise ApiError(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            f"git push origin {branch} failed (exit {rc_push}).",
            result,
        )
    return result


class StudioHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address: tuple[str, int], handler_cls: type[SimpleHTTPRequestHandler]):
        super().__init__(server_address, handler_cls)
        self.port = server_address[1]


class StudioRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, directory=str(REPO_ROOT), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:
        sys.stderr.write(f"[studio] {self.address_string()} - {format % args}\n")

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status: int, data: Any) -> None:
        body = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> Any:
        raw_len = self.headers.get("Content-Length")
        if not raw_len:
            return {}
        try:
            length = int(raw_len)
        except ValueError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, "Invalid Content-Length header.") from exc
        if length < 0 or length > MAX_JSON_BODY_BYTES:
            raise ApiError(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                "Request payload exceeds maximum allowed size.",
            )
        raw_bytes = self.rfile.read(length)
        if not raw_bytes:
            return {}
        try:
            return json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"Invalid JSON payload: {exc}") from exc

    def is_blocked_static_path(self, url_path: str) -> bool:
        parts = [p for p in unquote(url_path).split("/") if p]
        if any(p == ".." for p in parts):
            return True
        if not parts:
            return False
        if parts[0] in {".git", ".github", "scripts"} or parts == ["edit"]:
            return True
        if len(parts) >= 2 and parts[0] == "editor" and parts[1] == "server.py":
            return True
        if any(p == "__pycache__" or p.endswith(".pyc") for p in parts):
            return True
        return any(p.startswith(".") and p != ".nojekyll" for p in parts)

    def _guard_static(self, path: str) -> bool:
        if self.is_blocked_static_path(path):
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return False
        try:
            ensure_within(REPO_ROOT, Path(self.translate_path(self.path)))
        except ApiError:
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return False
        return True

    def do_HEAD(self) -> None:
        path = urlparse(self.path).path
        if path.startswith("/api/"):
            self.send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Method not allowed")
            return
        if self._guard_static(path):
            super().do_HEAD()

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/editor":
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/editor/")
            self.end_headers()
            return
        if path.startswith("/api/"):
            self._dispatch_api("GET", path)
            return
        if self._guard_static(path):
            super().do_GET()

    def do_POST(self) -> None:
        self._dispatch_api("POST", urlparse(self.path).path)

    def do_PUT(self) -> None:
        self._dispatch_api("PUT", urlparse(self.path).path)

    def do_DELETE(self) -> None:
        self._dispatch_api("DELETE", urlparse(self.path).path)

    def _dispatch_api(self, method: str, path: str) -> None:
        if not path.startswith("/api/"):
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed."})
            return
        try:
            status, data = self._route_api(method, path)
            self.send_json(status, data)
        except ApiError as err:
            self.send_json(err.status, err.payload)

    def _route_api(self, method: str, path: str) -> tuple[HTTPStatus, Any]:
        # Dedicated project ordering endpoint
        if method == "PUT" and path == "/api/projects/order":
            payload = self.read_json_body()
            if not isinstance(payload, dict):
                raise ApiError(HTTPStatus.BAD_REQUEST, "Project order payload must be a JSON object.")
            site = self._read_json_file(SITE_JSON_PATH) if SITE_JSON_PATH.is_file() else {}
            existing_order = site.get("projectOrder") if isinstance(site.get("projectOrder"), dict) else {}
            new_order = {
                "pinned": existing_order.get("pinned", []),
                "all": existing_order.get("all", []),
            }
            for k in ("pinned", "all"):
                if k in payload and isinstance(payload[k], list):
                    seen: set[str] = set()
                    cleaned: list[str] = []
                    for item in payload[k]:
                        s = str(item or "").strip()
                        if s and s not in seen:
                            seen.add(s)
                            cleaned.append(s)
                    new_order[k] = cleaned
            site["projectOrder"] = new_order
            self._write_json_file(SITE_JSON_PATH, site)
            return HTTPStatus.OK, new_order

        # Collection routes: /api/(essays|projects)[/<slug>]
        coll_match = COLLECTION_ROUTE_RE.match(path)
        if coll_match:
            key = coll_match.group(1)
            raw_slug = unquote(coll_match.group(2)) if coll_match.group(2) is not None else None
            return self._handle_collection(method, key, raw_slug)

        if method == "GET":
            if path == "/api/health":
                return HTTPStatus.OK, {
                    "ok": True,
                    "repoRoot": str(REPO_ROOT),
                    "port": getattr(self.server, "port", 4173),
                }
            if path == "/api/site":
                if not SITE_JSON_PATH.is_file():
                    raise ApiError(HTTPStatus.NOT_FOUND, "data/site.json not found.")
                return HTTPStatus.OK, self._read_json_file(SITE_JSON_PATH)
            if path == "/api/notes":
                if not NOTES_JSON_PATH.is_file():
                    return HTTPStatus.OK, []
                return HTTPStatus.OK, self._read_json_file(NOTES_JSON_PATH)
            if path == "/api/github/status":
                return HTTPStatus.OK, get_github_status()

        elif method == "PUT":
            payload = self.read_json_body()
            if path == "/api/site":
                cleaned = validate_site_payload(payload)
                prev_refs = (
                    indexer.extract_upload_refs(SITE_JSON_PATH.read_text(encoding="utf-8"))
                    if SITE_JSON_PATH.is_file()
                    else set()
                )
                self._write_json_file(SITE_JSON_PATH, cleaned)
                with WRITE_LOCK:
                    indexer.prune_unused_uploads(min_age_seconds=60.0, force_candidates=prev_refs)
                return HTTPStatus.OK, cleaned
            if path == "/api/notes":
                cleaned_notes = validate_notes_payload(payload)
                prev_refs = (
                    indexer.extract_upload_refs(NOTES_JSON_PATH.read_text(encoding="utf-8"))
                    if NOTES_JSON_PATH.is_file()
                    else set()
                )
                self._write_json_file(NOTES_JSON_PATH, cleaned_notes)
                with WRITE_LOCK:
                    indexer.prune_unused_uploads(min_age_seconds=60.0, force_candidates=prev_refs)
                return HTTPStatus.OK, cleaned_notes

        elif method == "POST":
            payload = self.read_json_body()
            if path == "/api/upload":
                return HTTPStatus.CREATED, handle_upload(payload)
            if path == "/api/rebuild-index":
                with WRITE_LOCK:
                    result = indexer.build_all_indexes()
                return (HTTPStatus.OK if result["ok"] else HTTPStatus.INTERNAL_SERVER_ERROR), result
            if path == "/api/github/pull":
                return HTTPStatus.OK, handle_github_pull()
            if path == "/api/github/publish":
                return HTTPStatus.OK, handle_github_publish(payload)

        raise ApiError(HTTPStatus.NOT_FOUND, f"Unknown API endpoint: {path}")

    def _read_json_file(self, path: Path) -> Any:
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ApiError(HTTPStatus.INTERNAL_SERVER_ERROR, str(exc)) from exc

    def _write_json_file(self, path: Path, data: Any) -> None:
        with WRITE_LOCK:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    def _handle_collection(
        self, method: str, key: str, raw_slug: str | None
    ) -> tuple[HTTPStatus, Any]:
        spec = indexer.COLLECTIONS[key]
        collection_dir: Path = spec["dir"]
        prefix: str = spec["prefix"]
        label: str = spec["label"]
        include_link: bool = spec["include_link"]
        include_reading_meta: bool = spec.get("include_reading_meta", False)

        if method == "GET" and raw_slug is None:
            return HTTPStatus.OK, indexer.list_collection_records(key)

        if method == "GET" and raw_slug is not None:
            slug = validate_slug(raw_slug)
            target = ensure_within(collection_dir, collection_dir / f"{slug}.md")
            if not target.is_file():
                raise ApiError(HTTPStatus.NOT_FOUND, f"{label} '{slug}' not found.")
            return HTTPStatus.OK, indexer.read_collection_record(
                target,
                rel_prefix=prefix,
                include_link=include_link,
                include_reading_meta=include_reading_meta,
                include_body=True,
            )

        if method == "POST" and raw_slug is None:
            payload = self.read_json_body()
            fields = parse_collection_payload(
                payload,
                include_link=include_link,
                include_reading_meta=include_reading_meta,
                label=label,
            )
            custom_slug = str(payload.get("slug") or "").strip()
            slug = (
                validate_slug(custom_slug)
                if custom_slug
                else f"{fields['date_str']}-{slugify_title(fields['title'], fallback=label.lower())}"
            )
            collection_dir.mkdir(parents=True, exist_ok=True)
            target = ensure_within(collection_dir, collection_dir / f"{slug}.md")
            content = serialize_markdown_doc(**fields)

            with WRITE_LOCK:
                if target.exists():
                    raise ApiError(
                        HTTPStatus.CONFLICT,
                        f"A {label.lower()} with slug '{slug}' already exists. Choose a different title or custom slug.",
                    )
                target.write_text(content, encoding="utf-8")
                idx_result = indexer.build_all_indexes()

            record = indexer.read_collection_record(
                target,
                rel_prefix=prefix,
                include_link=include_link,
                include_reading_meta=include_reading_meta,
                include_body=True,
            )
            record["indexRebuilt"] = idx_result["ok"]
            return HTTPStatus.CREATED, record

        if method == "PUT" and raw_slug is not None:
            payload = self.read_json_body()
            slug = validate_slug(raw_slug)
            existing = ensure_within(collection_dir, collection_dir / f"{slug}.md")
            if not existing.is_file():
                raise ApiError(HTTPStatus.NOT_FOUND, f"{label} '{slug}' not found.")

            fields = parse_collection_payload(
                payload,
                include_link=include_link,
                include_reading_meta=include_reading_meta,
                label=label,
            )
            new_slug_raw = payload.get("newSlug")
            target_slug = (
                validate_slug(new_slug_raw)
                if isinstance(new_slug_raw, str) and new_slug_raw.strip() and new_slug_raw.strip() != slug
                else slug
            )
            target = ensure_within(collection_dir, collection_dir / f"{target_slug}.md")
            content = serialize_markdown_doc(**fields)

            with WRITE_LOCK:
                if target_slug != slug and target.exists():
                    raise ApiError(
                        HTTPStatus.CONFLICT,
                        f"Cannot rename: {label.lower()} '{target_slug}' already exists.",
                    )
                prev_refs = indexer.extract_upload_refs(existing.read_text(encoding="utf-8"))
                target.write_text(content, encoding="utf-8")
                if target_slug != slug and existing.exists():
                    existing.unlink()
                idx_result = indexer.build_all_indexes()
                indexer.prune_unused_uploads(min_age_seconds=60.0, force_candidates=prev_refs)

            record = indexer.read_collection_record(
                target,
                rel_prefix=prefix,
                include_link=include_link,
                include_reading_meta=include_reading_meta,
                include_body=True,
            )
            record["indexRebuilt"] = idx_result["ok"]
            return HTTPStatus.OK, record

        if method == "DELETE" and raw_slug is not None:
            slug = validate_slug(raw_slug)
            target = ensure_within(collection_dir, collection_dir / f"{slug}.md")
            with WRITE_LOCK:
                if not target.is_file():
                    raise ApiError(HTTPStatus.NOT_FOUND, f"{label} '{slug}' not found.")
                prev_refs = indexer.extract_upload_refs(target.read_text(encoding="utf-8"))
                target.unlink()
                idx_result = indexer.build_all_indexes()
                indexer.prune_unused_uploads(min_age_seconds=60.0, force_candidates=prev_refs)
            return HTTPStatus.OK, {"ok": True, "slug": slug, "indexRebuilt": idx_result["ok"]}

        raise ApiError(HTTPStatus.NOT_FOUND, f"Unknown API endpoint: /api/{key}")


def main(argv: list[str] | None = None) -> int:
    mimetypes.add_type("image/svg+xml", ".svg")
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("text/markdown; charset=utf-8", ".md")

    env_port = os.environ.get("PORT")
    default_port = int(env_port) if env_port and env_port.isdigit() else 4173

    parser = argparse.ArgumentParser(
        description="Run Website 1.0 Studio local editor & live preview server on 127.0.0.1."
    )
    parser.add_argument("--port", type=int, default=default_port, help=f"Port to listen on (default: {default_port})")
    parser.add_argument("--open", dest="open_browser", action="store_true", help="Open Studio in default browser.")
    parser.add_argument("--no-open", dest="open_browser", action="store_false", help="Do not open browser.")
    parser.set_defaults(open_browser=False)
    args = parser.parse_args(argv)

    if not (1 <= args.port <= 65535):
        print("Error: --port must be between 1 and 65535.", file=sys.stderr)
        return 1

    try:
        httpd = StudioHTTPServer(("127.0.0.1", args.port), StudioRequestHandler)
    except OSError as exc:
        print(f"Error: Could not bind to 127.0.0.1:{args.port}: {exc}", file=sys.stderr)
        return 1

    studio_url = f"http://127.0.0.1:{args.port}/editor/"
    print(
        f"\n  Website 1.0 Studio\n"
        f"  ─────────────────────────────────────────────\n"
        f"  Studio Editor:     {studio_url}\n"
        f"  Live Site Preview: http://127.0.0.1:{args.port}/\n"
        f"  Repo Root:         {REPO_ROOT}\n"
        f"  Press Ctrl+C to stop.\n",
        flush=True,
    )

    if args.open_browser:
        threading.Timer(0.35, lambda: webbrowser.open(studio_url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Website 1.0 Studio...", flush=True)
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
