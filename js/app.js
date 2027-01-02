/**
 * Unified Public Site Controller
 * Drives index.html, essays.html, projects.html, notes.html, essay.html, and project.html
 * via <body data-page="home|essays|projects|notes|essay|project">.
 */
(function () {
  'use strict';

  // Keep address bar free of .html extensions on GitHub Pages
  if (location.protocol !== 'file:') {
    if (location.pathname.endsWith('/index.html')) {
      history.replaceState(null, '', location.pathname.slice(0, -10) + location.search + location.hash);
    } else if (location.pathname.endsWith('.html')) {
      history.replaceState(null, '', location.pathname.slice(0, -5) + location.search + location.hash);
    }
  }

  const HOME_LIMIT = 5;
  const FALLBACK_SITE = {
    name: 'Ken',
    github: {
      owner: 'kenmiltonpanedatamog',
      repo: 'Website1.0',
      branch: 'main',
      readingsPath: 'readings',
      essaysPath: 'essays',
      projectsPath: 'projects',
    },
  };

  function statusNode(tag, text, isError) {
    return window.SiteApp.el(tag, { class: isError ? 'status-box status-box--error' : 'status-box' }, text);
  }

  function updateQueryParams(updates) {
    if (location.protocol === 'file:') return;
    const params = new URLSearchParams(window.location.search);
    for (const [key, val] of Object.entries(updates)) {
      if (val) params.set(key, val);
      else params.delete(key);
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    history.replaceState(null, '', nextUrl);
  }

  function bindSearchShortcuts(searchInput, onClear) {
    if (!searchInput) return;
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInput.focus();
      if (typeof searchInput.select === 'function') searchInput.select();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (searchInput.value) {
        searchInput.value = '';
        if (typeof onClear === 'function') onClear();
      } else {
        searchInput.blur();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Home Page
     ------------------------------------------------------------------------ */
  async function initHome() {
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('media-lightbox'));
    const notesPromise = window.SiteApp.loadNotes();
    const site = await window.SiteApp.bootPublicShell({ lightbox });
    const gh = site && site.github;

    await Promise.all([
      (async () => {
        const listEl = document.getElementById('projects-list');
        try {
          const res = await window.GitHubBlog.loadProjectsIndex(gh);
          const pinned = (res.projects || []).filter((p) => Boolean(p.pinned));
          const order = (site && site.projectOrder && site.projectOrder.pinned) || [];
          const ordered = window.SiteApp.orderItems(pinned, order, 'slug');
          window.SiteApp.renderProjectsList(listEl, ordered, {
            emptyText: 'No projects are pinned to the homepage yet.',
            limit: HOME_LIMIT,
          });
        } catch (err) {
          if (listEl) listEl.replaceChildren(statusNode('li', `Could not load projects: ${err.message}`, true));
        }
      })(),
      (async () => {
        const listEl = document.getElementById('readings-list');
        if (!listEl) return;
        try {
          const res = await window.GitHubBlog.loadReadingsIndex(gh);
          window.SiteApp.renderReadingsList(listEl, res.readings || [], HOME_LIMIT);
        } catch (err) {
          listEl.replaceChildren(statusNode('li', `Could not load readings: ${err.message}`, true));
        }
      })(),
      (async () => {
        const listEl = document.getElementById('essays-list');
        try {
          const res = await window.GitHubBlog.loadEssaysIndex(gh);
          window.SiteApp.renderEssaysList(listEl, res.essays || [], HOME_LIMIT);
        } catch (err) {
          if (listEl) listEl.replaceChildren(statusNode('li', `Could not load essays: ${err.message}`, true));
        }
      })(),
      (async () => {
        const gridEl = document.getElementById('note-preview-grid');
        if (!gridEl) return;
        try {
          const pins = await notesPromise;
          const homeNotes = (Array.isArray(pins) ? pins : []).filter((p) => Boolean(p.pinnedHome));
          if (homeNotes.length === 0) {
            gridEl.replaceChildren(statusNode('div', 'No notes are pinned to the homepage yet.', false));
            return;
          }
          gridEl.replaceChildren(
            ...homeNotes.map((pin) => window.SiteApp.createNoteCardElement(pin, (p) => lightbox.open(p)))
          );
        } catch (err) {
          gridEl.replaceChildren(statusNode('div', `Could not load notes: ${err.message}`, true));
        }
      })(),
    ]);
  }

  function renderSectionAbout(sectionKey, site) {
    const aboutDetails = document.getElementById(`${sectionKey}-about`);
    const aboutBody = document.getElementById(`${sectionKey}-about-body`);
    if (!aboutDetails || !aboutBody) return;
    const raw =
      (site && site.sectionAbout && typeof site.sectionAbout[sectionKey] === 'string'
        ? site.sectionAbout[sectionKey]
        : sectionKey === 'readings' && site && typeof site.readingsAbout === 'string'
        ? site.readingsAbout
        : '');
    const aboutMd = raw.trim();
    if (aboutMd) {
      const rendered = window.ObsidianMarkdown.render(aboutMd, { plainHeadings: true });
      aboutBody.innerHTML = rendered.html;
      aboutDetails.hidden = false;
    } else {
      aboutDetails.hidden = true;
    }
  }

  /* ------------------------------------------------------------------------
     Archive Pages (projects.html, readings.html, essays.html)
     ------------------------------------------------------------------------ */
  async function initArchive(kind) {
    const isProjects = kind === 'projects';
    const isReading = kind === 'readings';
    const titlePrefix = isProjects ? 'Projects' : isReading ? 'Readings' : 'Essays';
    const singular = isProjects ? 'project' : isReading ? 'reading' : 'essay';
    const plural = isReading ? 'readings' : kind;
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('media-lightbox'));
    const site = await window.SiteApp.bootPublicShell({ titlePrefix, lightbox });

    const listEl = document.getElementById(`${kind}-list`);
    const countEl = document.getElementById(`${kind}-count`);
    const searchInput = document.getElementById(`${kind}-search`);
    const { pluralize, formatDate, orderItems } = window.SiteApp;

    renderSectionAbout(kind, site);

    try {
      const res = await window.GitHubBlog.loadCollectionIndex(kind, site && site.github);
      let items = res.items || [];
      if (isProjects) {
        const order = (site && site.projectOrder && site.projectOrder.all) || [];
        items = orderItems(items, order, 'slug');
      }

      const initialQuery = (new URLSearchParams(window.location.search).get('q') || '').trim();
      if (searchInput && initialQuery) searchInput.value = initialQuery;

      function renderFiltered() {
        const query = searchInput ? (searchInput.value || '').trim().toLowerCase() : '';
        updateQueryParams({ q: searchInput ? searchInput.value.trim() : '' });
        const filtered = query
          ? items.filter((item) => {
              const sourcesText = Array.isArray(item.sources) ? item.sources.join(' ') : '';
              const hay = `${item.title || ''} ${item.summary || ''} ${item.link || ''} ${item.readingPeriod || ''} ${sourcesText} ${item.date || ''} ${formatDate(item.date)}`.toLowerCase();
              return hay.includes(query);
            })
          : items;

        if (countEl) {
          countEl.textContent = query
            ? `${filtered.length} of ${pluralize(items.length, singular, plural)}`
            : pluralize(items.length, singular, plural);
        }

        if (isProjects) {
          window.SiteApp.renderProjectsList(listEl, filtered, {
            emptyText: query ? 'No projects match your search.' : 'No projects published yet.',
          });
        } else if (isReading) {
          window.SiteApp.renderReadingsList(listEl, filtered);
          if (query && filtered.length === 0 && listEl) {
            listEl.replaceChildren(statusNode('li', 'No readings match your search.', false));
          }
        } else {
          window.SiteApp.renderEssaysList(listEl, filtered);
          if (query && filtered.length === 0 && listEl) {
            listEl.replaceChildren(statusNode('li', 'No essays match your search.', false));
          }
        }
      }

      if (searchInput) {
        searchInput.oninput = () => renderFiltered();
        bindSearchShortcuts(searchInput, () => renderFiltered());
      }
      renderFiltered();
    } catch (err) {
      if (countEl) countEl.textContent = 'Unavailable';
      if (listEl) listEl.replaceChildren(statusNode('li', `Could not load ${plural}: ${err.message}`, true));
    }
  }

  /* ------------------------------------------------------------------------
     Notes Page (notes.html)
     ------------------------------------------------------------------------ */
  async function initNotes() {
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('media-lightbox'));
    const notesPromise = window.SiteApp.loadNotes();
    const site = await window.SiteApp.bootPublicShell({ titlePrefix: 'Notes', lightbox });
    renderSectionAbout('notes', site);

    const board = document.getElementById('note-masonry');
    const countEl = document.getElementById('notes-count');
    const searchInput = document.getElementById('note-search');
    const activeBtn = document.querySelector('[data-note-type][aria-pressed="true"]');
    const urlParams = new URLSearchParams(window.location.search);
    const paramType = (urlParams.get('type') || '').trim().toLowerCase();
    const paramQuery = (urlParams.get('q') || '').trim();
    let allNotes = [];
    let activeType =
      paramType === 'all' || window.SiteApp.ALLOWED_NOTE_TYPES.has(paramType)
        ? paramType
        : (activeBtn && activeBtn.dataset.noteType) || 'all';
    if (searchInput && paramQuery) searchInput.value = paramQuery;
    let searchQuery = searchInput ? (searchInput.value || '').trim().toLowerCase() : '';

    const initialTypeBtns = document.querySelectorAll('[data-note-type]');
    initialTypeBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.noteType === activeType ? 'true' : 'false'));

    function renderNotes() {
      if (!board) return;
      updateQueryParams({
        q: searchInput ? searchInput.value.trim() : '',
        type: activeType !== 'all' ? activeType : '',
      });
      const filtered = allNotes.filter((pin) => {
        if (activeType !== 'all' && pin.type !== activeType) return false;
        if (searchQuery) {
          const hay = `${pin.title || ''} ${pin.body || ''} ${pin.source || ''} ${pin.url || ''}`.toLowerCase();
          if (!hay.includes(searchQuery)) return false;
        }
        return true;
      });
      const { pluralize } = window.SiteApp;
      if (countEl) {
        const isFiltered = activeType !== 'all' || Boolean(searchQuery);
        countEl.textContent = isFiltered
          ? `${filtered.length} of ${pluralize(allNotes.length, 'note', 'notes')}`
          : pluralize(allNotes.length, 'note', 'notes');
      }
      if (filtered.length === 0) {
        board.replaceChildren(statusNode('div', 'No notes match the current filter.', false));
        return;
      }
      board.replaceChildren(
        ...filtered.map((pin) => window.SiteApp.createNoteCardElement(pin, (p) => lightbox.open(p)))
      );
    }

    try {
      const rawPins = await notesPromise;
      allNotes = (Array.isArray(rawPins) ? rawPins : []).map((p) => ({
        ...p,
        type: window.SiteApp.ALLOWED_NOTE_TYPES.has(p.type) ? p.type : 'note',
      }));

      const typeBtns = document.querySelectorAll('[data-note-type]');
      typeBtns.forEach((btn) => {
        btn.onclick = () => {
          activeType = btn.dataset.noteType || 'all';
          typeBtns.forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
          renderNotes();
        };
      });

      if (searchInput) {
        searchInput.oninput = (e) => {
          searchQuery = (e.target.value || '').trim().toLowerCase();
          renderNotes();
        };
        bindSearchShortcuts(searchInput, () => {
          searchQuery = '';
          renderNotes();
        });
      }

      renderNotes();
    } catch (err) {
      if (board) board.replaceChildren(statusNode('div', `Could not load notes: ${err.message}`, true));
    }
  }

  /* ------------------------------------------------------------------------
     Shared Reader Page (essay.html & project.html)
     ------------------------------------------------------------------------ */
  function getRequestedSlug() {
    const fromQuery = new URLSearchParams(window.location.search).get('slug');
    if (fromQuery) return fromQuery.trim();
    if (window.location.hash.length > 1) {
      try {
        return decodeURIComponent(window.location.hash.slice(1)).trim();
      } catch {
        return window.location.hash.slice(1).trim();
      }
    }
    return '';
  }

  async function initReader(kind) {
    const isProject = kind === 'project';
    const isReading = kind === 'reading';
    const collection = isProject ? 'projects' : isReading ? 'readings' : 'essays';
    const label = isProject ? 'Project' : isReading ? 'Reading' : 'Essay';
    const grid = document.getElementById(`${kind}-grid`);
    const header = document.getElementById(`${kind}-header`);
    const lightbox = window.SiteApp.setupLightbox(document.getElementById('media-lightbox'));
    const { el } = window.SiteApp;
    const { escapeHtml: esc, sanitizeUrl } = window.ObsidianMarkdown;

    let siteConfig = FALLBACK_SITE;
    try {
      siteConfig = await window.SiteApp.loadSiteConfig();
      const backName = document.getElementById('back-owner-name');
      if (backName && siteConfig.name) backName.textContent = siteConfig.name;
      window.SiteApp.renderFooter(siteConfig);
    } catch {
      // Fallback defaults stay active
    }

    function renderMissing(message) {
      const titleEl = document.getElementById(`${kind}-title`);
      if (titleEl) titleEl.textContent = `${label} not found`;
      grid.replaceChildren(header, statusNode('div', message, true));
    }

    function renderLastEdited(targetEl, iso, commitSha, source) {
      if (!targetEl) return;
      if (!iso) {
        targetEl.textContent = 'Not committed yet';
        return;
      }
      const formatted = window.SiteApp.formatTimestamp(iso);
      const gh = siteConfig && siteConfig.github;
      const timeEl = el('time', { datetime: iso }, formatted);
      if (commitSha && gh && gh.owner && gh.repo) {
        const commitUrl = `https://github.com/${gh.owner}/${gh.repo}/commit/${encodeURIComponent(commitSha)}`;
        targetEl.replaceChildren(
          timeEl,
          ' (',
          el(
            'a',
            {
              href: commitUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              title: `GitHub commit (${source || 'git'})`,
            },
            commitSha
          ),
          ')'
        );
      } else {
        targetEl.replaceChildren(timeEl);
      }
    }

    const slug = getRequestedSlug();
    if (!slug) {
      const noun = isProject ? 'project' : isReading ? 'reading' : 'essay';
      const article = isProject || isReading ? 'a' : 'an';
      renderMissing(`No ${noun} specified. Choose ${article} ${noun} from the archive.`);
      return;
    }

    let currentEntry = null;
    try {
      const [readingRes, essaysRes, projectsRes] = await Promise.all([
        window.GitHubBlog.loadReadingsIndex(siteConfig.github).catch((err) => {
          if (isReading) throw err;
          return { readings: [] };
        }),
        window.GitHubBlog.loadEssaysIndex(siteConfig.github).catch((err) => {
          if (!isProject && !isReading) throw err;
          return { essays: [] };
        }),
        window.GitHubBlog.loadProjectsIndex(siteConfig.github).catch((err) => {
          if (isProject) throw err;
          return { projects: [] };
        }),
      ]);

      const allReading = (readingRes.readings || []).map((r) => ({ ...r, _kind: 'reading' }));
      const allEssays = (essaysRes.essays || []).map((e) => ({ ...e, _kind: 'essay' }));
      const allProjects = (projectsRes.projects || []).map((p) => ({ ...p, _kind: 'project' }));
      const ownList = isProject ? allProjects : isReading ? allReading : allEssays;

      currentEntry = ownList.find((item) => item.slug === slug) || {
        slug,
        file: `${collection}/${slug}.md`,
        title: slug,
        date: '',
        readingPeriod: '',
        sources: [],
        link: '',
        lastEdited: '',
        lastCommit: '',
        _kind: kind,
      };

      const rawMarkdown = await window.GitHubBlog.loadMarkdownFile(currentEntry, collection, siteConfig.github);
      const rendered = window.ObsidianMarkdown.render(rawMarkdown, {
        essays: [...allReading, ...allEssays, ...allProjects],
        resolveWikiHref: (target) =>
          `${target._kind === 'project' ? 'project' : target._kind === 'reading' ? 'reading' : 'essay'}?slug=${encodeURIComponent(target.slug)}`,
        skipFirstH1: true,
      });

      const title = rendered.meta.title || currentEntry.title || slug;
      const date = rendered.meta.date || currentEntry.date || '';
      const wordCount = rendered.wordCount || currentEntry.wordCount || 0;
      const readMins = Math.max(1, Math.round(wordCount / 220));

      document.title = `${title} — ${siteConfig.siteTitle || siteConfig.name || `${label}s`}`;

      const titleEl = document.getElementById(`${kind}-title`);
      const dateEl = document.getElementById(`${kind}-date`);
      const editedEl = document.getElementById(`${kind}-last-edited`);
      const readEl = document.getElementById(`${kind}-read-time`);

      if (titleEl) titleEl.textContent = title;
      if (dateEl) {
        dateEl.textContent = date ? window.SiteApp.formatDate(date) : '—';
        if (date) dateEl.setAttribute('datetime', date);
      }
      renderLastEdited(editedEl, currentEntry.lastEdited, currentEntry.lastCommit, currentEntry.lastEditedSource);
      if (readEl) readEl.textContent = `${readMins} min read · ${window.SiteApp.pluralize(wordCount, 'word', 'words')}`;

      if (isReading) {
        const readingPeriod =
          rendered.meta.readingPeriod ||
          rendered.meta.reading_period ||
          rendered.meta.period ||
          currentEntry.readingPeriod ||
          '';
        const periodEl = document.getElementById('reading-period');
        if (periodEl) {
          periodEl.textContent = readingPeriod ? window.SiteApp.formatDate(readingPeriod) : '—';
        }

        const rawSources =
          rendered.meta.sources ||
          rendered.meta.source ||
          currentEntry.sources ||
          [];
        const sources = Array.isArray(rawSources)
          ? rawSources.map((s) => String(s).trim()).filter(Boolean)
          : rawSources
          ? [String(rawSources).trim()]
          : [];
        const sourcesLabelEl = document.getElementById('reading-sources-label');
        if (sourcesLabelEl) {
          sourcesLabelEl.textContent = sources.length === 1 ? 'Source' : 'Sources';
        }
        const sourcesEl = document.getElementById('reading-sources');
        if (sourcesEl) {
          if (sources.length === 0) {
            sourcesEl.textContent = '—';
          } else {
            const list = el(
              'ul',
              { class: 'reading-sources-list', style: 'list-style: none; padding: 0; margin: 0; display: grid; gap: 0.25rem;' },
              sources.map((src) => {
                const isUrl = /^https?:\/\//i.test(src);
                if (isUrl) {
                  const safe = sanitizeUrl(src);
                  return el(
                    'li',
                    null,
                    el(
                      'a',
                      {
                        href: safe,
                        target: '_blank',
                        rel: 'noopener noreferrer',
                        class: 'project-meta-link',
                      },
                      window.SiteApp.formatDisplayUrl(src)
                    )
                  );
                }
                return el('li', null, src);
              })
            );
            sourcesEl.replaceChildren(list);
          }
        }
      }

      if (isProject) {
        const projectLink = rendered.meta.link || rendered.meta.url || currentEntry.link || '';
        const linkGroup = document.getElementById('project-link-group');
        const linkEl = document.getElementById('project-link');
        if (linkGroup && linkEl) {
          if (projectLink) {
            const safe = sanitizeUrl(projectLink);
            linkGroup.hidden = false;
            linkEl.href = safe;
            if (/^https?:\/\//i.test(safe)) {
              linkEl.target = '_blank';
              linkEl.rel = 'noopener noreferrer';
            }
            linkEl.innerHTML = `${window.SiteApp.LINK_ICON_SVG}<span>${esc(window.SiteApp.formatDisplayUrl(projectLink))}</span>`;
          } else {
            linkGroup.hidden = true;
          }
        }
      }

      const template = document.createElement('template');
      template.innerHTML = rendered.html;
      grid.replaceChildren(header, template.content);
      window.ObsidianMarkdown.wireCopyButtons(grid);

      // Wire inline article images to the native lightbox
      grid.querySelectorAll('img').forEach((img) => {
        if (header.contains(img) || img.closest('a')) return;
        const fig = img.closest('figure');
        const capEl = fig ? fig.querySelector('figcaption') : null;
        const openImg = () =>
          lightbox.open({
            title: img.alt || 'Image',
            image: img.getAttribute('src') || img.src,
            caption: capEl ? capEl.textContent : '',
          });
        img.setAttribute('tabindex', '0');
        img.setAttribute('role', 'button');
        img.setAttribute('aria-label', `Inspect image: ${img.alt || 'Article image'}`);
        img.addEventListener('click', openImg);
        img.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openImg();
          }
        });
      });

      // Build sticky Table of Contents for documents with 2+ headings
      const oldToc = header.querySelector('.reader-toc');
      if (oldToc) oldToc.remove();
      const headings = Array.from(grid.querySelectorAll('h2[id], h3[id]')).filter((h) => !header.contains(h));
      if (headings.length >= 2) {
        const tocLinks = new Map();
        const tocNav = el(
          'nav',
          { class: 'reader-toc', 'aria-label': 'Table of contents' },
          el('div', { class: 'reader-toc__title' }, 'On this page'),
          el(
            'ul',
            { class: 'reader-toc__list' },
            headings.map((h) => {
              const link = el(
                'a',
                {
                  class: h.tagName === 'H3' ? 'reader-toc__link reader-toc__link--sub' : 'reader-toc__link',
                  href: `#${h.id}`,
                },
                h.textContent.trim()
              );
              tocLinks.set(h.id, link);
              return el('li', null, link);
            })
          )
        );
        header.append(tocNav);

        if (typeof IntersectionObserver === 'function') {
          const setActive = (id) => {
            tocLinks.forEach((a, key) => {
              const active = key === id;
              a.classList.toggle('is-active', active);
              if (active) a.setAttribute('aria-current', 'location');
              else a.removeAttribute('aria-current');
            });
          };
          setActive(headings[0].id);
          const observer = new IntersectionObserver(
            (entries) => {
              const visible = entries.find((entry) => entry.isIntersecting);
              if (visible) setActive(visible.target.id);
            },
            { rootMargin: '0px 0px -70% 0px', threshold: 0 }
          );
          headings.forEach((h) => observer.observe(h));
        }
      }

      // Cross-collection backlinks (Linked Mentions)
      const candidates = [
        ...allReading.filter((r) => !isReading || r.slug !== currentEntry.slug),
        ...allEssays.filter((e) => (isProject || isReading) || e.slug !== currentEntry.slug),
        ...allProjects.filter((p) => !isProject || p.slug !== currentEntry.slug),
      ];
      if (candidates.length > 0) {
        const needles = [
          title.toLowerCase(),
          currentEntry.slug.toLowerCase(),
          currentEntry.slug.replace(/^\d{4}-\d{2}-\d{2}-/, '').toLowerCase(),
        ];
        const linking = [];
        await Promise.all(
          candidates.map(async (other) => {
            if (Array.isArray(other.links)) {
              if (other.links.some((t) => needles.includes(String(t).trim().toLowerCase()))) {
                linking.push(other);
              }
              return;
            }
            try {
              const md = await window.GitHubBlog.loadMarkdownFile(
                other,
                other._kind === 'project' ? 'projects' : other._kind === 'reading' ? 'readings' : 'essays',
                siteConfig.github
              );
              const matches = md.match(/\[\[([^\]]+)\]\]/g) || [];
              if (matches.some((raw) => needles.includes(raw.slice(2, -2).split('|')[0].trim().toLowerCase()))) {
                linking.push(other);
              }
            } catch {
              // Ignore unreadable sibling
            }
          })
        );

        if (linking.length > 0) {
          grid.append(
            el(
              'aside',
              { class: 'backlinks-panel', 'aria-label': 'Linked mentions' },
              el('div', { class: 'backlinks-panel__title' }, `${linking.length === 1 ? 'Linked Mention' : 'Linked Mentions'} (${linking.length})`),
              el(
                'ul',
                { class: 'leader-list' },
                linking.map((item) =>
                  el(
                    'li',
                    null,
                    el(
                      'a',
                      {
                        class: 'leader-link',
                        href: `${item._kind === 'project' ? 'project' : item._kind === 'reading' ? 'reading' : 'essay'}?slug=${encodeURIComponent(item.slug)}`,
                      },
                      el('span', { class: 'leader-title' }, item.title),
                      el('span', { class: 'leader-dash', 'aria-hidden': 'true' }),
                      el('time', { class: 'leader-date', datetime: item.date || '' }, window.SiteApp.formatDate(item.date))
                    )
                  )
                )
              )
            )
          );
        }
      }

      const refreshBtn = document.getElementById('refresh-meta-btn');
      if (refreshBtn) {
        refreshBtn.onclick = async () => {
          refreshBtn.disabled = true;
          refreshBtn.textContent = 'Checking GitHub…';
          try {
            const live = await window.GitHubBlog.fetchLiveLastEdited(currentEntry.file, siteConfig.github);
            if (live && live.lastEdited) {
              renderLastEdited(editedEl, live.lastEdited, live.lastCommit, live.source);
              refreshBtn.textContent = '✓ Synced from GitHub';
            } else {
              refreshBtn.textContent = 'No remote commits yet';
            }
          } catch {
            refreshBtn.textContent = 'GitHub API unavailable';
          } finally {
            setTimeout(() => {
              refreshBtn.disabled = false;
              refreshBtn.textContent = '↻ Check GitHub metadata';
            }, 2200);
          }
        };
      }
    } catch (err) {
      renderMissing(`Could not load ${kind} "${slug}": ${err.message}`);
    }
  }

  function bootPage() {
    const page = document.body.dataset.page;
    if (page === 'home') initHome();
    else if (page === 'readings' || page === 'essays' || page === 'projects') initArchive(page);
    else if (page === 'notes') initNotes();
    else if (page === 'reading' || page === 'essay' || page === 'project') initReader(page);
  }

  document.addEventListener('DOMContentLoaded', bootPage);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) bootPage();
  });
})();
