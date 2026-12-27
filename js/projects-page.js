/**
 * Full Projects Archive Page: keeps Identity + Navbar + Bio on top,
 * followed by the complete list of all projects.
 */
(function () {
  'use strict';

  async function init() {
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('pin-lightbox'));
    let siteConfig = null;

    try {
      siteConfig = await window.SiteApp.loadSiteConfig();
      document.title = `Projects — ${siteConfig.siteTitle || siteConfig.name || 'Website'}`;
      window.SiteApp.renderIdentityAndBio(siteConfig, lightbox);
      window.SiteApp.renderFooter(siteConfig);
    } catch (err) {
      const bio = document.getElementById('bio-content');
      if (bio) {
        bio.innerHTML = `<div class="status-box status-box--error">Could not load site configuration: ${window.ObsidianMarkdown.escapeHtml(err.message)}</div>`;
      }
    }

    const listEl = document.getElementById('projects-list');
    const countEl = document.getElementById('projects-count');
    try {
      const result = await window.GitHubBlog.loadProjectsIndex(siteConfig && siteConfig.github);
      const projects = result.projects || [];
      if (countEl) {
        countEl.textContent = `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`;
      }
      window.SiteApp.renderProjectsList(listEl, projects);
    } catch (err) {
      if (countEl) countEl.textContent = 'Unavailable';
      if (listEl) {
        listEl.innerHTML = `<li class="status-box status-box--error">Could not load projects: ${window.ObsidianMarkdown.escapeHtml(err.message)}</li>`;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
