/**
 * Homepage Renderer:
 * - Identity, small navbar & Bio (with universal link icons + consistent bio images)
 * - Essays preview (capped to 10; full list via Essays title / nav / View all essays)
 * - Projects (all added projects from GitHub projects/; clickable into project.html)
 * - Pinboard preview (strictly pins marked pinnedHome: true)
 */
(function () {
  'use strict';

  const HOME_ESSAYS_LIMIT = 10;

  async function init() {
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('pin-lightbox'));
    let siteConfig = null;

    try {
      siteConfig = await window.SiteApp.loadSiteConfig();
      document.title = siteConfig.siteTitle || siteConfig.name || 'Personal Website';
      window.SiteApp.renderIdentityAndBio(siteConfig, lightbox);
      window.SiteApp.renderFooter(siteConfig);
    } catch (err) {
      showError('bio-content', `Could not load site configuration: ${err.message}`);
    }

    await Promise.all([
      loadAndRenderEssays(siteConfig),
      loadAndRenderProjects(siteConfig),
      loadAndRenderPinPreview(lightbox),
    ]);
  }

  async function loadAndRenderEssays(siteConfig) {
    const listEl = document.getElementById('essays-list');
    try {
      const result = await window.GitHubBlog.loadEssaysIndex(siteConfig && siteConfig.github);
      const essays = result.essays || [];
      window.SiteApp.renderEssaysList(listEl, essays, HOME_ESSAYS_LIMIT);
    } catch (err) {
      if (listEl) {
        listEl.innerHTML = `<li class="status-box status-box--error">Could not load essays: ${window.ObsidianMarkdown.escapeHtml(err.message)}</li>`;
      }
    }
  }

  async function loadAndRenderProjects(siteConfig) {
    const listEl = document.getElementById('projects-list');
    try {
      const result = await window.GitHubBlog.loadProjectsIndex(siteConfig && siteConfig.github);
      const projects = result.projects || [];
      // Projects shown on homepage depend on how many are added (no hard cap)
      window.SiteApp.renderProjectsList(listEl, projects);
    } catch (err) {
      if (listEl) {
        listEl.innerHTML = `<li class="status-box status-box--error">Could not load projects: ${window.ObsidianMarkdown.escapeHtml(err.message)}</li>`;
      }
    }
  }

  async function loadAndRenderPinPreview(lightbox) {
    const gridEl = document.getElementById('pin-preview-grid');
    const countEl = document.getElementById('pins-count-meta');
    if (!gridEl) return;

    try {
      const pins = await window.SiteApp.loadPins();
      // Strictly limit homepage preview to pins marked pinnedHome: true
      const homePins = pins.filter((p) => Boolean(p.pinnedHome));

      if (countEl) {
        countEl.textContent = `${homePins.length} pinned`;
      }

      gridEl.innerHTML = '';
      if (homePins.length === 0) {
        gridEl.innerHTML = '<div class="status-box">No pins are pinned to the homepage yet.</div>';
        return;
      }

      for (const pin of homePins) {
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
