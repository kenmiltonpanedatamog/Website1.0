/**
 * Essay Reader: loads an essay by ?slug=..., displays Tercek side-margin header
 * with Title, Date, and GitHub-parsed Last Edited timestamp, and renders
 * Obsidian-flavored Markdown with automatic left-margin <h2> headings.
 */
(function () {
  'use strict';

  let siteConfig = null;
  let currentEssay = null;
  let allEssays = [];

  function getRequestedSlug() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('slug');
    if (fromQuery) return fromQuery.trim();
    if (window.location.hash && window.location.hash.length > 1) {
      return decodeURIComponent(window.location.hash.slice(1)).trim();
    }
    return '';
  }

  async function init() {
    try {
      siteConfig = await window.SiteApp.loadSiteConfig();
      const backNameEl = document.getElementById('back-owner-name');
      if (backNameEl && siteConfig.name) backNameEl.textContent = siteConfig.name;
      window.SiteApp.renderFooter(siteConfig);
    } catch {
      siteConfig = {
        name: 'Ken',
        github: { owner: 'kenmiltonpanedatamog', repo: 'Website1.0', branch: 'main', essaysPath: 'essays' },
      };
    }

    const slug = getRequestedSlug();
    if (!slug) {
      renderMissing('No essay specified. Choose an essay from the homepage.');
      return;
    }

    await loadAndRenderEssay(slug, false);

    const refreshBtn = document.getElementById('refresh-meta-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => refreshLiveMetadata());
    }
  }

  async function loadAndRenderEssay(slug, forceLive) {
    const grid = document.getElementById('essay-grid');
    try {
      const indexData = await window.GitHubBlog.loadEssaysIndex(siteConfig.github, { forceLive });
      allEssays = indexData.essays || [];

      currentEssay = allEssays.find((e) => e.slug === slug) || {
        slug,
        file: `essays/${slug}.md`,
        title: slug,
        date: '',
        lastEdited: '',
        lastCommit: '',
        tags: [],
      };

      const rawMarkdown = await window.GitHubBlog.loadEssayMarkdown(currentEssay, siteConfig.github, { forceLive });
      const rendered = window.ObsidianMarkdown.render(rawMarkdown, {
        essays: allEssays,
        skipFirstH1: true,
      });

      const title = rendered.meta.title || currentEssay.title || slug;
      const date = rendered.meta.date || currentEssay.date || '';
      const tags = Array.isArray(rendered.meta.tags) && rendered.meta.tags.length > 0
        ? rendered.meta.tags
        : currentEssay.tags || [];
      const wordCount = rendered.wordCount || currentEssay.wordCount || 0;
      const readMins = Math.max(1, Math.round(wordCount / 220));

      document.title = `${title} — ${siteConfig.siteTitle || siteConfig.name || 'Essays'}`;

      const titleEl = document.getElementById('essay-title');
      const dateEl = document.getElementById('essay-date');
      const editedEl = document.getElementById('essay-last-edited');
      const readEl = document.getElementById('essay-read-time');
      const tagsGroup = document.getElementById('essay-tags-group');
      const tagsEl = document.getElementById('essay-tags');

      if (titleEl) titleEl.textContent = title;
      if (dateEl) {
        dateEl.textContent = date ? window.SiteApp.formatDateDot(date) : '—';
        if (date) dateEl.setAttribute('datetime', date);
      }
      renderLastEdited(editedEl, currentEssay.lastEdited, currentEssay.lastCommit, currentEssay.lastEditedSource);
      if (readEl) readEl.textContent = `${readMins} min read · ${wordCount} words`;

      if (tagsGroup && tagsEl) {
        if (tags.length > 0) {
          tagsGroup.hidden = false;
          tagsEl.innerHTML = '';
          for (const t of tags) {
            const span = document.createElement('span');
            span.className = 'tag-pill';
            span.textContent = `#${t}`;
            tagsEl.appendChild(span);
          }
        } else {
          tagsGroup.hidden = true;
        }
      }

      // Clear previous essay body nodes (keep only the <header id="essay-header">)
      const header = document.getElementById('essay-header');
      Array.from(grid.children).forEach((child) => {
        if (child !== header) child.remove();
      });

      // Inject parsed Markdown elements directly as children of .split-grid
      // so every <h2 class="split-grid__aside"> sits cleanly in the left margin!
      const template = document.createElement('template');
      template.innerHTML = rendered.html;
      grid.appendChild(template.content);

      window.ObsidianMarkdown.wireCopyButtons(grid);

      // Compute lightweight Obsidian-style backlinks from sibling essays
      await renderBacklinks(grid, currentEssay, title);
    } catch (err) {
      renderMissing(`Could not load essay "${slug}": ${err.message}`);
    }
  }

  function renderLastEdited(el, iso, commitSha, source) {
    if (!el) return;
    if (!iso) {
      el.textContent = 'Not committed yet';
      return;
    }
    const formatted = window.SiteApp.formatTimestamp(iso);
    const gh = siteConfig && siteConfig.github;
    if (commitSha && gh && gh.owner && gh.repo) {
      const commitUrl = `https://github.com/${gh.owner}/${gh.repo}/commit/${encodeURIComponent(commitSha)}`;
      el.innerHTML =
        `<time datetime="${window.ObsidianMarkdown.escapeHtml(iso)}">${window.ObsidianMarkdown.escapeHtml(formatted)}</time> ` +
        `(<a href="${window.ObsidianMarkdown.escapeHtml(commitUrl)}" target="_blank" rel="noopener noreferrer" title="GitHub commit (${window.ObsidianMarkdown.escapeHtml(source || 'git')})">${window.ObsidianMarkdown.escapeHtml(commitSha)}</a>)`;
    } else {
      el.innerHTML = `<time datetime="${window.ObsidianMarkdown.escapeHtml(iso)}">${window.ObsidianMarkdown.escapeHtml(formatted)}</time>`;
    }
  }

  async function refreshLiveMetadata() {
    const btn = document.getElementById('refresh-meta-btn');
    const editedEl = document.getElementById('essay-last-edited');
    if (!currentEssay || !btn) return;

    btn.disabled = true;
    btn.textContent = 'Checking GitHub…';
    try {
      const live = await window.GitHubBlog.fetchLiveLastEdited(currentEssay.file, siteConfig.github);
      if (live && live.lastEdited) {
        renderLastEdited(editedEl, live.lastEdited, live.lastCommit, live.source);
        btn.textContent = '✓ Synced from GitHub';
      } else {
        btn.textContent = 'No remote commits yet';
      }
    } catch {
      btn.textContent = 'GitHub API unavailable';
    } finally {
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = '↻ Check GitHub metadata';
      }, 2200);
    }
  }

  async function renderBacklinks(grid, essay, title) {
    const others = allEssays.filter((e) => e.slug !== essay.slug);
    if (others.length === 0) return;

    const needles = [title.toLowerCase(), essay.slug.toLowerCase(), essay.slug.replace(/^\d{4}-\d{2}-\d{2}-/, '').toLowerCase()];
    const linking = [];

    await Promise.all(
      others.map(async (other) => {
        try {
          const md = await window.GitHubBlog.loadEssayMarkdown(other, siteConfig.github);
          const matches = md.match(/\[\[([^\]]+)\]\]/g) || [];
          const hasLink = matches.some((raw) => {
            const target = raw.slice(2, -2).split('|')[0].trim().toLowerCase();
            return needles.includes(target);
          });
          if (hasLink) linking.push(other);
        } catch {
          // Ignore unreadable sibling
        }
      })
    );

    if (linking.length === 0) return;

    const panel = document.createElement('aside');
    panel.className = 'backlinks-panel';
    panel.setAttribute('aria-label', 'Linked mentions');

    const heading = document.createElement('div');
    heading.className = 'backlinks-panel__title';
    heading.textContent = `Linked Mentions (${linking.length})`;
    panel.appendChild(heading);

    const ul = document.createElement('ul');
    ul.className = 'leader-list';
    for (const item of linking) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = 'leader-link';
      a.href = `essay.html?slug=${encodeURIComponent(item.slug)}`;
      a.innerHTML =
        `<span class="leader-title">${window.ObsidianMarkdown.escapeHtml(item.title)}</span>` +
        `<span class="leader-dash" aria-hidden="true"></span>` +
        `<time class="leader-date" datetime="${window.ObsidianMarkdown.escapeHtml(item.date)}">${window.ObsidianMarkdown.escapeHtml(window.SiteApp.formatMonthYear(item.date))}</time>`;
      li.appendChild(a);
      ul.appendChild(li);
    }
    panel.appendChild(ul);
    grid.appendChild(panel);
  }

  function renderMissing(message) {
    const titleEl = document.getElementById('essay-title');
    if (titleEl) titleEl.textContent = 'Essay not found';
    const grid = document.getElementById('essay-grid');
    const header = document.getElementById('essay-header');
    Array.from(grid.children).forEach((c) => {
      if (c !== header) c.remove();
    });
    const box = document.createElement('div');
    box.className = 'status-box status-box--error';
    box.textContent = message;
    grid.appendChild(box);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
