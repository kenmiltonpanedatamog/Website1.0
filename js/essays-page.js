/**
 * Full Essays Archive Page: keeps Identity + Navbar + Bio on top,
 * followed by the complete list of all essays.
 */
(function () {
  'use strict';

  async function init() {
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('pin-lightbox'));
    let siteConfig = null;

    try {
      siteConfig = await window.SiteApp.loadSiteConfig();
      document.title = `Essays — ${siteConfig.siteTitle || siteConfig.name || 'Website'}`;
      window.SiteApp.renderIdentityAndBio(siteConfig, lightbox);
      window.SiteApp.renderFooter(siteConfig);
    } catch (err) {
      const bio = document.getElementById('bio-content');
      if (bio) {
        bio.innerHTML = `<div class="status-box status-box--error">Could not load site configuration: ${window.ObsidianMarkdown.escapeHtml(err.message)}</div>`;
      }
    }

    const listEl = document.getElementById('essays-list');
    const countEl = document.getElementById('essays-count');
    try {
      const result = await window.GitHubBlog.loadEssaysIndex(siteConfig && siteConfig.github);
      const essays = result.essays || [];
      if (countEl) {
        countEl.textContent = `${essays.length} ${essays.length === 1 ? 'essay' : 'essays'}`;
      }
      window.SiteApp.renderEssaysList(listEl, essays);
    } catch (err) {
      if (countEl) countEl.textContent = 'Unavailable';
      if (listEl) {
        listEl.innerHTML = `<li class="status-box status-box--error">Could not load essays: ${window.ObsidianMarkdown.escapeHtml(err.message)}</li>`;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
