/**
 * Homepage Renderer: Bio, GitHub-synced Essays list, Projects, and Pinboard Preview
 */
(function () {
  'use strict';

  let siteConfig = null;

  async function init() {
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('pin-lightbox'));

    try {
      siteConfig = await window.SiteApp.loadSiteConfig();
      renderIdentityAndBio(siteConfig);
      renderProjects(siteConfig);
      window.SiteApp.renderFooter(siteConfig);
    } catch (err) {
      showError('bio-content', `Could not load site configuration: ${err.message}`);
    }

    await Promise.all([
      loadAndRenderEssays(false),
      loadAndRenderPinPreview(lightbox),
    ]);

    const syncBtn = document.getElementById('sync-github-btn');
    if (syncBtn) {
      syncBtn.addEventListener('click', () => loadAndRenderEssays(true));
    }
  }

  function renderIdentityAndBio(site) {
    document.title = site.siteTitle || site.name || 'Personal Website';
    const nameEl = document.getElementById('site-name');
    const subEl = document.getElementById('site-subtitle');
    const avatarEl = document.getElementById('site-avatar');

    if (nameEl) nameEl.textContent = site.name || 'Ken';
    if (subEl) subEl.textContent = site.subtitle || '';
    if (avatarEl) {
      if (site.avatar) {
        avatarEl.src = window.ObsidianMarkdown.sanitizeUrl(site.avatar);
        avatarEl.alt = `${site.name || 'Site'} avatar`;
        avatarEl.hidden = false;
      } else {
        avatarEl.hidden = true;
      }
    }

    const bioEl = document.getElementById('bio-content');
    if (bioEl) {
      bioEl.innerHTML = '';
      for (const para of site.bio || []) {
        const p = document.createElement('p');
        p.innerHTML = window.SiteApp.renderBioParagraph(para);
        bioEl.appendChild(p);
      }

      if (Array.isArray(site.socials) && site.socials.length > 0) {
        const nav = document.createElement('div');
        nav.className = 'bio-socials';
        for (const s of site.socials) {
          const a = document.createElement('a');
          a.href = window.ObsidianMarkdown.sanitizeUrl(s.url);
          if (/^https?:\/\//i.test(s.url)) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          }
          a.textContent = `${s.label} ↗`;
          nav.appendChild(a);
        }
        bioEl.appendChild(nav);
      }
    }
  }

  async function loadAndRenderEssays(forceLive) {
    const listEl = document.getElementById('essays-list');
    const statusEl = document.getElementById('essays-sync-status');
    const syncBtn = document.getElementById('sync-github-btn');

    if (syncBtn) {
      syncBtn.disabled = true;
      syncBtn.textContent = forceLive ? 'Syncing GitHub…' : 'Sync GitHub';
    }

    try {
      const result = await window.GitHubBlog.loadEssaysIndex(siteConfig && siteConfig.github, { forceLive });
      const essays = result.essays || [];

      if (statusEl) {
        const sourceLabel = result.source === 'github-api' ? 'live GitHub API' : 'GitHub repo';
        statusEl.textContent = `${essays.length} ${essays.length === 1 ? 'essay' : 'essays'} · ${sourceLabel}`;
      }

      if (!listEl) return;
      listEl.innerHTML = '';

      if (essays.length === 0) {
        listEl.innerHTML = '<li class="status-box">No essays published yet.</li>';
        return;
      }

      for (const essay of essays) {
        const li = document.createElement('li');
        li.className = 'leader-item';

        const a = document.createElement('a');
        a.className = 'leader-link';
        a.href = `essay.html?slug=${encodeURIComponent(essay.slug)}`;
        if (essay.lastEdited) {
          a.title = `Published ${essay.date} · Last edited ${window.SiteApp.formatTimestamp(essay.lastEdited)}`;
        }

        const titleSpan = document.createElement('span');
        titleSpan.className = 'leader-title';
        titleSpan.textContent = essay.title;

        const dashSpan = document.createElement('span');
        dashSpan.className = 'leader-dash';
        dashSpan.setAttribute('aria-hidden', 'true');

        const dateEl = document.createElement('time');
        dateEl.className = 'leader-date';
        dateEl.dateTime = essay.date;
        dateEl.textContent = window.SiteApp.formatMonthYear(essay.date);

        a.append(titleSpan, dashSpan, dateEl);
        li.appendChild(a);
        listEl.appendChild(li);
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Sync unavailable';
      if (listEl) {
        listEl.innerHTML = `<li class="status-box status-box--error">Could not load essays: ${window.ObsidianMarkdown.escapeHtml(err.message)}</li>`;
      }
    } finally {
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.textContent = '↻ Live GitHub sync';
      }
    }
  }

  function renderProjects(site) {
    const listEl = document.getElementById('projects-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const projects = site.projects || [];
    if (projects.length === 0) {
      listEl.innerHTML = '<li class="status-box">No projects added yet.</li>';
      return;
    }

    for (const proj of projects) {
      const li = document.createElement('li');
      li.className = 'project-item';

      const a = document.createElement('a');
      a.className = 'leader-link';
      a.href = window.ObsidianMarkdown.sanitizeUrl(proj.url || '#');
      if (/^https?:\/\//i.test(proj.url || '')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'leader-title';
      titleSpan.textContent = proj.name;

      const dashSpan = document.createElement('span');
      dashSpan.className = 'leader-dash';
      dashSpan.setAttribute('aria-hidden', 'true');

      const yearSpan = document.createElement('span');
      yearSpan.className = 'leader-date';
      yearSpan.textContent = proj.year ? `${proj.year} ↗` : '↗';

      a.append(titleSpan, dashSpan, yearSpan);
      li.appendChild(a);

      if (proj.description) {
        const desc = document.createElement('p');
        desc.className = 'project-desc';
        desc.textContent = proj.description;
        li.appendChild(desc);
      }

      listEl.appendChild(li);
    }
  }

  async function loadAndRenderPinPreview(lightbox) {
    const gridEl = document.getElementById('pin-preview-grid');
    const countEl = document.getElementById('pins-count-meta');
    if (!gridEl) return;

    try {
      const pins = await window.SiteApp.loadPins();
      const homePins = pins.filter((p) => p.pinnedHome);
      const displayPins = (homePins.length > 0 ? homePins : pins).slice(0, 4);

      if (countEl) {
        countEl.textContent = `${pins.length} total pins`;
      }

      gridEl.innerHTML = '';
      if (displayPins.length === 0) {
        gridEl.innerHTML = '<div class="status-box">Pinboard is empty.</div>';
        return;
      }

      for (const pin of displayPins) {
        gridEl.appendChild(window.SiteApp.createPinCardElement(pin, (p) => lightbox.open(p)));
      }
    } catch (err) {
      gridEl.innerHTML = `<div class="status-box status-box--error">Could not load pins: ${window.ObsidianMarkdown.escapeHtml(err.message)}</div>`;
    }
  }

  function showError(id, msg) {
    const el = document.getElementById(id);
    if (el) {
      el.innerHTML = `<div class="status-box status-box--error">${window.ObsidianMarkdown.escapeHtml(msg)}</div>`;
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
