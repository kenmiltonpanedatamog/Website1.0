/**
 * Full Pinboard Page: type filter, tag filter, live search, and native <dialog> lightbox
 */
(function () {
  'use strict';

  let allPins = [];
  let activeType = 'all';
  let activeTag = '';
  let searchQuery = '';
  let lightbox = null;

  async function init() {
    lightbox = window.SiteApp.setupLightbox(document.getElementById('pin-lightbox'));

    try {
      const site = await window.SiteApp.loadSiteConfig();
      const backName = document.getElementById('back-owner-name');
      if (backName && site.name) backName.textContent = site.name;
      document.title = `Pinboard — ${site.siteTitle || site.name || 'Website'}`;
      window.SiteApp.renderFooter(site);
    } catch {
      // Non-fatal
    }

    try {
      allPins = await window.SiteApp.loadPins();
      buildTagFilters();
      wireControls();
      renderPins();
    } catch (err) {
      const board = document.getElementById('pin-masonry');
      if (board) {
        board.innerHTML = `<div class="status-box status-box--error">Could not load pins: ${window.ObsidianMarkdown.escapeHtml(err.message)}</div>`;
      }
    }
  }

  function buildTagFilters() {
    const wrap = document.getElementById('tag-filters');
    if (!wrap) return;
    const tagSet = new Set();
    for (const p of allPins) {
      if (Array.isArray(p.tags)) {
        p.tags.forEach((t) => tagSet.add(t));
      }
    }
    const tags = Array.from(tagSet).sort();
    wrap.innerHTML = '';

    for (const tag of tags) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-pill';
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = `#${tag}`;
      btn.addEventListener('click', () => {
        activeTag = activeTag === tag ? '' : tag;
        wrap.querySelectorAll('button').forEach((b) => {
          b.setAttribute('aria-pressed', b.textContent === `#${activeTag}` ? 'true' : 'false');
        });
        renderPins();
      });
      wrap.appendChild(btn);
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
      if (activeTag && (!Array.isArray(pin.tags) || !pin.tags.includes(activeTag))) return false;
      if (searchQuery) {
        const hay = `${pin.title || ''} ${pin.body || ''} ${pin.source || ''} ${(pin.tags || []).join(' ')}`.toLowerCase();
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
