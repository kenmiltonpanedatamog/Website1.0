#!/usr/bin/env python3
"""Website 1.0 Studio — Zero-dependency local editor & preview server."""

from __future__ import annotations

import argparse
import base64
import binascii
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
from typing import Any
from urllib.parse import unquote, urlparse
import webbrowser

REPO_ROOT = Path(__file__).resolve().parent.parent
EDITOR_DIR = REPO_ROOT / "editor"
DATA_DIR = REPO_ROOT / "data"
SITE_JSON_PATH = DATA_DIR / "site.json"
PINS_JSON_PATH = DATA_DIR / "pins.json"
ESSAYS_DIR = REPO_ROOT / "essays"
ESSAYS_INDEX_PATH = ESSAYS_DIR / "index.json"
ASSETS_DIR = REPO_ROOT / "assets"
UPLOADS_DIR = ASSETS_DIR / "uploads"
BUILD_INDEX_SCRIPT = REPO_ROOT / "scripts" / "build_essays_index.py"

# Import shared frontmatter / metadata helpers from build_essays_index.py
sys.path.insert(0, str(REPO_ROOT / "scripts"))
import build_essays_index as essay_builder  # noqa: E402

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$")
DATA_URL_RE = re.compile(
    r"^data:([a-zA-Z0-9.+/-]+)(?:;[a-zA-Z0-9=._-]+)*;base64,([A-Za-z0-9+/=\s]+)$"
)
VALID_PIN_TYPES = {"note", "quote", "link", "image"}
ALLOWED_UPLOAD_MIMES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
}
ALLOWED_UPLOAD_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
MAX_UPLOAD_BYTES = 8 * 1024 * 1024  # 8 MB
MAX_JSON_BODY_BYTES = 12 * 1024 * 1024  # Enough for 8 MB base64 upload payload

WRITE_LOCK = threading.Lock()


def ensure_within(base_dir: Path, target: Path) -> Path:
    resolved_base = base_dir.resolve()
    resolved_target = target.resolve()
    try:
        resolved_target.relative_to(resolved_base)
    except ValueError as exc:
        raise ValueError("Path escapes allowed directory") from exc
    return resolved_target


def validate_date(date_val: Any) -> str:
    if not isinstance(date_val, str) or not DATE_RE.match(date_val.strip()):
        raise ValueError("A valid date in YYYY-MM-DD format is required.")
    cleaned = date_val.strip()
    try:
        datetime.strptime(cleaned, "%Y-%m-%d")
    except ValueError as exc:
        raise ValueError(f"Invalid calendar date '{cleaned}'.") from exc
    return cleaned


def validate_slug(slug: str) -> str:
    cleaned = slug.strip()
    if not SLUG_RE.match(cleaned):
        raise ValueError(
            "Invalid slug. Use letters, numbers, hyphens, or underscores only."
        )
    return cleaned


def slugify_title(title: str) -> str:
    lowered = title.lower()
    lowered = re.sub(r"[^a-z0-9]+", "-", lowered)
    lowered = lowered.strip("-")
    if not lowered:
        return "essay"
    return lowered[:80].rstrip("-") or "essay"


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
        escaped = s.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'
    return s


def serialize_essay_markdown(
    *,
    title: str,
    date_str: str,
    tags: list[str],
    summary: str,
    draft: bool,
    body: str,
) -> str:
    lines = [
        "---",
        f"title: {yaml_scalar(title)}",
        f"date: {date_str}",
    ]
    clean_tags = [t.strip() for t in tags if t.strip()]
    if clean_tags:
        formatted_tags = ", ".join(yaml_scalar(t) for t in clean_tags)
        lines.append(f"tags: [{formatted_tags}]")
    if summary.strip():
        lines.append(f"summary: {yaml_scalar(summary.strip())}")
    if draft:
        lines.append("draft: true")
    lines.append("---")

    clean_body = body.replace("\r\n", "\n").replace("\r", "\n").lstrip("\n").rstrip()
    if clean_body:
        return "\n".join(lines) + "\n\n" + clean_body + "\n"
    return "\n".join(lines) + "\n"


def normalize_tags(raw_tags: Any) -> list[str]:
    if raw_tags is None:
        return []
    if isinstance(raw_tags, list):
        items = [str(item).strip() for item in raw_tags]
    elif isinstance(raw_tags, str):
        items = [part.strip() for part in raw_tags.split(",")]
    else:
        return []
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if not item:
            continue
        key = item.lower()
        if key not in seen:
            seen.add(key)
            result.append(item)
    return result


def read_essay_record(path: Path, include_body: bool = False) -> dict[str, Any]:
    raw_text = path.read_text(encoding="utf-8")
    rel_path = f"essays/{path.name}"
    try:
        frontmatter, body = essay_builder.parse_yaml_frontmatter(raw_text)
    except ValueError:
        frontmatter, body = {}, raw_text

    title = str(frontmatter.get("title") or path.stem).strip()
    date_val = str(frontmatter.get("date") or "").strip()
    raw_summary = frontmatter.get("summary")
    summary = raw_summary.strip() if isinstance(raw_summary, str) else ""
    tags = essay_builder.parse_tags(frontmatter.get("tags"))
    draft = essay_builder.parse_bool(frontmatter.get("draft", False))
    word_count = essay_builder.count_words(body)

    git_meta = essay_builder.get_git_metadata(rel_path)
    if git_meta is not None:
        last_edited, last_commit = git_meta
        last_edited_source = "git"
    else:
        mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
        last_edited = mtime.replace(microsecond=0).isoformat().replace("+00:00", "Z")
        last_edited_source = "filesystem"
        last_commit = ""

    record: dict[str, Any] = {
        "slug": path.stem,
        "file": rel_path,
        "title": title,
        "date": date_val,
        "summary": summary,
        "tags": tags,
        "draft": draft,
        "lastEdited": last_edited,
        "lastEditedSource": last_edited_source,
        "lastCommit": last_commit,
        "wordCount": word_count,
    }
    if include_body:
        record["body"] = body
        record["raw"] = raw_text
    return record


def list_all_essays() -> list[dict[str, Any]]:
    if not ESSAYS_DIR.is_dir():
        return []
    md_files = sorted(
        p
        for p in ESSAYS_DIR.glob("*.md")
        if p.is_file()
        and p.name.lower() != "readme.md"
        and not p.name.startswith("_")
    )
    items = [read_essay_record(p, include_body=False) for p in md_files]
    items.sort(key=lambda item: item["file"])
    items.sort(
        key=lambda item: essay_builder.iso_to_epoch(item["lastEdited"]), reverse=True
    )
    items.sort(key=lambda item: item["date"], reverse=True)
    return items


def run_build_essays_index() -> dict[str, Any]:
    proc = subprocess.run(
        [sys.executable, str(BUILD_INDEX_SCRIPT)],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    essay_count = 0
    if ESSAYS_INDEX_PATH.is_file():
        try:
            idx_data = json.loads(ESSAYS_INDEX_PATH.read_text(encoding="utf-8"))
            if isinstance(idx_data.get("essays"), list):
                essay_count = len(idx_data["essays"])
        except (OSError, json.JSONDecodeError):
            pass
    return {
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "stdout": proc.stdout.strip(),
        "stderr": proc.stderr.strip(),
        "essayCount": essay_count,
    }


def run_cmd(
    args: list[str], *, timeout: int = 15
) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args,
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired:
        return 124, "", f"Command timed out after {timeout}s: {' '.join(args)}"
    except FileNotFoundError:
        return 127, "", f"Command not found: {args[0]}"
    except OSError as exc:
        return 1, "", str(exc)


def sanitize_remote_url(url: str) -> str:
    # Strip any embedded credentials if present (e.g. https://token@github.com/...)
    return re.sub(r"(https?://)[^@\s/]+@", r"\1", url.strip())


def parse_owner_repo(remote_url: str) -> tuple[str, str] | None:
    patterns = [
        r"github\.com[:/]([^/\s]+)/([^/\s]+?)(?:\.git)?$",
    ]
    for pattern in patterns:
        m = re.search(pattern, remote_url.strip())
        if m:
            return m.group(1), m.group(2)
    return None


def parse_gh_account(auth_output: str) -> str:
    patterns = [
        r"Logged in to github\.com account ([^\s(]+)",
        r"Logged in to github\.com as ([^\s(]+)",
    ]
    for pattern in patterns:
        m = re.search(pattern, auth_output)
        if m:
            return m.group(1).strip()
    return ""


def get_github_status() -> dict[str, Any]:
    site_repo = essay_builder.load_repo_metadata()
    owner = site_repo["owner"]
    repo_name = site_repo["name"]
    configured_branch = site_repo["branch"]

    rc_branch, out_branch, _ = run_cmd(["git", "branch", "--show-current"], timeout=5)
    branch = out_branch.strip() if rc_branch == 0 and out_branch.strip() else configured_branch

    rc_remote, out_remote, _ = run_cmd(["git", "remote", "get-url", "origin"], timeout=5)
    remote_url = sanitize_remote_url(out_remote) if rc_remote == 0 else ""
    if remote_url:
        parsed = parse_owner_repo(remote_url)
        if parsed and not owner:
            owner, repo_name = parsed

    rc_status, out_status, _ = run_cmd(["git", "status", "--porcelain"], timeout=5)
    changes: list[dict[str, str]] = []
    if rc_status == 0:
        for line in out_status.splitlines():
            if len(line) >= 4:
                changes.append({"status": line[:2].strip() or "?", "path": line[3:].strip()})

    rc_log, out_log, _ = run_cmd(["git", "log", "-1", "--format=%h|%s|%cI"], timeout=5)
    last_commit = None
    if rc_log == 0 and out_log.strip():
        parts = out_log.strip().split("|", 2)
        if len(parts) == 3:
            last_commit = {"hash": parts[0], "subject": parts[1], "date": parts[2]}

    rc_email, out_email, _ = run_cmd(["git", "config", "user.email"], timeout=5)
    git_email = out_email.strip() if rc_email == 0 else ""

    # Check gh auth status (NEVER return raw output or tokens)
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
        rc_pages, out_pages, _ = run_cmd(
            ["gh", "api", f"repos/{owner}/{repo_name}/pages"], timeout=8
        )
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
                "gh",
                "run",
                "list",
                "-R",
                f"{owner}/{repo_name}",
                "--limit",
                "1",
                "--json",
                "status,conclusion,url,createdAt,displayTitle,headSha",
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
        raise ValueError("Site configuration must be a JSON object.")

    site_title = str(payload.get("siteTitle") or "").strip()
    name = str(payload.get("name") or "").strip()
    if not site_title:
        raise ValueError("Site title is required.")
    if not name:
        raise ValueError("Name is required.")

    subtitle = str(payload.get("subtitle") or "").strip()
    avatar = str(payload.get("avatar") or "assets/avatar.svg").strip()
    footer_note = str(payload.get("footerNote") or "").strip()

    raw_gh = payload.get("github") if isinstance(payload.get("github"), dict) else {}
    github_cfg = {
        "owner": str(raw_gh.get("owner") or "kenmiltonpanedatamog").strip(),
        "repo": str(raw_gh.get("repo") or "Website1.0").strip(),
        "branch": str(raw_gh.get("branch") or "main").strip(),
        "essaysPath": str(raw_gh.get("essaysPath") or "essays").strip(),
    }

    raw_bio = payload.get("bio")
    bio = (
        [str(p).strip() for p in raw_bio if str(p).strip()]
        if isinstance(raw_bio, list)
        else []
    )

    raw_socials = payload.get("socials")
    socials: list[dict[str, str]] = []
    if isinstance(raw_socials, list):
        for item in raw_socials:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label") or "").strip()
            url = str(item.get("url") or "").strip()
            if label and url:
                socials.append({"label": label, "url": url})

    raw_projects = payload.get("projects")
    projects: list[dict[str, str]] = []
    if isinstance(raw_projects, list):
        for item in raw_projects:
            if not isinstance(item, dict):
                continue
            pname = str(item.get("name") or "").strip()
            if not pname:
                continue
            projects.append(
                {
                    "name": pname,
                    "description": str(item.get("description") or "").strip(),
                    "url": str(item.get("url") or "").strip(),
                    "year": str(item.get("year") or "").strip(),
                }
            )

    return {
        "siteTitle": site_title,
        "name": name,
        "subtitle": subtitle,
        "avatar": avatar,
        "github": github_cfg,
        "bio": bio,
        "socials": socials,
        "projects": projects,
        "footerNote": footer_note,
    }


def validate_pins_payload(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, list):
        raise ValueError("Pins payload must be a JSON array.")
    cleaned: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, raw in enumerate(payload, start=1):
        if not isinstance(raw, dict):
            raise ValueError(f"Pin #{idx} must be an object.")
        pin_type = str(raw.get("type") or "note").strip().lower()
        if pin_type not in VALID_PIN_TYPES:
            raise ValueError(
                f"Pin #{idx} has invalid type '{pin_type}'. Expected one of: note, quote, link, image."
            )
        title = str(raw.get("title") or "").strip()
        if not title:
            raise ValueError(f"Pin #{idx} requires a non-empty title.")
        raw_date = str(raw.get("date") or "").strip()
        date_str = validate_date(raw_date) if raw_date else ""

        pin_id = str(raw.get("id") or f"pin-{idx}").strip()
        if not pin_id or pin_id in seen_ids:
            pin_id = f"pin-{idx}-{int(time.time())}"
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
                "tags": normalize_tags(raw.get("tags")),
                "pinnedHome": bool(raw.get("pinnedHome", False)),
                "date": date_str,
            }
        )
    return cleaned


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
        # Compact structured server logging
        sys.stderr.write(f"[studio] {self.address_string()} - {format % args}\n")

    def send_json(self, status: int, data: Any) -> None:
        body = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> Any:
        raw_len = self.headers.get("Content-Length")
        if not raw_len:
            return {}
        try:
            length = int(raw_len)
        except ValueError as exc:
            raise ValueError("Invalid Content-Length header.") from exc
        if length < 0 or length > MAX_JSON_BODY_BYTES:
            raise OverflowError("Request payload exceeds maximum allowed size.")
        raw_bytes = self.rfile.read(length)
        if not raw_bytes:
            return {}
        try:
            return json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError(f"Invalid JSON payload: {exc}") from exc

    def end_headers(self) -> None:
        path = urlparse(self.path).path
        if path.startswith(("/api/", "/data/", "/essays/", "/editor/")):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def is_blocked_static_path(self, url_path: str) -> bool:
        parts = [p for p in unquote(url_path).split("/") if p]
        if any(p == ".." for p in parts):
            return True
        if not parts:
            return False
        # Block git internals, scripts, and backend server source from static HTTP downloads
        if parts[0] in {".git", ".github", "scripts"}:
            return True
        if parts == ["edit"]:
            return True
        if len(parts) >= 2 and parts[0] == "editor" and parts[1] == "server.py":
            return True
        if any(p.startswith(".") and p != ".nojekyll" for p in parts):
            return True
        return False

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/editor":
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/editor/")
            self.end_headers()
            return

        if path.startswith("/api/"):
            self.handle_api_get(path)
            return

        if self.is_blocked_static_path(path):
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return

        # Double-check resolved static path stays inside REPO_ROOT
        translated = Path(self.translate_path(self.path))
        try:
            ensure_within(REPO_ROOT, translated)
        except ValueError:
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return

        super().do_GET()

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed."})
            return
        self.handle_api_post(path)

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed."})
            return
        self.handle_api_put(path)

    def do_DELETE(self) -> None:
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed."})
            return
        self.handle_api_delete(path)

    # ------------------------------------------------------------------
    # API Handlers
    # ------------------------------------------------------------------
    def handle_api_get(self, path: str) -> None:
        if path == "/api/health":
            port = getattr(self.server, "port", 4173)
            self.send_json(
                HTTPStatus.OK,
                {"ok": True, "repoRoot": str(REPO_ROOT), "port": port},
            )
            return

        if path == "/api/site":
            if not SITE_JSON_PATH.is_file():
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "data/site.json not found."})
                return
            try:
                data = json.loads(SITE_JSON_PATH.read_text(encoding="utf-8"))
                self.send_json(HTTPStatus.OK, data)
            except (OSError, json.JSONDecodeError) as exc:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
            return

        if path == "/api/pins":
            if not PINS_JSON_PATH.is_file():
                self.send_json(HTTPStatus.OK, [])
                return
            try:
                data = json.loads(PINS_JSON_PATH.read_text(encoding="utf-8"))
                self.send_json(HTTPStatus.OK, data)
            except (OSError, json.JSONDecodeError) as exc:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
            return

        if path == "/api/essays":
            self.send_json(HTTPStatus.OK, list_all_essays())
            return

        if path.startswith("/api/essays/"):
            raw_slug = unquote(path[len("/api/essays/") :])
            try:
                slug = validate_slug(raw_slug)
                target = ensure_within(ESSAYS_DIR, ESSAYS_DIR / f"{slug}.md")
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return
            if not target.is_file():
                self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Essay '{slug}' not found."})
                return
            self.send_json(HTTPStatus.OK, read_essay_record(target, include_body=True))
            return

        if path == "/api/github/status":
            self.send_json(HTTPStatus.OK, get_github_status())
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown API endpoint: {path}"})

    def handle_api_put(self, path: str) -> None:
        try:
            payload = self.read_json_body()
        except OverflowError as exc:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": str(exc)})
            return
        except ValueError as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/site":
            try:
                cleaned = validate_site_payload(payload)
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return
            with WRITE_LOCK:
                DATA_DIR.mkdir(parents=True, exist_ok=True)
                SITE_JSON_PATH.write_text(
                    json.dumps(cleaned, indent=2, ensure_ascii=False) + "\n",
                    encoding="utf-8",
                )
            self.send_json(HTTPStatus.OK, cleaned)
            return

        if path == "/api/pins":
            try:
                cleaned_pins = validate_pins_payload(payload)
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return
            with WRITE_LOCK:
                DATA_DIR.mkdir(parents=True, exist_ok=True)
                PINS_JSON_PATH.write_text(
                    json.dumps(cleaned_pins, indent=2, ensure_ascii=False) + "\n",
                    encoding="utf-8",
                )
            self.send_json(HTTPStatus.OK, cleaned_pins)
            return

        if path.startswith("/api/essays/"):
            raw_slug = unquote(path[len("/api/essays/") :])
            if not isinstance(payload, dict):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Essay payload must be a JSON object."})
                return
            try:
                slug = validate_slug(raw_slug)
                existing_path = ensure_within(ESSAYS_DIR, ESSAYS_DIR / f"{slug}.md")
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            if not existing_path.is_file():
                self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Essay '{slug}' not found."})
                return

            title = str(payload.get("title") or "").strip()
            if not title:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Title is required and cannot be empty."},
                )
                return

            try:
                date_str = validate_date(payload.get("date"))
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            summary = str(payload.get("summary") or "").strip()
            tags = normalize_tags(payload.get("tags"))
            draft = bool(payload.get("draft", False))
            body = str(payload.get("body") or "")

            new_slug_raw = payload.get("newSlug")
            target_slug = slug
            if isinstance(new_slug_raw, str) and new_slug_raw.strip() and new_slug_raw.strip() != slug:
                try:
                    target_slug = validate_slug(new_slug_raw)
                except ValueError as exc:
                    self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return

            try:
                target_path = ensure_within(ESSAYS_DIR, ESSAYS_DIR / f"{target_slug}.md")
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            content = serialize_essay_markdown(
                title=title,
                date_str=date_str,
                tags=tags,
                summary=summary,
                draft=draft,
                body=body,
            )

            with WRITE_LOCK:
                if target_slug != slug and target_path.exists():
                    self.send_json(
                        HTTPStatus.CONFLICT,
                        {"error": f"Cannot rename: essay '{target_slug}' already exists."},
                    )
                    return
                target_path.write_text(content, encoding="utf-8")
                if target_slug != slug and existing_path.exists():
                    existing_path.unlink()
                idx_result = run_build_essays_index()

            record = read_essay_record(target_path, include_body=True)
            record["indexRebuilt"] = idx_result["ok"]
            self.send_json(HTTPStatus.OK, record)
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown API endpoint: {path}"})

    def handle_api_post(self, path: str) -> None:
        try:
            payload = self.read_json_body()
        except OverflowError as exc:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": str(exc)})
            return
        except ValueError as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/essays":
            if not isinstance(payload, dict):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Essay payload must be a JSON object."})
                return
            title = str(payload.get("title") or "").strip()
            if not title:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Title is required and cannot be empty."},
                )
                return
            try:
                date_str = validate_date(payload.get("date"))
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            raw_slug = str(payload.get("slug") or "").strip()
            if raw_slug:
                try:
                    slug = validate_slug(raw_slug)
                except ValueError as exc:
                    self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return
            else:
                slug = f"{date_str}-{slugify_title(title)}"

            try:
                ESSAYS_DIR.mkdir(parents=True, exist_ok=True)
                target_path = ensure_within(ESSAYS_DIR, ESSAYS_DIR / f"{slug}.md")
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            summary = str(payload.get("summary") or "").strip()
            tags = normalize_tags(payload.get("tags"))
            draft = bool(payload.get("draft", False))
            body = str(payload.get("body") or "")

            content = serialize_essay_markdown(
                title=title,
                date_str=date_str,
                tags=tags,
                summary=summary,
                draft=draft,
                body=body,
            )

            with WRITE_LOCK:
                if target_path.exists():
                    self.send_json(
                        HTTPStatus.CONFLICT,
                        {"error": f"An essay with slug '{slug}' already exists. Choose a different title or custom slug."},
                    )
                    return
                target_path.write_text(content, encoding="utf-8")
                idx_result = run_build_essays_index()

            record = read_essay_record(target_path, include_body=True)
            record["indexRebuilt"] = idx_result["ok"]
            self.send_json(HTTPStatus.CREATED, record)
            return

        if path == "/api/upload":
            if not isinstance(payload, dict):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Upload payload must be a JSON object."})
                return
            filename = str(payload.get("filename") or "image").strip()
            data_url = str(payload.get("dataUrl") or "").strip()
            m = DATA_URL_RE.match(data_url)
            if not m:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Invalid dataUrl. Expected a base64-encoded image data URI."},
                )
                return
            mime = m.group(1).lower()
            b64_data = re.sub(r"\s+", "", m.group(2))
            if mime not in ALLOWED_UPLOAD_MIMES:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": f"Unsupported image MIME type '{mime}'. Allowed: PNG, JPG, GIF, WEBP, SVG."},
                )
                return
            try:
                raw_bytes = base64.b64decode(b64_data, validate=True)
            except (binascii.Error, ValueError):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Malformed base64 image data."})
                return

            if len(raw_bytes) == 0:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Uploaded image is empty."})
                return
            if len(raw_bytes) > MAX_UPLOAD_BYTES:
                self.send_json(
                    HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                    {"error": "Image exceeds maximum allowed size of 8 MB."},
                )
                return

            orig_name = Path(filename).name
            orig_stem = Path(orig_name).stem
            orig_ext = Path(orig_name).suffix.lower()
            ext = orig_ext if orig_ext in ALLOWED_UPLOAD_EXTS else ALLOWED_UPLOAD_MIMES[mime]
            # Keep extension consistent with mime for safety
            if mime == "image/svg+xml":
                ext = ".svg"
            elif mime == "image/png":
                ext = ".png"
            elif mime in ("image/jpeg", "image/jpg") and ext not in (".jpg", ".jpeg"):
                ext = ".jpg"
            elif mime == "image/gif":
                ext = ".gif"
            elif mime == "image/webp":
                ext = ".webp"

            safe_stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", orig_stem).strip("-_").lower()[:50]
            if not safe_stem:
                safe_stem = "upload"
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")

            with WRITE_LOCK:
                UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
                candidate = f"{stamp}-{safe_stem}{ext}"
                dest = ensure_within(UPLOADS_DIR, UPLOADS_DIR / candidate)
                counter = 1
                while dest.exists():
                    candidate = f"{stamp}-{safe_stem}-{counter}{ext}"
                    dest = ensure_within(UPLOADS_DIR, UPLOADS_DIR / candidate)
                    counter += 1
                dest.write_bytes(raw_bytes)

            self.send_json(
                HTTPStatus.CREATED,
                {
                    "ok": True,
                    "path": f"assets/uploads/{candidate}",
                    "filename": candidate,
                    "bytes": len(raw_bytes),
                },
            )
            return

        if path == "/api/rebuild-index":
            with WRITE_LOCK:
                result = run_build_essays_index()
            status = HTTPStatus.OK if result["ok"] else HTTPStatus.INTERNAL_SERVER_ERROR
            self.send_json(status, result)
            return

        if path == "/api/github/pull":
            with WRITE_LOCK:
                rc_st, out_st, _ = run_cmd(["git", "status", "--porcelain"], timeout=5)
                if rc_st != 0:
                    self.send_json(
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                        {"ok": False, "error": "Failed to inspect git status."},
                    )
                    return
                if out_st.strip():
                    self.send_json(
                        HTTPStatus.CONFLICT,
                        {
                            "ok": False,
                            "error": "Working tree has uncommitted local changes. Commit & publish your changes before pulling.",
                        },
                    )
                    return

                rc_br, out_br, _ = run_cmd(["git", "branch", "--show-current"], timeout=5)
                branch = out_br.strip() if rc_br == 0 and out_br.strip() else "main"

                rc_pull, out_pull, err_pull = run_cmd(
                    ["git", "pull", "--rebase", "origin", branch], timeout=45
                )
                idx_result = run_build_essays_index() if rc_pull == 0 else None

            output = "\n".join(part for part in [out_pull.strip(), err_pull.strip()] if part)
            if rc_pull != 0:
                self.send_json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    {
                        "ok": False,
                        "branch": branch,
                        "error": f"git pull --rebase failed (exit {rc_pull}).",
                        "output": output,
                    },
                )
                return

            self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "branch": branch,
                    "output": output or "Already up to date.",
                    "indexOutput": idx_result["stdout"] if idx_result else "",
                },
            )
            return

        if path == "/api/github/publish":
            raw_msg = payload.get("message") if isinstance(payload, dict) else ""
            commit_msg = (
                str(raw_msg).strip()
                if isinstance(raw_msg, str) and raw_msg.strip()
                else "Update site content via Website 1.0 Studio"
            )
            logs: list[str] = []

            with WRITE_LOCK:
                # 1. Inspect configured repo-local user.email (preserve existing config)
                rc_email, out_email, _ = run_cmd(["git", "config", "user.email"], timeout=5)
                if rc_email == 0 and out_email.strip():
                    logs.append(f"git user.email: {out_email.strip()}")

                # 2. Rebuild essays/index.json first to validate all essays
                idx1 = run_build_essays_index()
                if idx1["stdout"]:
                    logs.append(idx1["stdout"])
                if not idx1["ok"]:
                    err_text = idx1["stderr"] or "Failed to build essays/index.json"
                    logs.append(err_text)
                    self.send_json(
                        HTTPStatus.BAD_REQUEST,
                        {
                            "ok": False,
                            "error": f"Essay index validation failed: {err_text}",
                            "output": "\n".join(logs),
                        },
                    )
                    return

                # 3. Stage changes
                rc_add, out_add, err_add = run_cmd(["git", "add", "-A"], timeout=15)
                if rc_add != 0:
                    logs.append(err_add.strip() or out_add.strip())
                    self.send_json(
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                        {
                            "ok": False,
                            "error": "Failed to stage changes with git add -A.",
                            "output": "\n".join(logs),
                        },
                    )
                    return

                # Check if anything is staged
                rc_diff, _, _ = run_cmd(["git", "diff", "--cached", "--quiet"], timeout=5)
                committed = False
                if rc_diff != 0:
                    rc_commit, out_commit, err_commit = run_cmd(
                        ["git", "commit", "-m", commit_msg], timeout=20
                    )
                    if out_commit.strip():
                        logs.append(out_commit.strip())
                    if err_commit.strip():
                        logs.append(err_commit.strip())
                    if rc_commit != 0:
                        self.send_json(
                            HTTPStatus.INTERNAL_SERVER_ERROR,
                            {
                                "ok": False,
                                "error": "git commit failed.",
                                "output": "\n".join(logs),
                            },
                        )
                        return
                    committed = True

                    # Refresh essays/index.json to pick up the brand-new commit timestamp and amend if updated
                    idx2 = run_build_essays_index()
                    if idx2["ok"]:
                        rc_idx_diff, _, _ = run_cmd(
                            ["git", "diff", "--quiet", "--", "essays/index.json"], timeout=5
                        )
                        if rc_idx_diff != 0:
                            run_cmd(["git", "add", "essays/index.json"], timeout=10)
                            rc_am, out_am, err_am = run_cmd(
                                ["git", "commit", "--amend", "--no-edit"], timeout=20
                            )
                            if rc_am == 0:
                                logs.append("Refreshed essays/index.json with new commit timestamp.")
                            else:
                                logs.append(err_am.strip() or out_am.strip())
                else:
                    logs.append("No new local changes to commit.")

                rc_hash, out_hash, _ = run_cmd(["git", "rev-parse", "--short", "HEAD"], timeout=5)
                commit_hash = out_hash.strip() if rc_hash == 0 else ""

                rc_br, out_br, _ = run_cmd(["git", "branch", "--show-current"], timeout=5)
                branch = out_br.strip() if rc_br == 0 and out_br.strip() else "main"

                # 4. Push to origin
                rc_push, out_push, err_push = run_cmd(
                    ["git", "push", "origin", branch], timeout=60
                )
                if out_push.strip():
                    logs.append(out_push.strip())
                if err_push.strip():
                    logs.append(err_push.strip())

            site_repo = essay_builder.load_repo_metadata()
            pages_url = f"https://{site_repo['owner']}.github.io/{site_repo['name']}/"

            if rc_push != 0:
                self.send_json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    {
                        "ok": False,
                        "committed": committed,
                        "pushed": False,
                        "commitHash": commit_hash,
                        "branch": branch,
                        "message": commit_msg,
                        "error": f"git push origin {branch} failed (exit {rc_push}).",
                        "output": "\n".join(logs),
                        "pagesUrl": pages_url,
                    },
                )
                return

            self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "committed": committed,
                    "pushed": True,
                    "commitHash": commit_hash,
                    "branch": branch,
                    "message": commit_msg,
                    "output": "\n".join(logs),
                    "pagesUrl": pages_url,
                },
            )
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown API endpoint: {path}"})

    def handle_api_delete(self, path: str) -> None:
        if path.startswith("/api/essays/"):
            raw_slug = unquote(path[len("/api/essays/") :])
            try:
                slug = validate_slug(raw_slug)
                target = ensure_within(ESSAYS_DIR, ESSAYS_DIR / f"{slug}.md")
            except ValueError as exc:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            with WRITE_LOCK:
                if not target.is_file():
                    self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Essay '{slug}' not found."})
                    return
                target.unlink()
                idx_result = run_build_essays_index()

            self.send_json(
                HTTPStatus.OK,
                {"ok": True, "slug": slug, "indexRebuilt": idx_result["ok"]},
            )
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown API endpoint: {path}"})


def main(argv: list[str] | None = None) -> int:
    # Ensure modern MIME types are registered
    mimetypes.add_type("image/svg+xml", ".svg")
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("text/markdown; charset=utf-8", ".md")

    default_port = 4173
    env_port = os.environ.get("PORT")
    if env_port and env_port.isdigit():
        default_port = int(env_port)

    parser = argparse.ArgumentParser(
        description="Run Website 1.0 Studio local editor & live preview server on 127.0.0.1."
    )
    parser.add_argument(
        "--port",
        type=int,
        default=default_port,
        help=f"Port to listen on (default: {default_port})",
    )
    parser.add_argument(
        "--open",
        dest="open_browser",
        action="store_true",
        help="Open the Studio URL in the default browser after startup.",
    )
    parser.add_argument(
        "--no-open",
        dest="open_browser",
        action="store_false",
        help="Do not automatically open the browser.",
    )
    parser.set_defaults(open_browser=False)
    args = parser.parse_args(argv)

    if args.port < 1 or args.port > 65535:
        print("Error: --port must be between 1 and 65535.", file=sys.stderr)
        return 1

    try:
        httpd = StudioHTTPServer(("127.0.0.1", args.port), StudioRequestHandler)
    except OSError as exc:
        print(f"Error: Could not bind to 127.0.0.1:{args.port}: {exc}", file=sys.stderr)
        return 1

    studio_url = f"http://127.0.0.1:{args.port}/editor/"
    preview_url = f"http://127.0.0.1:{args.port}/"

    print("", flush=True)
    print("  Website 1.0 Studio", flush=True)
    print("  ─────────────────────────────────────────────", flush=True)
    print(f"  Studio Editor:     {studio_url}", flush=True)
    print(f"  Live Site Preview: {preview_url}", flush=True)
    print(f"  Repo Root:         {REPO_ROOT}", flush=True)
    print("  Press Ctrl+C to stop.", flush=True)
    print("", flush=True)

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
