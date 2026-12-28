<img src="assets/avatar.svg" alt="Website 1.0 logo" width="64" />

# Website 1.0

Personal website with an Obsidian Dark blog synced from GitHub Markdown essays and projects, a pinboard, and a local publishing studio.

[Live Demo](https://kenmiltonpanedatamog.github.io/Website1.0/)

![Website 1.0 home page in Obsidian Dark theme](assets/preview.png)

## Features

- **Obsidian Dark reading experience** — Split-grid layout across Home, Essays, Projects, and Pinboard with `##` side-margin headings, `[[Wikilinks]]`, Linked Mentions backlinks, callouts, syntax-highlighted code blocks with copy buttons, tables, task lists, `==highlights==`, and footnotes.
- **GitHub-backed content** — Loads Markdown essays and projects from manifest indexes (`essays/index.json`, `projects/index.json`) with live GitHub API fallback and `sessionStorage` caching.
- **Git-derived timestamps** — `scripts/build_essays_index.py` records each entry's last-edited timestamp and short commit hash from Git history.
- **Searchable pinboard** — Filterable notes, links, and images managed in `data/pins.json` with a native lightbox.
- **Local publishing studio** — `./edit` launches a `127.0.0.1`-only editor and live preview (automatically excluded from GitHub Pages builds).

## Prerequisites

- **Python 3** (standard library only; no external packages required)
- **Git** (optional for Git-backed `lastEdited` metadata)

## Installation

```bash
git clone https://github.com/kenmiltonpanedatamog/Website1.0.git
cd Website1.0
./edit
```

This opens **Website 1.0 Studio** at `http://127.0.0.1:4173/editor/` and the live preview at `http://127.0.0.1:4173/`. Pass `--no-open --port 8080` to change the port or skip opening a browser.

To preview the static site without the studio:

```bash
python3 scripts/build_essays_index.py
python3 -m http.server 8000
```

## Configuration

Site profile, bio, avatar, socials, and GitHub repository settings live in `data/site.json`, and pinboard items live in `data/pins.json`. Add Markdown entries with `title` and `date` YAML frontmatter under `essays/` or `projects/` (plus optional `summary`, `link` for projects, and `draft: true`).

| Variable | Description |
| --- | --- |
| `PORT` | Optional default port for `./edit` (defaults to `4173`). |

Pushes to `main` automatically rebuild indexes, stamp CSS/JS asset URLs, and deploy `_site/` via `.github/workflows/deploy.yml`.

## Tech Stack

- Plain HTML, CSS, and vanilla JavaScript (zero build step, zero runtime dependencies)
- Python 3 standard library (`scripts/build_essays_index.py`, `editor/`), GitHub Actions & GitHub Pages
