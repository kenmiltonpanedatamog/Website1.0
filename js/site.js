/**
 * Shared Site Utilities: data loading, date formatting, inline icon pills, lightbox
 */
(function (global) {
  'use strict';

  const INLINE_ICONS = {
    github:
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M12 .5A12 12 0 0 0 8.2 23.9c.6.1.8-.2.8-.6v-2.1c-3.3.7-4-1.4-4-1.4-.5-1.4-1.3-1.7-1.3-1.7-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.4 11.4 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5Z"/></svg>',
    obsidian:
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="12 2 19 8 16 21 6 19 5 9 12 2"/></svg>',
    note:
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    link:
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  };

  async function loadSiteConfig() {
    const res = await fetch('data/site.json');
    if (!res.ok) throw new Error(`Failed to load data/site.json (${res.status})`);
    return res.json();
  }

  async function loadPins() {
    const res = await fetch('data/pins.json');
    if (!res.ok) throw new Error(`Failed to load data/pins.json (${res.status})`);
    return res.json();
  }

  /**
   * Formats YYYY-MM-DD into Tercek-style MM.YYYY (for compact lists)
   */
  function formatMonthYear(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(dateStr || '');
    return `${m[2]}.${m[1]}`;
  }

  /**
   * Formats YYYY-MM-DD into clean MM.DD.YYYY
   */
  function formatDateDot(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(dateStr || '');
    return `${m[2]}.${m[3]}.${m[1]}`;
  }

  /**
   * Formats an ISO-8601 GitHub commit timestamp into a concise local date+time string
   */
  function formatTimestamp(isoStr) {
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }

  /**
   * Renders a bio paragraph supporting Arian-style inline icon pills:
   * [Label](https://example.com|github) or standard [Label](https://example.com)
   */
  function renderBioParagraph(text) {
    const esc = global.ObsidianMarkdown.escapeHtml;
    const safeUrl = global.ObsidianMarkdown.sanitizeUrl;
    const parts = [];
    const regex = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(esc(text.slice(lastIndex, match.index)));
      }
      const label = esc(match[1]);
      const rawTarget = match[2];
      const [urlPart, iconKey] = rawTarget.split('|');
      const href = esc(safeUrl(urlPart));
      const isExternal = /^https?:\/\//i.test(urlPart);
      const extAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';

      if (iconKey && INLINE_ICONS[iconKey.toLowerCase()]) {
        const iconSvg = INLINE_ICONS[iconKey.toLowerCase()];
        parts.push(
          `<a class="inline-pill" href="${href}"${extAttrs}>` +
            `<span class="inline-pill__icon" aria-hidden="true">${iconSvg}</span>` +
            `<span>${label}</span>` +
          `</a>`
        );
      } else {
        parts.push(`<a href="${href}"${extAttrs}>${label}</a>`);
      }
      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) {
      parts.push(esc(text.slice(lastIndex)));
    }
    return parts.join('');
  }

  /**
   * Renders a Pinboard card DOM element (shared by homepage preview & full pinboard)
   */
  function createPinCardElement(pin, onImageClick) {
    const article = document.createElement('article');
    article.className = `pin-card pin-card--${pin.type || 'note'}`;

    const head = document.createElement('div');
    head.className = 'pin-card__head';

    const badge = document.createElement('span');
    badge.className = 'pin-type-badge';
    badge.textContent = pin.type || 'note';
    head.appendChild(badge);

    if (pin.date) {
      const time = document.createElement('time');
      time.dateTime = pin.date;
      time.textContent = formatDateDot(pin.date);
      head.appendChild(time);
    }
    article.appendChild(head);

    if (pin.title) {
      const h3 = document.createElement('h3');
      h3.className = 'pin-card__title';
      if (pin.url) {
        const a = document.createElement('a');
        a.href = global.ObsidianMarkdown.sanitizeUrl(pin.url);
        if (/^https?:\/\//i.test(pin.url)) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        a.textContent = pin.title;
        const arrow = document.createElement('span');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '↗';
        arrow.style.color = 'var(--accent-hover)';
        arrow.style.fontSize = '0.85em';
        a.appendChild(arrow);
        h3.appendChild(a);
      } else {
        h3.textContent = pin.title;
      }
      article.appendChild(h3);
    }

    if (pin.image) {
      const mediaBtn = document.createElement('button');
      mediaBtn.type = 'button';
      mediaBtn.className = 'pin-card__media';
      mediaBtn.setAttribute('aria-label', `Inspect image: ${pin.title || 'Pin image'}`);
      const img = document.createElement('img');
      img.src = global.ObsidianMarkdown.sanitizeUrl(pin.image);
      img.alt = pin.title || 'Pinned visual';
      img.loading = 'lazy';
      mediaBtn.appendChild(img);
      if (typeof onImageClick === 'function') {
        mediaBtn.addEventListener('click', () => onImageClick(pin));
      }
      article.appendChild(mediaBtn);
    }

    if (pin.body) {
      const p = document.createElement('p');
      p.className = 'pin-card__body';
      p.textContent = pin.type === 'quote' ? `“${pin.body}”` : pin.body;
      article.appendChild(p);
    }

    if (pin.source) {
      const src = document.createElement('div');
      src.className = 'pin-card__source';
      src.textContent = pin.type === 'quote' ? `— ${pin.source}` : pin.source;
      article.appendChild(src);
    }

    if (Array.isArray(pin.tags) && pin.tags.length > 0) {
      const tagsWrap = document.createElement('div');
      tagsWrap.className = 'pin-tags';
      for (const tag of pin.tags) {
        const span = document.createElement('span');
        span.className = 'tag-pill';
        span.textContent = `#${tag}`;
        tagsWrap.appendChild(span);
      }
      article.appendChild(tagsWrap);
    }

    return article;
  }

  /**
   * Wire native <dialog class="lightbox" closedby="any"> with light-dismiss fallback
   */
  function setupLightbox(dialog) {
    if (!dialog) return { open: () => {} };

    const titleEl = dialog.querySelector('[data-lightbox-title]');
    const imgEl = dialog.querySelector('[data-lightbox-img]');
    const capEl = dialog.querySelector('[data-lightbox-caption]');

    // Progressive fallback when closedby="any" is unsupported
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      });
    }

    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });

    return {
      open(pin) {
        if (titleEl) titleEl.textContent = pin.title || 'Image';
        if (imgEl) {
          imgEl.src = global.ObsidianMarkdown.sanitizeUrl(pin.image);
          imgEl.alt = pin.title || 'Pinned image';
        }
        if (capEl) capEl.textContent = pin.body || '';
        dialog.showModal();
      },
    };
  }

  function renderFooter(site) {
    const noteEl = document.getElementById('footer-note');
    const repoEl = document.getElementById('footer-repo');
    if (noteEl && site.footerNote) noteEl.textContent = site.footerNote;
    if (repoEl && site.github) {
      repoEl.href = `https://github.com/${site.github.owner}/${site.github.repo}`;
      repoEl.textContent = `${site.github.owner}/${site.github.repo}`;
    }
  }

  global.SiteApp = {
    loadSiteConfig,
    loadPins,
    formatMonthYear,
    formatDateDot,
    formatTimestamp,
    renderBioParagraph,
    createPinCardElement,
    setupLightbox,
    renderFooter,
  };
})(window);
