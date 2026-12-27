# Website 1.0

Personal website, Obsidian Dark–themed blog synced straight from GitHub Markdown essays & projects, a curated pinboard, and a local publishing studio — built with plain HTML, CSS, JavaScript, and Python standard library tooling.

## Project Structure

```text
Website1.0/
├── index.html                   # Home page (identity, bio, recent essays, projects, pinned highlights)
├── essays.html                  # Complete essays archive
├── essay.html                   # Essay reader (?slug=...) with side-margin headings & Obsidian Markdown
├── projects.html                # Complete projects archive
├── project.html                 # Project reader (?slug=...) with optional external link & Obsidian Markdown
├── pinboard.html                # Full searchable/filterable pinboard (note, link, image)
├── .nojekyll                    # Disables Jekyll processing on GitHub Pages
├── css/
│   └── style.css                # Obsidian Dark design tokens & Tercek split-grid layout
├── js/
│   ├── markdown.js              # Obsidian Markdown parser, callouts, [[wikilinks]], footnotes, syntax highlight
│   ├── github-blog.js           # Manifest-first + live GitHub API loader with sessionStorage caching
│   ├── site.js                  # Shared DOM helpers, bio/list/pin renderers, native lightbox, shell boot
│   └── app.js                   # Unified page controller for all 6 public pages
├── assets/
│   ├── avatar.svg               # Default avatar
│   └── uploads/                 # Images & diagrams for essays, projects, bio, and pins
├── data/
│   ├── site.json                # Profile, bio paragraphs, bio images, socials, GitHub repo config
│   └── pins.json                # Pinboard items (note, link, image)
├── essays/
│   ├── *.md                     # Source essays (Markdown + YAML frontmatter)
│   └── index.json               # Generated index with Git-backed last-edited timestamps
├── projects/
│   ├── *.md                     # Source projects (Markdown + YAML frontmatter + optional link)
│   └── index.json               # Generated index with Git-backed last-edited timestamps
├── scripts/
│   └── build_essays_index.py    # Shared pure-Python collection parser & indexer (CLI + Studio in-process)
├── editor/                      # Local-only publishing studio (excluded from GitHub Pages)
├── edit                         # Launcher script for Website 1.0 Studio (excluded from Pages)
└── .github/workflows/deploy.yml # Builds essays/ & projects/ indexes with Git history and deploys _site/
```

## Local Publishing Studio

To write essays or projects, update profile/bio/images, manage pins, upload assets, preview live, and publish to GitHub:

```bash
./edit
```

Opens **Website 1.0 Studio** at `http://127.0.0.1:4173/editor/` with a live preview of the site at `http://127.0.0.1:4173/`. Use `./edit --no-open --port 8080` to customize the port or skip auto-opening the browser.

The local studio (`editor/` and `./edit`) runs only on `127.0.0.1` and is excluded when GitHub Actions stages `_site/` for GitHub Pages.

## Preview Locally Without the Studio

1. Regenerate `essays/index.json` and `projects/index.json` after editing Markdown files:
   ```bash
   python3 scripts/build_essays_index.py
   ```
2. Start a local static server from the repository root:
   ```bash
   python3 -m http.server 8000
   ```
3. Open `http://localhost:8000` in your browser.

## Writing Essays & Projects

Add Markdown files in `essays/` (e.g. `essays/2026-12-28-my-essay.md`) or `projects/` (e.g. `projects/2026-12-28-my-project.md`) with YAML frontmatter:

```yaml
---
title: My Title
date: 2026-12-28
link: https://github.com/kenmiltonpanedatamog/my-project # optional (projects only)
summary: Optional short summary; auto-derived from the first paragraph if omitted.
draft: false
---
```

- **Required frontmatter fields:** `title` (non-empty string) and `date` (`YYYY-MM-DD`).
- **Optional fields:** `summary`, `link` (for projects), and `draft` (`true` excludes the item unless `--include-drafts` is passed).
- **Obsidian Markdown:** Supports `##` side-margin headings, cross-collection `[[Wikilinks]]` and automatic Linked Mentions backlinks, callouts (`> [!note]`, `> [!tip]`, `> [!info]`, `> [!warning]`, `> [!danger]`, `> [!quote]`), fenced code blocks with syntax highlighting + copy button, tables, task lists, `==highlights==`, and footnotes (`[^1]`).
- **Git-backed timestamps:** `scripts/build_essays_index.py` extracts each file's last-edited timestamp (`git log -1 --format=%cI`) and short commit hash (`%h`) from Git history, falling back to filesystem mtime for uncommitted files.

## GitHub Pages Deployment

Pushes to `main` (or manual runs via **Actions → Deploy Static Site to GitHub Pages**) trigger `.github/workflows/deploy.yml`:

1. Checks out the repository with `fetch-depth: 0` so full Git history is available for `lastEdited` timestamps.
2. Runs `python3 scripts/build_essays_index.py` to generate fresh `essays/index.json` and `projects/index.json`.
3. Stages only the public static site (`index.html`, `essays.html`, `essay.html`, `projects.html`, `project.html`, `pinboard.html`, `.nojekyll`, `css/`, `js/`, `data/`, `essays/`, `projects/`, `assets/`) into `_site/`.
4. Uploads and deploys `_site/` via GitHub Pages Actions.
