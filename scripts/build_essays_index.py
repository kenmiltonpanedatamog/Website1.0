#!/usr/bin/env python3
"""Build essays/index.json from Markdown essays with YAML frontmatter and Git metadata."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sys
from typing import Any


REPO_ROOT = Path(__file__).resolve().parent.parent
ESSAYS_DIR = REPO_ROOT / "essays"
INDEX_PATH = ESSAYS_DIR / "index.json"
SITE_CONFIG_PATH = REPO_ROOT / "data" / "site.json"

DEFAULT_REPO = {
    "owner": "kenmiltonpanedatamog",
    "name": "Website1.0",
    "branch": "main",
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
                if isinstance(gh.get("owner"), str) and gh["owner"].strip():
                    repo["owner"] = gh["owner"].strip()
                if isinstance(gh.get("repo"), str) and gh["repo"].strip():
                    repo["name"] = gh["repo"].strip()
                if isinstance(gh.get("branch"), str) and gh["branch"].strip():
                    repo["branch"] = gh["branch"].strip()
        except (OSError, json.JSONDecodeError):
            pass
    return repo


def unquote_yaml_scalar(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        inner = value[1:-1]
        if value[0] == '"':
            inner = (
                inner.replace(r"\"", '"')
                .replace(r"\\", "\\")
                .replace(r"\n", "\n")
                .replace(r"\t", "\t")
            )
        else:
            inner = inner.replace("''", "'")
        return inner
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
            continue
        if quote:
            if ch == "\\" and quote == '"':
                escaped = True
                current.append(ch)
            elif ch == quote:
                quote = None
                current.append(ch)
            else:
                current.append(ch)
        else:
            if ch in ("'", '"'):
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
    text = raw_text.lstrip("\ufeff")
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("Missing opening YAML frontmatter delimiter '---' on line 1")

    end_idx: int | None = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() in ("---", "..."):
            end_idx = idx
            break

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

        key = match.group(1).strip()
        raw_val = match.group(2).strip()

        if raw_val == "":
            # Could be a block list or empty value
            items: list[str] = []
            j = i + 1
            while j < len(fm_lines):
                next_line = fm_lines[j]
                next_stripped = next_line.strip()
                if not next_stripped or next_stripped.startswith("#"):
                    j += 1
                    continue
                if re.match(r"^\s*-\s+(.*)$", next_line):
                    item_val = re.match(r"^\s*-\s+(.*)$", next_line).group(1)  # type: ignore[union-attr]
                    token = unquote_yaml_scalar(item_val)
                    if token:
                        items.append(token)
                    j += 1
                else:
                    break
            data[key] = items if items else ""
            i = j
            continue

        if raw_val in ("|", ">", "|-", ">-"):
            block_lines: list[str] = []
            j = i + 1
            base_indent: int | None = None
            while j < len(fm_lines):
                next_line = fm_lines[j]
                if not next_line.strip():
                    block_lines.append("")
                    j += 1
                    continue
                indent = len(next_line) - len(next_line.lstrip(" "))
                if indent == 0:
                    break
                if base_indent is None:
                    base_indent = indent
                block_lines.append(next_line[min(indent, base_indent) :])
                j += 1
            joined = (
                " ".join(part.strip() for part in block_lines if part.strip())
                if raw_val.startswith(">")
                else "\n".join(block_lines).strip()
            )
            data[key] = joined
            i = j
            continue

        if raw_val.startswith("[") and raw_val.endswith("]"):
            data[key] = parse_inline_list(raw_val)
        else:
            data[key] = unquote_yaml_scalar(raw_val)
        i += 1

    return data, body


def parse_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in ("true", "yes", "1", "on"):
            return True
        if lowered in ("false", "no", "0", "off", ""):
            return False
    return False


def parse_tags(value: Any) -> list[str]:
    if value is None or value == "":
        return []
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str):
        return [part.strip() for part in value.split(",") if part.strip()]
    return []


def strip_markdown(text: str) -> str:
    # Remove HTML comments
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    # Replace images ![alt](url) -> alt
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    # Replace links [label](url) -> label
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    # Replace Obsidian wikilinks [[target|alias]] -> alias, [[target]] -> target
    text = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    # Remove footnote references [^1]
    text = re.sub(r"\[\^[^\]]+\]", "", text)
    # Strip inline code backticks
    text = re.sub(r"`([^`]+)`", r"\1", text)
    # Strip bold/italic/strikethrough/highlight markers
    text = re.sub(r"(\*\*|__|~~|==)(.*?)\1", r"\2", text)
    text = re.sub(r"(?<!\w)[*_]([^*_]+)[*_](?!\w)", r"\1", text)
    # Collapse whitespace
    return re.sub(r"\s+", " ", text).strip()


def derive_summary(body: str, max_chars: int = 160) -> str:
    # Remove fenced code blocks first
    cleaned = re.sub(r"```.*?```", "", body, flags=re.DOTALL)
    cleaned = re.sub(r"~~~.*?~~~", "", cleaned, flags=re.DOTALL)

    paragraphs = re.split(r"\n\s*\n", cleaned)
    for block in paragraphs:
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        first = lines[0]
        # Skip headings, callouts/blockquotes, horizontal rules, tables, footnote defs
        if first.startswith("#"):
            continue
        if first.startswith(">"):
            continue
        if re.match(r"^([-*_])\1{2,}$", first):
            continue
        if first.startswith("|"):
            continue
        if re.match(r"^\[\^[^\]]+\]:", first):
            continue
        if re.match(r"^[-*+]\s+", first) or re.match(r"^\d+\.\s+", first):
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
    # Exclude fenced code delimiters but keep code tokens; strip markdown syntax lightly
    cleaned = re.sub(r"```[^\n]*", "", body)
    cleaned = re.sub(r"<!--.*?-->", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"^\[\^[^\]]+\]:\s*", "", cleaned, flags=re.MULTILINE)
    plain = strip_markdown(cleaned)
    return len(re.findall(r"\b[\w'-]+\b", plain))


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
    if len(lines) < 2:
        return None
    return lines[0], lines[1]


def iso_to_epoch(iso_str: str) -> float:
    normalized = iso_str.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(normalized).timestamp()
    except ValueError:
        return 0.0


def build_index(include_drafts: bool = False, skip_invalid: bool = False) -> int:
    if not ESSAYS_DIR.is_dir():
        print(f"Error: essays directory not found at {ESSAYS_DIR}", file=sys.stderr)
        return 1

    md_files = sorted(
        p
        for p in ESSAYS_DIR.glob("*.md")
        if p.is_file()
        and p.name.lower() != "readme.md"
        and not p.name.startswith("_")
    )

    essays: list[dict[str, Any]] = []
    errors: list[str] = []

    for path in md_files:
        rel_path = f"essays/{path.name}"
        try:
            raw_text = path.read_text(encoding="utf-8")
            frontmatter, body = parse_yaml_frontmatter(raw_text)

            title = frontmatter.get("title")
            if not isinstance(title, str) or not title.strip():
                raise ValueError("Missing or empty required frontmatter field 'title'")
            title = title.strip()

            date_val = frontmatter.get("date")
            if not isinstance(date_val, str) or not DATE_RE.match(date_val.strip()):
                raise ValueError(
                    "Missing or invalid required frontmatter field 'date' (expected YYYY-MM-DD)"
                )
            date_str = date_val.strip()
            try:
                datetime.strptime(date_str, "%Y-%m-%d")
            except ValueError as exc:
                raise ValueError(f"Invalid calendar date '{date_str}': {exc}") from exc

            is_draft = parse_bool(frontmatter.get("draft", False))
            if is_draft and not include_drafts:
                continue

            raw_summary = frontmatter.get("summary")
            summary = (
                raw_summary.strip()
                if isinstance(raw_summary, str) and raw_summary.strip()
                else derive_summary(body)
            )
            tags = parse_tags(frontmatter.get("tags"))
            word_count = count_words(body)

            git_meta = get_git_metadata(rel_path)
            if git_meta is not None:
                last_edited, last_commit = git_meta
                last_edited_source = "git"
            else:
                mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
                last_edited = mtime.replace(microsecond=0).isoformat().replace("+00:00", "Z")
                last_edited_source = "filesystem"
                last_commit = ""

            essays.append(
                {
                    "slug": path.stem,
                    "file": rel_path,
                    "title": title,
                    "date": date_str,
                    "lastEdited": last_edited,
                    "lastEditedSource": last_edited_source,
                    "lastCommit": last_commit,
                    "summary": summary,
                    "tags": tags,
                    "wordCount": word_count,
                }
            )
        except ValueError as exc:
            msg = f"{rel_path}: {exc}"
            if skip_invalid:
                print(f"Warning: skipping invalid essay {msg}", file=sys.stderr)
            else:
                errors.append(msg)

    if errors:
        for err in errors:
            print(f"Error: {err}", file=sys.stderr)
        return 1

    # Sort newest-first by date, tie-break by lastEdited descending, then filename ascending
    essays.sort(key=lambda item: item["file"])
    essays.sort(key=lambda item: iso_to_epoch(item["lastEdited"]), reverse=True)
    essays.sort(key=lambda item: item["date"], reverse=True)

    generated_at = (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )

    payload = {
        "generatedAt": generated_at,
        "repo": load_repo_metadata(),
        "essays": essays,
    }

    INDEX_PATH.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    git_count = sum(1 for e in essays if e["lastEditedSource"] == "git")
    fs_count = len(essays) - git_count
    print(
        f"Wrote {INDEX_PATH} with {len(essays)} essay(s) "
        f"({git_count} git-timestamped, {fs_count} filesystem fallback)."
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build essays/index.json from essays/*.md and Git history."
    )
    parser.add_argument(
        "--include-drafts",
        action="store_true",
        help="Include essays marked with 'draft: true' in frontmatter.",
    )
    parser.add_argument(
        "--skip-invalid",
        action="store_true",
        help="Warn and skip invalid essays instead of exiting non-zero.",
    )
    args = parser.parse_args(argv)
    return build_index(
        include_drafts=args.include_drafts,
        skip_invalid=args.skip_invalid,
    )


if __name__ == "__main__":
    raise SystemExit(main())
