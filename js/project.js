/**
 * Project Reader: identical Tercek side-margin layout & Obsidian Markdown rendering
 * as essay.js, displaying Title, Date, GitHub-parsed Last Edited timestamp, and
 * optional Project Link (no tags).
 */
(function () {
  'use strict';

  let siteConfig = null;
  let currentProject = null;
  let allProjects = [];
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

  function formatDisplayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
      return `${u.host}${path}`;
    } catch {
      return rawUrl;
    }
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
        github: { owner: 'kenmiltonpanedatamog', repo: 'Website1.0', branch: 'main', essaysPath: 'essays', projectsPath: 'projects' },
      };
    }

    const slug = getRequestedSlug();
    if (!slug) {
      renderMissing('No project specified. Choose a project from the archive.');
      return;
    }

    await loadAndRenderProject(slug, false);

    const refreshBtn = document.getElementById('refresh-meta-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => refreshLiveMetadata());
    }
  }

  async function loadAndRenderProject(slug, forceLive) {
    const grid = document.getElementById('project-grid');
    try {
      const [projectsRes, essaysRes] = await Promise.all([
        window.GitHubBlog.loadProjectsIndex(siteConfig.github, { forceLive }),
        window.GitHubBlog.loadEssaysIndex(siteConfig.github, { forceLive }).catch(() => ({ essays: [] })),
      ]);

      allProjects = (projectsRes.projects || []).map((p) => ({ ...p, _kind: 'project' }));
      allEssays = (essaysRes.essays || []).map((e) => ({ ...e, _kind: 'essay' }));

      currentProject = allProjects.find((p) => p.slug === slug) || {
        slug,
        file: `projects/${slug}.md`,
        title: slug,
        date: '',
        link: '',
        lastEdited: '',
        lastCommit: '',
        _kind: 'project',
      };

      const rawMarkdown = await window.GitHubBlog.loadProjectMarkdown(currentProject, siteConfig.github, { forceLive });
      const rendered = window.ObsidianMarkdown.render(rawMarkdown, {
        essays: [...allEssays, ...allProjects],
        resolveWikiHref: (target) =>
          target._kind === 'project'
            ? `project.html?slug=${encodeURIComponent(target.slug)}`
            : `essay.html?slug=${encodeURIComponent(target.slug)}`,
        skipFirstH1: true,
      });

      const title = rendered.meta.title || currentProject.title || slug;
      const date = rendered.meta.date || currentProject.date || '';
      const projectLink = rendered.meta.link || rendered.meta.url || currentProject.link || '';
      const wordCount = rendered.wordCount || currentProject.wordCount || 0;
      const readMins = Math.max(1, Math.round(wordCount / 220));

      document.title = `${title} — ${siteConfig.siteTitle || siteConfig.name || 'Projects'}`;

      const titleEl = document.getElementById('project-title');
      const dateEl = document.getElementById('project-date');
      const editedEl = document.getElementById('project-last-edited');
      const linkGroup = document.getElementById('project-link-group');
      const linkEl = document.getElementById('project-link');
      const readEl = document.getElementById('project-read-time');

      if (titleEl) titleEl.textContent = title;
      if (dateEl) {
        dateEl.textContent = date ? window.SiteApp.formatDateDot(date) : '—';
        if (date) dateEl.setAttribute('datetime', date);
      }
      renderLastEdited(editedEl, currentProject.lastEdited, currentProject.lastCommit, currentProject.lastEditedSource);

      if (linkGroup && linkEl) {
        if (projectLink) {
          const safe = window.ObsidianMarkdown.sanitizeUrl(projectLink);
          linkGroup.hidden = false;
          linkEl.href = safe;
          if (/^https?:\/\//i.test(safe)) {
            linkEl.target = '_blank';
            linkEl.rel = 'noopener noreferrer';
          }
          linkEl.innerHTML =
            `${window.SiteApp.LINK_ICON_SVG}<span>${window.ObsidianMarkdown.escapeHtml(formatDisplayUrl(projectLink))}</span>`;
        } else {
          linkGroup.hidden = true;
        }
      }

      if (readEl) readEl.textContent = `${readMins} min read · ${wordCount} words`;

      const header = document.getElementById('project-header');
      Array.from(grid.children).forEach((child) => {
        if (child !== header) child.remove();
      });

      const template = document.createElement('template');
      template.innerHTML = rendered.html;
      grid.appendChild(template.content);

      window.ObsidianMarkdown.wireCopyButtons(grid);

      await renderBacklinks(grid, currentProject, title);
    } catch (err) {
      renderMissing(`Could not load project "${slug}": ${err.message}`);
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
    const editedEl = document.getElementById('project-last-edited');
    if (!currentProject || !btn) return;

    btn.disabled = true;
    btn.textContent = 'Checking GitHub…';
    try {
      const live = await window.GitHubBlog.fetchLiveLastEdited(currentProject.file, siteConfig.github);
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

  async function renderBacklinks(grid, project, title) {
    const candidates = [
      ...allEssays,
      ...allProjects.filter((p) => p.slug !== project.slug),
    ];
    if (candidates.length === 0) return;

    const needles = [
      title.toLowerCase(),
      project.slug.toLowerCase(),
      project.slug.replace(/^\d{4}-\d{2}-\d{2}-/, '').toLowerCase(),
    ];
    const linking = [];

    await Promise.all(
      candidates.map(async (other) => {
        try {
          const md =
            other._kind === 'project'
              ? await window.GitHubBlog.loadProjectMarkdown(other, siteConfig.github)
              : await window.GitHubBlog.loadEssayMarkdown(other, siteConfig.github);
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
      a.href =
        item._kind === 'project'
          ? `project.html?slug=${encodeURIComponent(item.slug)}`
          : `essay.html?slug=${encodeURIComponent(item.slug)}`;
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
    const titleEl = document.getElementById('project-title');
    if (titleEl) titleEl.textContent = 'Project not found';
    const grid = document.getElementById('project-grid');
    const header = document.getElementById('project-header');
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
