/**
 * Shared Site Utilities: DOM builder, data loading, formatters, universal link icon pills,
 * bio/image framing, shared collection list renderers, pin cards, native lightbox, and shell boot.
 */
(function (global) {
  'use strict';

  const LINK_ICON_SVG =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>' +
    '<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>' +
    '</svg>';

  const ALLOWED_PIN_TYPES = new Set(['note', 'link', 'image']);

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === undefined || val === null) continue;
        if (key === 'class') node.className = val;
        else if (key === 'dataset' && typeof val === 'object') Object.assign(node.dataset, val);
        else if (key === 'html') node.innerHTML = val;
        else if (key.startsWith('on') && typeof val === 'function') node.addEventListener(key.slice(2), val);
        else if (key in node && key !== 'list' && key !== 'type' && key !== 'role') node[key] = val;
        else if (val !== false) node.setAttribute(key, val === true ? '' : String(val));
      }
    }
    for (const child of children.flat()) {
      if (child === undefined || child === null || child === false) continue;
      node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
    return res.json();
  }

  const loadSiteConfig = () => fetchJson('data/site.json');
  const loadPins = () => fetchJson('data/pins.json');

  function formatMonthYear(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[2]}.${m[1]}` : String(dateStr || '');
  }

  function formatDateDot(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[2]}.${m[3]}.${m[1]}` : String(dateStr || '');
  }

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

  function formatDisplayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
      return `${u.host}${path}`;
    } catch {
      return String(rawUrl || '');
    }
  }

  /**
   * Renders a bio paragraph where EVERY Markdown link displays the universal link icon.
   */
  function renderBioParagraph(text) {
    const { escapeHtml: esc, sanitizeUrl } = global.ObsidianMarkdown;
    const parts = [];
    const regex = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) parts.push(esc(text.slice(lastIndex, match.index)));
      const label = esc(match[1]);
      const urlPart = match[2].split('|')[0];
      const href = esc(sanitizeUrl(urlPart));
      const extAttrs = /^https?:\/\//i.test(urlPart) ? ' target="_blank" rel="noopener noreferrer"' : '';
      parts.push(
        `<a class="inline-pill" href="${href}"${extAttrs}>` +
          `<span class="inline-pill__icon" aria-hidden="true">${LINK_ICON_SVG}</span>` +
          `<span>${label}</span>` +
        `</a>`
      );
      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) parts.push(esc(text.slice(lastIndex)));
    return parts.join('');
  }

  /**
   * Creates a consistent bio image card supporting landscape, portrait, and square images.
   */
  function createBioImageFigure(imgItem, onImageClick) {
    const figure = el('figure', { class: 'bio-figure', dataset: { orientation: 'landscape' } });
    const img = el('img', {
      src: global.ObsidianMarkdown.sanitizeUrl(imgItem.src || ''),
      alt: imgItem.alt || imgItem.caption || 'Bio visual',
      loading: 'lazy',
    });

    function classifyOrientation() {
      const { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h) return;
      const ratio = w / h;
      figure.dataset.orientation = ratio >= 0.88 && ratio <= 1.14 ? 'square' : ratio < 0.88 ? 'portrait' : 'landscape';
    }
    img.addEventListener('load', classifyOrientation);
    if (img.complete) classifyOrientation();

    const btn = el(
      'button',
      {
        type: 'button',
        class: 'bio-figure__btn',
        'aria-label': `Inspect image: ${imgItem.alt || imgItem.caption || 'Bio image'}`,
        onclick:
          typeof onImageClick === 'function'
            ? () => onImageClick({ title: imgItem.alt || imgItem.caption || 'Image', image: imgItem.src, body: imgItem.caption || '' })
            : undefined,
      },
      img
    );
    figure.append(btn);
    if (imgItem.caption) figure.append(el('figcaption', { class: 'bio-figure__caption' }, imgItem.caption));
    return figure;
  }

  /**
   * Renders bio paragraphs, bio images gallery, and optional social links into `bioEl`.
   * Shared by public pages and the local Studio live bio preview.
   */
  function renderBioContent(bioEl, site, options) {
    if (!bioEl || !site) return;
    const opts = options || {};
    const resolveUrl = typeof opts.resolveUrl === 'function' ? opts.resolveUrl : (u) => u;
    const nodes = [];
    const inlineImages = [];

    for (const rawPara of site.bio || []) {
      const trimmed = String(rawPara || '').trim();
      if (!trimmed) continue;
      const imgOnly = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imgOnly) {
        inlineImages.push({ alt: imgOnly[1], src: imgOnly[2], caption: imgOnly[1] });
        continue;
      }
      nodes.push(el('p', { html: renderBioParagraph(trimmed) }));
    }

    const allBioImages = [
      ...(Array.isArray(site.bioImages) ? site.bioImages.filter((i) => i && i.src && String(i.src).trim()) : []),
      ...inlineImages,
    ];
    if (allBioImages.length > 0) {
      nodes.push(
        el(
          'div',
          { class: 'bio-gallery', 'aria-label': opts.galleryLabel || 'Bio images' },
          allBioImages.map((item) =>
            createBioImageFigure(
              { src: resolveUrl(item.src), alt: item.alt || '', caption: item.caption || '' },
              opts.onImageClick
            )
          )
        )
      );
    }

    if (opts.includeSocials !== false && Array.isArray(site.socials) && site.socials.length > 0) {
      const links = site.socials
        .filter((s) => s && s.label && s.url)
        .map((s) => {
          const isExternal = /^https?:\/\//i.test(s.url);
          return el('a', {
            href: global.ObsidianMarkdown.sanitizeUrl(s.url),
            target: isExternal ? '_blank' : undefined,
            rel: isExternal ? 'noopener noreferrer' : undefined,
            html: `${LINK_ICON_SVG}<span>${global.ObsidianMarkdown.escapeHtml(s.label)}</span>`,
          });
        });
      if (links.length > 0) nodes.push(el('div', { class: 'bio-socials' }, links));
    }

    if (nodes.length === 0 && opts.emptyHtml) {
      bioEl.innerHTML = opts.emptyHtml;
    } else {
      bioEl.replaceChildren(...nodes);
    }
  }

  function renderIdentityAndBio(site, lightbox) {
    const nameEl = document.getElementById('site-name');
    const subEl = document.getElementById('site-subtitle');
    const avatarEl = document.getElementById('site-avatar');

    if (nameEl) {
      const link = nameEl.querySelector('a');
      (link || nameEl).textContent = site.name || 'Ken';
    }
    if (subEl) subEl.textContent = site.subtitle || '';
    if (avatarEl) {
      if (site.avatar) {
        avatarEl.src = global.ObsidianMarkdown.sanitizeUrl(site.avatar);
        avatarEl.alt = `${site.name || 'Site'} avatar`;
        avatarEl.hidden = false;
      } else {
        avatarEl.hidden = true;
      }
    }

    renderBioContent(document.getElementById('bio-content'), site, {
      onImageClick: lightbox ? (payload) => lightbox.open(payload) : undefined,
      includeSocials: true,
    });
  }

  function renderLeaderList(listEl, items, options) {
    if (!listEl) return;
    const { hrefBase, itemClass, emptyText, showSummary, limit } = options;
    const slice = Array.isArray(items)
      ? (typeof limit === 'number' && limit > 0 ? items.slice(0, limit) : items)
      : [];

    if (slice.length === 0) {
      listEl.replaceChildren(el('li', { class: 'status-box' }, emptyText));
      return;
    }

    const nodes = slice.map((item) => {
      const a = el(
        'a',
        {
          class: 'leader-link',
          href: `${hrefBase}?slug=${encodeURIComponent(item.slug)}`,
          title: item.lastEdited ? `Published ${item.date} · Last edited ${formatTimestamp(item.lastEdited)}` : undefined,
        },
        el('span', { class: 'leader-title' }, item.title),
        el('span', { class: 'leader-dash', 'aria-hidden': 'true' }),
        el('time', { class: 'leader-date', datetime: item.date || '' }, formatMonthYear(item.date))
      );
      const summaryNode = showSummary && item.summary ? el('p', { class: 'project-desc' }, item.summary) : null;
      return el('li', { class: itemClass }, a, summaryNode);
    });
    listEl.replaceChildren(...nodes);
  }

  function renderReadingReflectionsList(listEl, items, limit) {
    renderLeaderList(listEl, items, {
      hrefBase: 'reading-reflection.html',
      itemClass: 'leader-item',
      emptyText: 'No reading reflections published yet.',
      showSummary: false,
      limit,
    });
  }

  function renderEssaysList(listEl, essays, limit) {
    renderLeaderList(listEl, essays, {
      hrefBase: 'essay.html',
      itemClass: 'leader-item',
      emptyText: 'No essays published yet.',
      showSummary: false,
      limit,
    });
  }

  function renderProjectsList(listEl, projects) {
    renderLeaderList(listEl, projects, {
      hrefBase: 'project.html',
      itemClass: 'project-item',
      emptyText: 'No projects published yet.',
      showSummary: true,
    });
  }

  /**
   * Renders a Pinboard card (types strictly: note, link, image; no tags).
   */
  function createPinCardElement(pin, onImageClick) {
    const pinType = ALLOWED_PIN_TYPES.has(pin.type) ? pin.type : 'note';
    const children = [
      el(
        'div',
        { class: 'pin-card__head' },
        el('span', { class: 'pin-type-badge' }, pinType),
        pin.date ? el('time', { datetime: pin.date }, formatDateDot(pin.date)) : null
      ),
    ];

    if (pin.title) {
      let titleContent = pin.title;
      if (pin.url) {
        const isExt = /^https?:\/\//i.test(pin.url);
        titleContent = el('a', {
          href: global.ObsidianMarkdown.sanitizeUrl(pin.url),
          target: isExt ? '_blank' : undefined,
          rel: isExt ? 'noopener noreferrer' : undefined,
          html:
            `<span style="color: var(--accent-hover); display: inline-flex; flex-shrink: 0;">${LINK_ICON_SVG}</span>` +
            `<span>${global.ObsidianMarkdown.escapeHtml(pin.title)}</span>`,
        });
      }
      children.push(el('h3', { class: 'pin-card__title' }, titleContent));
    }

    if (pin.image) {
      children.push(
        el(
          'button',
          {
            type: 'button',
            class: 'pin-card__media',
            'aria-label': `Inspect image: ${pin.title || 'Pin image'}`,
            onclick: typeof onImageClick === 'function' ? () => onImageClick(pin) : undefined,
          },
          el('img', {
            src: global.ObsidianMarkdown.sanitizeUrl(pin.image),
            alt: pin.title || 'Pinned visual',
            loading: 'lazy',
          })
        )
      );
    }

    if (pin.body) children.push(el('p', { class: 'pin-card__body' }, pin.body));
    if (pin.source) children.push(el('div', { class: 'pin-card__source' }, pin.source));

    return el('article', { class: `pin-card pin-card--${pinType}` }, children);
  }

  /**
   * Fallback light-dismiss for <dialog closedby="any"> in browsers lacking `closedBy`.
   */
  function enableDialogLightDismiss(dialog, closeValue) {
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      const inside = r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right;
      if (!inside) dialog.close(closeValue !== undefined ? closeValue : '');
    });
  }

  function setupLightbox(dialog) {
    if (!dialog) return { open: () => {} };
    const titleEl = dialog.querySelector('[data-lightbox-title]');
    const imgEl = dialog.querySelector('[data-lightbox-img]');
    const capEl = dialog.querySelector('[data-lightbox-caption]');

    if (!dialog.dataset.lightboxBound) {
      dialog.dataset.lightboxBound = 'true';
      enableDialogLightDismiss(dialog, '');
      dialog.addEventListener('close', () => {
        dialog.returnValue = '';
      });
    }

    return {
      open(item) {
        if (titleEl) titleEl.textContent = item.title || 'Image';
        if (imgEl) {
          imgEl.src = global.ObsidianMarkdown.sanitizeUrl(item.image || item.src || '');
          imgEl.alt = item.title || 'Preview image';
        }
        if (capEl) capEl.textContent = item.body || item.caption || '';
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

  async function bootPublicShell(options) {
    const { titlePrefix, lightbox } = options || {};
    try {
      const site = await loadSiteConfig();
      const baseTitle = site.siteTitle || site.name || 'Personal Website';
      document.title = titlePrefix ? `${titlePrefix} — ${baseTitle}` : baseTitle;
      renderIdentityAndBio(site, lightbox);
      renderFooter(site);
      return site;
    } catch (err) {
      const bio = document.getElementById('bio-content');
      if (bio) {
        bio.replaceChildren(
          el('div', { class: 'status-box status-box--error' }, `Could not load site configuration: ${err.message}`)
        );
      }
      return null;
    }
  }

  global.SiteApp = {
    LINK_ICON_SVG,
    ALLOWED_PIN_TYPES,
    el,
    loadSiteConfig,
    loadPins,
    formatMonthYear,
    formatDateDot,
    formatTimestamp,
    formatDisplayUrl,
    renderBioParagraph,
    createBioImageFigure,
    renderBioContent,
    renderIdentityAndBio,
    renderReadingReflectionsList,
    renderEssaysList,
    renderProjectsList,
    createPinCardElement,
    enableDialogLightDismiss,
    setupLightbox,
    renderFooter,
    bootPublicShell,
  };
})(window);
