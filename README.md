# Website 1.0

Personal website, Obsidian Dark–themed blog synced straight from GitHub Markdown essays, a curated pinboard, and a local publishing studio — built with plain HTML, CSS, JavaScript, and Python standard library tooling.

## Project Structure

```text
Website1.0/
├── index.html                   # Home page (bio, recent essays, projects, pinned highlights)
├── essay.html                   # Essay reader with side-margin headings & Obsidian Markdown
├── pinboard.html                # Full searchable/filterable pinboard
├── .nojekyll                    # Disables Jekyll processing on GitHub Pages
├── css/                         # Vanilla stylesheets (Obsidian Dark tokens & split-grid layout)
├── js/                          # Client-side renderer, Markdown/wikilink parser, pinboard UI
├── assets/
│   ├── avatar.svg               # Minimal Obsidian-styled monogram avatar
│   └── uploads/                 # Local images & diagrams for essays/pins
├── data/
│   ├── site.json                # Profile, bio, links, and projects metadata
│   └── pins.json                # Pinboard items (note, quote, link, image)
├── essays/
│   ├── *.md                     # Source essays (Markdown + YAML frontmatter)
│   └── index.json               # Generated index with Git-backed last-edited timestamps
├── scripts/
│   └── build_essays_index.py    # Pure-Python indexer using frontmatter + git log
├── editor/                      # Local-only publishing studio (excluded from GitHub Pages)
├── edit                         # Launcher script for the local publishing studio (excluded from Pages)
└── .github/workflows/deploy.yml # Builds essays/index.json with full Git history and deploys _site/
```

## Preview Locally

1. Regenerate the essay index (optional after editing essays):
   ```bash
   python3 scripts/build_essays_index.py
   ```
2. Start a local static server from the repository root:
   ```bash
   python3 -m http.server 8000
   ```
3. Open `http://localhost:8000` in your browser.

## Local Publishing Studio

To edit essays, update profile/projects, manage pins, upload images, and publish changes locally:

```bash
./edit
```

The local studio (`editor/` and `./edit`) is strictly for local authoring and is excluded when GitHub Actions stages `_site/` for GitHub Pages.

## Writing Essays

Place new Markdown files in `essays/` (for example `essays/2026-12-28-my-essay.md`) with YAML frontmatter:

```yaml
---
title: My Essay Title
date: 2026-12-28
tags: [notes, technology]
summary: Optional short summary; auto-derived from the first paragraph if omitted.
draft: false
---
```

- **Required frontmatter fields:** `title` (non-empty string) and `date` (`YYYY-MM-DD`).
- **Optional fields:** `summary`, `tags` (YAML list or comma-separated string), and `draft` (`true` excludes the essay unless `--include-drafts` is passed).
- **Obsidian Markdown:** Supports `##` side-margin headings, `[[Wikilinks]]`, callouts (`> [!note]`, `> [!tip]`, `> [!quote]`), fenced code blocks, tables, and footnotes (`[^1]`).
- **Git-backed timestamps:** `scripts/build_essays_index.py` extracts each essay's last-edited timestamp (`git log -1 --format=%cI`) and short commit hash (`%h`) directly from Git history, falling back to filesystem mtime only for uncommitted files.

## GitHub Pages Deployment

Pushes to `main` (or manual runs via **Actions → Deploy Static Site to GitHub Pages**) trigger `.github/workflows/deploy.yml`:

1. Checks out the repository with `fetch-depth: 0` so Git history is intact for per-file `lastEdited` timestamps.
2. Runs `python3 scripts/build_essays_index.py` to generate an up-to-date `essays/index.json`.
3. Stages only the public static site (`index.html`, `essay.html`, `pinboard.html`, `.nojekyll`, `css/`, `js/`, `data/`, `essays/`, `assets/`) into `_site/` — excluding `editor/`, `edit`, `scripts/`, `.git/`, `.github/`, and `README.md`.
4. Uploads and deploys `_site/` via GitHub Pages Actions.
