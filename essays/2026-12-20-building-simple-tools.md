---
title: Building Simple Tools
date: 2026-12-20
tags: [tools, software, design]
summary: Why small, focused utilities built on plain files tend to age better than sprawling frameworks and opaque platforms.
---

Most software starts as a sharp answer to a single problem, then slowly accumulates dashboards, accounts, and background daemons until it feels heavier than the problem itself. Building simple tools is mostly an exercise in subtraction: keeping the surface small enough that you can hold the entire system in your head.[^1]

## Start with one sharp job

A good personal utility does not try to become an operating system. When a note-taking scratchpad opens in under a tenth of a second and writes a plain `.md` file to disk, it earns a permanent place in daily muscle memory. As explored in [[Abstraction]], higher layers are only freeing when you still trust and understand what sits underneath them.

> [!note] Design constraint
> Every moving part you omit is a dependency you never have to debug, migrate, or explain to your future self.

A few habits keep small projects honest:

- Store state in human-readable formats like Markdown, INI, or JSON.
- Prefer standard libraries (`python3`, native browser APIs, CSS custom properties) before reaching for a package manager.
- Make every build step inspectable with a single command.

## Keep the styling inspectable

Even visual polish works best when expressed through a handful of clear tokens instead of an opaque build pipeline. A small CSS palette gives an entire site a consistent mood without a single preprocessor step:

```css
:root {
  --bg-primary: #1e1e1e;
  --bg-secondary: #262626;
  --border-subtle: #363636;
  --text-normal: #dadada;
  --text-muted: #b3b3b3;
  --accent: #8a5cf5;
  --accent-hover: #a882ff;
}
```

> [!tip] Measure longevity in years
> If you can open a project folder five years from now with nothing more than a text editor and a browser, you made the right architectural trade-offs.

> "Simplicity is prerequisite for reliability." — Edsger W. Dijkstra

## Ship small, iterate calmly

When publishing an essay or fixing a layout detail takes one commit and zero ceremony, you actually use the tools you build. Simple software respects attention—both the builder's and the reader's.[^2]

[^1]: See also how `scripts/build_essays_index.py` generates `essays/index.json` with zero third-party packages.
[^2]: Plain static files deployed directly from Git also mean your archive works identically offline and on GitHub Pages.
