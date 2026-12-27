/**
 * Shared Site Utilities: data loading, date formatting, universal link icon pills,
 * consistent multi-orientation Bio image framing, shared list renderers, and lightbox.
 */
(function (global) {
  'use strict';

  const LINK_ICON_SVG =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>' +
    '<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>' +
    '</svg>';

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

  function formatMonthYear(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(dateStr || '');
    return `${m[2]}.${m[1]}`;
  }

  function formatDateDot(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(dateStr || '');
    return `${m[2]}.${m[3]}.${m[1]}`;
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

  /**
   * Renders a bio paragraph where EVERY link displays the universal link icon
   * regardless of link destination or legacy `|icon` suffix.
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
      const urlPart = rawTarget.split('|')[0];
      const href = esc(safeUrl(urlPart));
      const isExternal = /^https?:\/\//i.test(urlPart);
      const extAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';

      parts.push(
        `<a class="inline-pill" href="${href}"${extAttrs}>` +
          `<span class="inline-pill__icon" aria-hidden="true">${LINK_ICON_SVG}</span>` +
          `<span>${label}</span>` +
        `</a>`
      );
      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) {
      parts.push(esc(text.slice(lastIndex)));
    }
    return parts.join('');
  }

  /**
   * Creates a consistent bio image card supporting landscape, portrait, and square images.
   * Detects natural image aspect ratio on load so every frame stays uniform in height
   * without awkward cropping or distortion.
   */
  function createBioImageFigure(imgItem, onImageClick) {
    const figure = document.createElement('figure');
    figure.className = 'bio-figure';
    figure.dataset.orientation = 'landscape';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bio-figure__btn';
    btn.setAttribute('aria-label', `Inspect image: ${imgItem.alt || imgItem.caption || 'Bio image'}`);

    const img = document.createElement('img');
    img.src = global.ObsidianMarkdown.sanitizeUrl(imgItem.src || '');
    img.alt = imgItem.alt || imgItem.caption || 'Bio visual';
    img.loading = 'lazy';

    function classifyOrientation() {
      const w = img.naturalWidth || 0;
      const h = img.naturalHeight || 0;
      if (!w || !h) return;
      const ratio = w / h;
      if (ratio >= 0.88 && ratio <= 1.14) {
        figure.dataset.orientation = 'square';
      } else if (ratio < 0.88) {
        figure.dataset.orientation = 'portrait';
      } else {
        figure.dataset.orientation = 'landscape';
      }
    }

    img.addEventListener('load', classifyOrientation);
    if (img.complete) classifyOrientation();

    btn.appendChild(img);
    if (typeof onImageClick === 'function') {
      btn.addEventListener('click', () =>
        onImageClick({
          title: imgItem.alt || imgItem.caption || 'Image',
          image: imgItem.src,
          body: imgItem.caption || '',
        })
      );
    }
    figure.appendChild(btn);

    if (imgItem.caption) {
      const cap = document.createElement('figcaption');
      cap.className = 'bio-figure__caption';
      cap.textContent = imgItem.caption;
      figure.appendChild(cap);
    }

    return figure;
  }

  /**
   * Renders Identity (left rail) and Bio (right column) identically across
   * index.html, essays.html, projects.html, and pinboard.html.
   */
  function renderIdentityAndBio(site, lightbox) {
    const nameEl = document.getElementById('site-name');
    const subEl = document.getElementById('site-subtitle');
    const avatarEl = document.getElementById('site-avatar');

    if (nameEl) {
      const link = nameEl.querySelector('a');
      if (link) link.textContent = site.name || 'Ken';
      else nameEl.textContent = site.name || 'Ken';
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

    const bioEl = document.getElementById('bio-content');
    if (!bioEl) return;
    bioEl.innerHTML = '';

    const inlineImages = [];
    for (const rawPara of site.bio || []) {
      const trimmed = String(rawPara || '').trim();
      if (!trimmed) continue;
      // Support standalone Markdown image lines ![alt](src) inside bio paragraphs too
      const imgOnly = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imgOnly) {
        inlineImages.push({ alt: imgOnly[1], src: imgOnly[2], caption: imgOnly[1] });
        continue;
      }
      const p = document.createElement('p');
      p.innerHTML = renderBioParagraph(trimmed);
      bioEl.appendChild(p);
    }

    const allBioImages = [
      ...(Array.isArray(site.bioImages) ? site.bioImages.filter((i) => i && i.src) : []),
      ...inlineImages,
    ];
    if (allBioImages.length > 0) {
      const gallery = document.createElement('div');
      gallery.className = 'bio-gallery';
      gallery.setAttribute('aria-label', 'Bio images');
      for (const imgItem of allBioImages) {
        gallery.appendChild(createBioImageFigure(imgItem, (payload) => lightbox && lightbox.open(payload)));
      }
      bioEl.appendChild(gallery);
    }

    if (Array.isArray(site.socials) && site.socials.length > 0) {
      const nav = document.createElement('div');
      nav.className = 'bio-socials';
      for (const s of site.socials) {
        if (!s || !s.label || !s.url) continue;
        const a = document.createElement('a');
        a.href = global.ObsidianMarkdown.sanitizeUrl(s.url);
        if (/^https?:\/\//i.test(s.url)) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        a.innerHTML = `${LINK_ICON_SVG}<span>${global.ObsidianMarkdown.escapeHtml(s.label)}</span>`;
        nav.appendChild(a);
      }
      if (nav.children.length > 0) bioEl.appendChild(nav);
    }
  }

  /**
   * Renders Tercek-style Essays list (optional limit for homepage preview).
   */
  function renderEssaysList(listEl, essays, limit) {
    if (!listEl) return;
    listEl.innerHTML = '';

    const items = typeof limit === 'number' && limit > 0 ? essays.slice(0, limit) : essays;
    if (items.length === 0) {
      listEl.innerHTML = '<li class="status-box">No essays published yet.</li>';
      return;
    }

    for (const essay of items) {
      const li = document.createElement('li');
      li.className = 'leader-item';

      const a = document.createElement('a');
      a.className = 'leader-link';
      a.href = `essay.html?slug=${encodeURIComponent(essay.slug)}`;
      if (essay.lastEdited) {
        a.title = `Published ${essay.date} · Last edited ${formatTimestamp(essay.lastEdited)}`;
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
      dateEl.textContent = formatMonthYear(essay.date);

      a.append(titleSpan, dashSpan, dateEl);
      li.appendChild(a);
      listEl.appendChild(li);
    }
  }

  /**
   * Renders Tercek-style Projects list where clicking each project title opens
   * project.html?slug=<slug> (identical to essays, with optional project link inside).
   */
  function renderProjectsList(listEl, projects) {
    if (!listEl) return;
    listEl.innerHTML = '';

    if (!Array.isArray(projects) || projects.length === 0) {
      listEl.innerHTML = '<li class="status-box">No projects published yet.</li>';
      return;
    }

    for (const proj of projects) {
      const li = document.createElement('li');
      li.className = 'project-item';

      const a = document.createElement('a');
      a.className = 'leader-link';
      a.href = `project.html?slug=${encodeURIComponent(proj.slug)}`;
      if (proj.lastEdited) {
        a.title = `Published ${proj.date} · Last edited ${formatTimestamp(proj.lastEdited)}`;
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'leader-title';
      titleSpan.textContent = proj.title;

      const dashSpan = document.createElement('span');
      dashSpan.className = 'leader-dash';
      dashSpan.setAttribute('aria-hidden', 'true');

      const dateEl = document.createElement('time');
      dateEl.className = 'leader-date';
      dateEl.dateTime = proj.date || '';
      dateEl.textContent = formatMonthYear(proj.date);

      a.append(titleSpan, dashSpan, dateEl);
      li.appendChild(a);

      if (proj.summary) {
        const desc = document.createElement('p');
        desc.className = 'project-desc';
        desc.textContent = proj.summary;
        li.appendChild(desc);
      }

      listEl.appendChild(li);
    }
  }

  /**
   * Renders a Pinboard card (types strictly: note, link, image; no tags).
   */
  function createPinCardElement(pin, onImageClick) {
    const allowedTypes = new Set(['note', 'link', 'image']);
    const pinType = allowedTypes.has(pin.type) ? pin.type : 'note';

    const article = document.createElement('article');
    article.className = `pin-card pin-card--${pinType}`;

    const head = document.createElement('div');
    head.className = 'pin-card__head';

    const badge = document.createElement('span');
    badge.className = 'pin-type-badge';
    badge.textContent = pinType;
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
        a.innerHTML =
          `<span style="color: var(--accent-hover); display: inline-flex; flex-shrink: 0;">${LINK_ICON_SVG}</span>` +
          `<span>${global.ObsidianMarkdown.escapeHtml(pin.title)}</span>`;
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
      p.textContent = pin.body;
      article.appendChild(p);
    }

    if (pin.source) {
      const src = document.createElement('div');
      src.className = 'pin-card__source';
      src.textContent = pin.source;
      article.appendChild(src);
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

  global.SiteApp = {
    LINK_ICON_SVG,
    loadSiteConfig,
    loadPins,
    formatMonthYear,
    formatDateDot,
    formatTimestamp,
    renderBioParagraph,
    createBioImageFigure,
    renderIdentityAndBio,
    renderEssaysList,
    renderProjectsList,
    createPinCardElement,
    setupLightbox,
    renderFooter,
  };
})(window);
