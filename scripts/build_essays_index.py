#!/usr/bin/env python3
"""Build readings/index.json, essays/index.json, and projects/index.json from Markdown files and Git metadata."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any
from xml.sax.saxutils import escape as xml_escape


REPO_ROOT = Path(__file__).resolve().parent.parent
UPLOADS_DIR = REPO_ROOT / "assets" / "uploads"
UPLOAD_REF_RE = re.compile(r"assets/uploads/([A-Za-z0-9._-]+)")
READINGS_DIR = REPO_ROOT / "readings"
READINGS_INDEX_PATH = READINGS_DIR / "index.json"
ESSAYS_DIR = REPO_ROOT / "essays"
ESSAYS_INDEX_PATH = ESSAYS_DIR / "index.json"
PROJECTS_DIR = REPO_ROOT / "projects"
PROJECTS_INDEX_PATH = PROJECTS_DIR / "index.json"
SITE_CONFIG_PATH = REPO_ROOT / "data" / "site.json"
FEED_PATH = REPO_ROOT / "feed.xml"

DEFAULT_REPO = {
    "owner": "kenmiltonpanedatamog",
    "name": "Website1.0",
    "branch": "main",
}

COLLECTIONS: dict[str, dict[str, Any]] = {
    "readings": {
        "dir": READINGS_DIR,
        "index_path": READINGS_INDEX_PATH,
        "prefix": "readings",
        "list_key": "readings",
        "label": "Reading",
        "include_link": False,
        "include_reading_meta": True,
    },
    "essays": {
        "dir": ESSAYS_DIR,
        "index_path": ESSAYS_INDEX_PATH,
        "prefix": "essays",
        "list_key": "essays",
        "label": "Essay",
        "include_link": False,
        "include_reading_meta": False,
    },
    "projects": {
        "dir": PROJECTS_DIR,
        "index_path": PROJECTS_INDEX_PATH,
        "prefix": "projects",
        "list_key": "projects",
        "label": "Project",
        "include_link": True,
        "include_reading_meta": False,
    },
}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FRONTMATTER_KEY_RE = re.compile(r"^([A-Za-z0-9_-]+)\s*:\s*(.*)$")


def load_repo_metadata() -> dict[str, str]:
    repo = dict(DEFAULT_REPO)
    if SITE_CONFIG_PATH.is_file():
        try:
            site_data = json.loads(SITE_CONFIG_PATH.read_text(encoding="utf-8"))
            gh = site_data.get("github")
            if isinstance(gh, dict):
                for src_key, dst_key in (("owner", "owner"), ("repo", "name"), ("branch", "branch")):
                    val = gh.get(src_key)
                    if isinstance(val, str) and val.strip():
                        repo[dst_key] = val.strip()
        except (OSError, json.JSONDecodeError):
            pass
    return repo


def validate_date(date_val: Any) -> str:
    if not isinstance(date_val, str) or not DATE_RE.match(date_val.strip()):
        raise ValueError("A valid date in YYYY-MM-DD format is required.")
    cleaned = date_val.strip()
    try:
        datetime.strptime(cleaned, "%Y-%m-%d")
    except ValueError as exc:
        raise ValueError(f"Invalid calendar date '{cleaned}'.") from exc
    return cleaned


def unquote_yaml_scalar(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        inner = value[1:-1]
        if value[0] == '"':
            return (
                inner.replace(r"\"", '"')
                .replace(r"\\", "\\")
                .replace(r"\n", "\n")
                .replace(r"\t", "\t")
            )
        return inner.replace("''", "'")
    return value


def parse_inline_list(value: str) -> list[str]:
    inner = value.strip()[1:-1].strip()
    if not inner:
        return []
    items: list[str] = []
    current: list[str] = []
    quote: str | None = None
    escaped = False
    for ch in inner:
        if escaped:
            current.append(ch)
            escaped = False
        elif quote:
            if ch == "\\" and quote == '"':
                escaped = True
            elif ch == quote:
                quote = None
            current.append(ch)
        elif ch in ("'", '"'):
            quote = ch
            current.append(ch)
        elif ch == ",":
            token = unquote_yaml_scalar("".join(current))
            if token:
                items.append(token)
            current = []
        else:
            current.append(ch)
    token = unquote_yaml_scalar("".join(current))
    if token:
        items.append(token)
    return items


def parse_yaml_frontmatter(raw_text: str) -> tuple[dict[str, Any], str]:
    lines = raw_text.lstrip("\ufeff").splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("Missing opening YAML frontmatter delimiter '---' on line 1")

    end_idx = next(
        (idx for idx in range(1, len(lines)) if lines[idx].strip() in ("---", "...")),
        None,
    )
    if end_idx is None:
        raise ValueError("Missing closing YAML frontmatter delimiter '---'")

    fm_lines = lines[1:end_idx]
    body = "\n".join(lines[end_idx + 1 :]).lstrip("\n")
    data: dict[str, Any] = {}
    i = 0

    while i < len(fm_lines):
        line = fm_lines[i]
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            i += 1
            continue

        match = FRONTMATTER_KEY_RE.match(line)
        if not match:
            raise ValueError(f"Malformed frontmatter line: {line!r}")

        key, raw_val = match.group(1).strip(), match.group(2).strip()

        if raw_val == "":
            items: list[str] = []
            j = i + 1
            while j < len(fm_lines):
                nxt = fm_lines[j]
                if not nxt.strip() or nxt.strip().startswith("#"):
                    j += 1
                    continue
                list_match = re.match(r"^\s*-\s+(.*)$", nxt)
                if not list_match:
                    break
                token = unquote_yaml_scalar(list_match.group(1))
                if token:
                    items.append(token)
                j += 1
            data[key] = items if items else ""
            i = j
        elif raw_val in ("|", ">", "|-", ">-"):
            block_lines: list[str] = []
            j = i + 1
            base_indent: int | None = None
            while j < len(fm_lines):
                nxt = fm_lines[j]
                if not nxt.strip():
                    block_lines.append("")
                    j += 1
                    continue
                indent = len(nxt) - len(nxt.lstrip(" "))
                if indent == 0:
                    break
                if base_indent is None:
                    base_indent = indent
                block_lines.append(nxt[min(indent, base_indent) :])
                j += 1
            data[key] = (
                " ".join(part.strip() for part in block_lines if part.strip())
                if raw_val.startswith(">")
                else "\n".join(block_lines).strip()
            )
            i = j
        elif raw_val.startswith("[") and raw_val.endswith("]"):
            data[key] = parse_inline_list(raw_val)
            i += 1
        else:
            data[key] = unquote_yaml_scalar(raw_val)
            i += 1

    return data, body


def parse_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("true", "yes", "1", "on")
    return False


def strip_markdown(text: str) -> str:
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    text = re.sub(r"\[\^[^\]]+\]", "", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"(\*\*|__|~~|==)(.*?)\1", r"\2", text)
    text = re.sub(r"(?<!\w)[*_]([^*_]+)[*_](?!\w)", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def derive_summary(body: str, max_chars: int = 160) -> str:
    cleaned = re.sub(r"(```|~~~).*?\1", "", body, flags=re.DOTALL)
    for block in re.split(r"\n\s*\n", cleaned):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        first = lines[0]
        if (
            first[0] in ("#", ">", "|")
            or re.match(r"^([-*_])\1{2,}$", first)
            or re.match(r"^\[\^[^\]]+\]:", first)
            or re.match(r"^(?:[-*+]|\d+\.)\s+", first)
        ):
            continue
        plain = strip_markdown(" ".join(lines))
        if not plain:
            continue
        if len(plain) <= max_chars:
            return plain
        truncated = plain[: max_chars - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
        return f"{truncated}…"
    return ""


def count_words(body: str) -> int:
    cleaned = re.sub(r"```[^\n]*", "", body)
    cleaned = re.sub(r"<!--.*?-->", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"^\[\^[^\]]+\]:\s*", "", cleaned, flags=re.MULTILINE)
    return len(re.findall(r"\b[\w'-]+\b", strip_markdown(cleaned)))


def extract_wikilinks(body: str) -> list[str]:
    seen: set[str] = set()
    targets: list[str] = []
    for raw in re.findall(r"\[\[([^\]]+)\]\]", body):
        target = raw.split("|", 1)[0].strip()
        key = target.lower()
        if target and key not in seen:
            seen.add(key)
            targets.append(target)
    return targets


def get_git_metadata(rel_path: str) -> tuple[str, str] | None:
    try:
        proc = subprocess.run(
            ["git", "log", "-1", "--format=%cI%n%h", "--", rel_path],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return None
    if proc.returncode != 0:
        return None
    lines = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    return (lines[0], lines[1]) if len(lines) >= 2 else None


def iso_to_epoch(iso_str: str) -> float:
    try:
        return datetime.fromisoformat(iso_str.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def list_collection_files(collection_dir: Path) -> list[Path]:
    if not collection_dir.is_dir():
        return []
    return sorted(
        p
        for p in collection_dir.glob("*.md")
        if p.is_file() and p.name.lower() != "readme.md" and not p.name.startswith("_")
    )


def sort_collection_records(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    items.sort(key=lambda item: item["file"])
    items.sort(key=lambda item: iso_to_epoch(item["lastEdited"]), reverse=True)
    items.sort(key=lambda item: item["date"], reverse=True)
    return items


def read_collection_record(
    path: Path,
    *,
    rel_prefix: str,
    include_link: bool = False,
    include_reading_meta: bool = False,
    include_body: bool = False,
    include_draft_field: bool = True,
    strict: bool = False,
    derive_missing_summary: bool = False,
) -> dict[str, Any]:
    raw_text = path.read_text(encoding="utf-8")
    rel_path = f"{rel_prefix}/{path.name}"

    if strict:
        frontmatter, body = parse_yaml_frontmatter(raw_text)
        raw_title = frontmatter.get("title")
        if not isinstance(raw_title, str) or not raw_title.strip():
            raise ValueError("Missing or empty required frontmatter field 'title'")
        title = raw_title.strip()
        date_val = validate_date(frontmatter.get("date"))
    else:
        try:
            frontmatter, body = parse_yaml_frontmatter(raw_text)
        except ValueError:
            frontmatter, body = {}, raw_text
        title = str(frontmatter.get("title") or path.stem).strip()
        date_val = str(frontmatter.get("date") or "").strip()

    raw_summary = frontmatter.get("summary")
    summary = raw_summary.strip() if isinstance(raw_summary, str) else ""
    if not summary and derive_missing_summary:
        summary = derive_summary(body)

    draft = parse_bool(frontmatter.get("draft", False))
    git_meta = get_git_metadata(rel_path)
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
        "lastEdited": last_edited,
        "lastEditedSource": last_edited_source,
        "lastCommit": last_commit,
        "summary": summary,
        "wordCount": count_words(body),
        "links": extract_wikilinks(body),
    }
    if include_draft_field:
        record["draft"] = draft
    if include_link:
        raw_link = frontmatter.get("link") or frontmatter.get("url") or ""
        record["link"] = raw_link.strip() if isinstance(raw_link, str) else ""
        record["pinned"] = parse_bool(frontmatter.get("pinned", False))
    if include_reading_meta:
        raw_period = (
            frontmatter.get("readingPeriod")
            or frontmatter.get("reading_period")
            or frontmatter.get("period")
            or ""
        )
        record["readingPeriod"] = raw_period.strip() if isinstance(raw_period, str) else str(raw_period).strip()
        raw_sources = frontmatter.get("sources") or frontmatter.get("source") or []
        if isinstance(raw_sources, list):
            record["sources"] = [str(s).strip() for s in raw_sources if str(s).strip()]
        elif isinstance(raw_sources, str) and raw_sources.strip():
            record["sources"] = [raw_sources.strip()]
        else:
            record["sources"] = []
    if include_body:
        record["body"] = body
        record["raw"] = raw_text
    return record


def list_collection_records(collection_key: str) -> list[dict[str, Any]]:
    spec = COLLECTIONS[collection_key]
    items = [
        read_collection_record(
            path,
            rel_prefix=spec["prefix"],
            include_link=spec["include_link"],
            include_reading_meta=spec.get("include_reading_meta", False),
            include_body=False,
        )
        for path in list_collection_files(spec["dir"])
    ]
    return sort_collection_records(items)


def build_collection_index(
    collection_key: str,
    *,
    include_drafts: bool = False,
    skip_invalid: bool = False,
) -> tuple[bool, int, list[str], list[str]]:
    spec = COLLECTIONS[collection_key]
    collection_dir: Path = spec["dir"]
    index_path: Path = spec["index_path"]
    label_lower = spec["label"].lower()
    collection_dir.mkdir(parents=True, exist_ok=True)

    items: list[dict[str, Any]] = []
    stdout_lines: list[str] = []
    stderr_lines: list[str] = []
    errors: list[str] = []

    for path in list_collection_files(collection_dir):
        rel_path = f"{spec['prefix']}/{path.name}"
        try:
            record = read_collection_record(
                path,
                rel_prefix=spec["prefix"],
                include_link=spec["include_link"],
                include_reading_meta=spec.get("include_reading_meta", False),
                include_body=False,
                include_draft_field=True,
                strict=True,
                derive_missing_summary=True,
            )
            if record.pop("draft", False) and not include_drafts:
                continue
            items.append(record)
        except ValueError as exc:
            msg = f"{rel_path}: {exc}"
            if skip_invalid:
                stderr_lines.append(f"Warning: skipping invalid {label_lower} {msg}")
            else:
                errors.append(msg)

    if errors:
        stderr_lines.extend(f"Error: {err}" for err in errors)
        return False, 0, stdout_lines, stderr_lines

    sort_collection_records(items)
    generated_at = (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )
    payload = {
        "generatedAt": generated_at,
        "repo": load_repo_metadata(),
        spec["list_key"]: items,
    }
    index_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    git_count = sum(1 for item in items if item["lastEditedSource"] == "git")
    fs_count = len(items) - git_count
    noun = label_lower if len(items) == 1 else f"{label_lower}s"
    stdout_lines.append(
        f"Wrote {index_path} with {len(items)} {noun} "
        f"({git_count} git-timestamped, {fs_count} filesystem fallback)."
    )
    return True, len(items), stdout_lines, stderr_lines


def build_atom_feed(all_items: list[dict[str, Any]]) -> str:
    repo = load_repo_metadata()
    base_url = f"https://{repo['owner']}.github.io/{repo['name']}/"
    site_title = "Ken"
    if SITE_CONFIG_PATH.is_file():
        try:
            site_data = json.loads(SITE_CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(site_data.get("siteTitle"), str) and site_data["siteTitle"].strip():
                site_title = site_data["siteTitle"].strip()
        except (OSError, json.JSONDecodeError):
            pass

    sorted_items = sort_collection_records([dict(item) for item in all_items])
    updated_at = (
        sorted_items[0]["lastEdited"]
        if sorted_items and sorted_items[0].get("lastEdited")
        else datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    )

    entries: list[str] = []
    for item in sorted_items:
        route = item.get("_route", "essay")
        entry_url = f"{base_url}{route}?slug={item['slug']}"
        entry_updated = item.get("lastEdited") or f"{item['date']}T00:00:00Z"
        summary = item.get("summary") or ""
        entries.append(
            "  <entry>\n"
            f"    <title>{xml_escape(item['title'])}</title>\n"
            f"    <id>{xml_escape(entry_url)}</id>\n"
            f"    <link href=\"{xml_escape(entry_url)}\" />\n"
            f"    <published>{xml_escape(item['date'] + 'T00:00:00Z')}</published>\n"
            f"    <updated>{xml_escape(entry_updated)}</updated>\n"
            f"    <category term=\"{xml_escape(route)}\" />\n"
            f"    <summary>{xml_escape(summary)}</summary>\n"
            "  </entry>"
        )

    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<feed xmlns="http://www.w3.org/2005/Atom">\n'
        f"  <title>{xml_escape(site_title)}</title>\n"
        f"  <id>{xml_escape(base_url)}</id>\n"
        f"  <link href=\"{xml_escape(base_url)}\" />\n"
        f"  <link href=\"{xml_escape(base_url + 'feed.xml')}\" rel=\"self\" />\n"
        f"  <updated>{xml_escape(updated_at)}</updated>\n"
        + ("\n".join(entries) + "\n" if entries else "")
        + "</feed>\n"
    )


def build_all_indexes(
    *, include_drafts: bool = False, skip_invalid: bool = False
) -> dict[str, Any]:
    all_ok = True
    stdout_lines: list[str] = []
    stderr_lines: list[str] = []
    counts: dict[str, int] = {}
    feed_items: list[dict[str, Any]] = []
    route_map = {"readings": "reading", "essays": "essay", "projects": "project"}

    for key in ("readings", "essays", "projects"):
        ok, count, out, err = build_collection_index(
            key, include_drafts=include_drafts, skip_invalid=skip_invalid
        )
        all_ok = all_ok and ok
        counts[key] = count
        stdout_lines.extend(out)
        stderr_lines.extend(err)
        if ok:
            spec = COLLECTIONS[key]
            try:
                idx_data = json.loads(spec["index_path"].read_text(encoding="utf-8"))
                for item in idx_data.get(spec["list_key"], []):
                    feed_items.append({**item, "_route": route_map[key]})
            except (OSError, json.JSONDecodeError):
                pass

    if all_ok:
        FEED_PATH.write_text(build_atom_feed(feed_items), encoding="utf-8")
        noun = "entry" if len(feed_items) == 1 else "entries"
        stdout_lines.append(f"Wrote {FEED_PATH} with {len(feed_items)} {noun}.")

    return {
        "ok": all_ok,
        "returncode": 0 if all_ok else 1,
        "stdout": "\n".join(stdout_lines),
        "stderr": "\n".join(stderr_lines),
        "readingCount": counts.get("readings", 0),
        "essayCount": counts.get("essays", 0),
        "projectCount": counts.get("projects", 0),
    }


def build_index(include_drafts: bool = False, skip_invalid: bool = False) -> int:
    res = build_all_indexes(include_drafts=include_drafts, skip_invalid=skip_invalid)
    if res["stdout"]:
        print(res["stdout"])
    if res["stderr"]:
        print(res["stderr"], file=sys.stderr)
    return res["returncode"]


def extract_upload_refs(text: str) -> set[str]:
    return set(UPLOAD_REF_RE.findall(text or ""))


def find_referenced_uploads() -> set[str]:
    refs: set[str] = set()
    scan_paths: list[Path] = [
        REPO_ROOT / "data" / "site.json",
        REPO_ROOT / "data" / "notes.json",
        REPO_ROOT / "README.md",
    ]
    scan_paths.extend(REPO_ROOT.glob("*.html"))
    for folder in (READINGS_DIR, ESSAYS_DIR, PROJECTS_DIR):
        if folder.is_dir():
            scan_paths.extend(folder.glob("*.md"))
    for path in scan_paths:
        if path.is_file():
            try:
                refs.update(extract_upload_refs(path.read_text(encoding="utf-8", errors="ignore")))
            except OSError:
                pass
    return refs


def prune_unused_uploads(
    min_age_seconds: float = 0.0, force_candidates: set[str] | None = None
) -> list[str]:
    if not UPLOADS_DIR.is_dir():
        return []
    referenced = find_referenced_uploads()
    forced = force_candidates or set()
    now = time.time()
    deleted: list[str] = []

    for path in sorted(UPLOADS_DIR.iterdir()):
        if not path.is_file() or path.name == ".gitkeep" or path.name.startswith("."):
            continue
        if path.name in referenced:
            continue
        age_ok = min_age_seconds <= 0 or (now - path.stat().st_mtime) >= min_age_seconds
        if path.name in forced or age_ok:
            try:
                path.unlink()
                deleted.append(f"assets/uploads/{path.name}")
            except OSError:
                pass
    return deleted


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build readings/index.json, essays/index.json, and projects/index.json from Markdown and Git history."
    )
    parser.add_argument(
        "--include-drafts",
        action="store_true",
        help="Include items marked with 'draft: true' in frontmatter.",
    )
    parser.add_argument(
        "--skip-invalid",
        action="store_true",
        help="Warn and skip invalid items instead of exiting non-zero.",
    )
    parser.add_argument(
        "--prune-uploads",
        action="store_true",
        help="Delete unused files in assets/uploads/ that are not referenced by any content file.",
    )
    args = parser.parse_args(argv)
    if args.prune_uploads:
        removed = prune_unused_uploads(min_age_seconds=0.0)
        print(f"Pruned {len(removed)} unused upload(s).")
        for rel in removed:
            print(f"  deleted: {rel}")
    return build_index(include_drafts=args.include_drafts, skip_invalid=args.skip_invalid)


if __name__ == "__main__":
    raise SystemExit(main())
