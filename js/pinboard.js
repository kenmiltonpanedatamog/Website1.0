/**
 * Full Pinboard Page: keeps Identity + Navbar + Bio on top,
 * type filters (All, Notes, Links, Images — no quotes, no tags), search, and native <dialog> lightbox.
 */
(function () {
  'use strict';

  let allPins = [];
  let activeType = 'all';
  let searchQuery = '';
  let lightbox = null;

  async function init() {
    lightbox = window.SiteApp.setupLightbox(document.getElementById('pin-lightbox'));

    try {
      const site = await window.SiteApp.loadSiteConfig();
      document.title = `Pinboard — ${site.siteTitle || site.name || 'Website'}`;
      window.SiteApp.renderIdentityAndBio(site, lightbox);
      window.SiteApp.renderFooter(site);
    } catch {
      // Non-fatal
    }

    try {
      const rawPins = await window.SiteApp.loadPins();
      const allowed = new Set(['note', 'link', 'image']);
      allPins = (Array.isArray(rawPins) ? rawPins : []).map((p) => ({
        ...p,
        type: allowed.has(p.type) ? p.type : 'note',
      }));
      wireControls();
      renderPins();
    } catch (err) {
      const board = document.getElementById('pin-masonry');
      if (board) {
        board.innerHTML = `<div class="status-box status-box--error">Could not load pins: ${window.ObsidianMarkdown.escapeHtml(err.message)}</div>`;
      }
    }
  }

  function wireControls() {
    const typeBtns = document.querySelectorAll('[data-pin-type]');
    typeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        activeType = btn.dataset.pinType || 'all';
        typeBtns.forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
        renderPins();
      });
    });

    const searchInput = document.getElementById('pin-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        searchQuery = (e.target.value || '').trim().toLowerCase();
        renderPins();
      });
    }
  }

  function renderPins() {
    const board = document.getElementById('pin-masonry');
    const countEl = document.getElementById('pinboard-count');
    if (!board) return;

    const filtered = allPins.filter((pin) => {
      if (activeType !== 'all' && pin.type !== activeType) return false;
      if (searchQuery) {
        const hay = `${pin.title || ''} ${pin.body || ''} ${pin.source || ''} ${pin.url || ''}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    });

    if (countEl) {
      countEl.textContent = `${filtered.length} of ${allPins.length} pins`;
    }

    board.innerHTML = '';
    if (filtered.length === 0) {
      board.innerHTML = '<div class="status-box">No pins match the current filter.</div>';
      return;
    }

    for (const pin of filtered) {
      board.appendChild(window.SiteApp.createPinCardElement(pin, (p) => lightbox.open(p)));
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
