/**
 * Website 1.0 Studio — Pure Vanilla JS Client
 * Connects to local Python stdlib API at /api/* on 127.0.0.1.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const { el, formatDateDot, formatTimestamp, formatDisplayUrl, enableDialogLightDismiss, renderBioContent, createPinCardElement, LINK_ICON_SVG, ALLOWED_PIN_TYPES } = window.SiteApp;
  const { escapeHtml: esc, sanitizeUrl } = window.ObsidianMarkdown;

  /* ========================================================================
     State
     ======================================================================== */
  const state = {
    activeTab: 'essays',
    pins: [],
    currentPinIndex: -1,
    site: null,
    siteDirty: false,
    githubStatus: null,
    busy: false,
  };

  let validationHelper = null;
  let confirmDialog = null;
  const collections = {};

  /* ========================================================================
     Helpers & API Client
     ======================================================================== */
  function todayIso() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function resolvePreviewAssetUrl(url) {
    if (!url) return '';
    const trimmed = String(url).trim();
    return /^(https?:|data:|\/|\.\.\/)/i.test(trimmed) ? trimmed : `../${trimmed.replace(/^\.\//, '')}`;
  }

  function getAllWikiTargets() {
    return [
      ...(collections.reading ? collections.reading.items.map((r) => ({ ...r, _kind: 'reading-reflection' })) : []),
      ...(collections.essay ? collections.essay.items.map((e) => ({ ...e, _kind: 'essay' })) : []),
      ...(collections.project ? collections.project.items.map((p) => ({ ...p, _kind: 'project' })) : []),
    ];
  }

  async function apiRequest(url, options) {
    const opts = options || {};
    const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    let body = opts.body;
    if (body !== undefined && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(url, { method: opts.method || 'GET', headers, body, cache: 'no-store' });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `HTTP ${res.status}` };
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function showToast(message, variant) {
    const region = $('toast-region');
    if (!region) return;
    const toast = el('div', { class: `toast${variant ? ` toast--${variant}` : ''}` }, message);
    region.append(toast);
    setTimeout(() => toast.remove(), 4200);
  }

  function setTopbarStatus(text, statusState) {
    const pill = $('topbar-status-pill');
    const label = $('topbar-status-text');
    if (pill) pill.dataset.state = statusState || '';
    if (label) label.textContent = text;
  }

  function appendConsole(title, body) {
    const pre = $('git-console');
    if (!pre) return;
    const block = `[${new Date().toLocaleTimeString()}] ${title}${body ? `\n${body}` : ''}`;
    pre.textContent = pre.textContent.trim() ? `${pre.textContent.trim()}\n\n${block}` : block;
    pre.scrollTop = pre.scrollHeight;
  }

  function showBannerError(id, msg) {
    const banner = $(id);
    if (!banner) return;
    banner.hidden = !msg;
    banner.textContent = msg || '';
  }

  /* ========================================================================
     Accessible Form Validation Sync (:user-invalid <-> aria-invalid)
     ======================================================================== */
  function setupAccessibleValidation() {
    const linkError = (node, shown) => {
      const errorId = node.dataset.error;
      if (!errorId) return;
      const ids = (node.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
      if (shown) ids.push(errorId);
      if (ids.length) node.setAttribute('aria-describedby', ids.join(' '));
      else node.removeAttribute('aria-describedby');
    };

    const announcer = el('div', { class: 'visually-hidden', 'aria-live': 'polite' });
    document.body.append(announcer);

    let announceTimer = null;
    let announcedField = null;
    const flagged = new WeakSet();
    const announced = new WeakSet();
    const dirtyMap = new WeakMap();
    const supportsUserInvalid = CSS.supports('selector(:user-invalid)');

    const announceError = (node) => {
      const errNode = node.dataset.error ? $(node.dataset.error) : null;
      if (!errNode) return;
      const label = node.labels && node.labels[0] ? `${node.labels[0].textContent.replace('*', '').trim()}: ` : '';
      clearTimeout(announceTimer);
      announcer.textContent = '';
      announcedField = node;
      announceTimer = setTimeout(() => {
        announcer.textContent = `${label}${errNode.textContent.trim()}`;
      }, 450);
    };

    const syncAria = (node, shouldAnnounce) => {
      if (!node || !node.matches || !node.matches('input, select, textarea')) return;
      let isInvalid = false;
      if (supportsUserInvalid) {
        isInvalid = node.matches(':user-invalid');
      } else {
        const st = dirtyMap.get(node);
        isInvalid = Boolean(st && st.touched && !node.validity.valid);
        node.classList.toggle('user-invalid-fallback', isInvalid);
      }

      if (isInvalid) {
        if (shouldAnnounce && !announced.has(node)) {
          announceError(node);
          announced.add(node);
        }
        node.setAttribute('aria-invalid', 'true');
        linkError(node, true);
        flagged.add(node);
      } else if (flagged.has(node) || node.getAttribute('aria-invalid') !== 'true') {
        node.setAttribute('aria-invalid', 'false');
        linkError(node, false);
        flagged.delete(node);
        announced.delete(node);
        if (announcedField === node) {
          clearTimeout(announceTimer);
          announcer.textContent = '';
        }
      }
    };

    document.querySelectorAll('input, select, textarea').forEach((n) => {
      if (!n.hasAttribute('aria-invalid')) n.setAttribute('aria-invalid', 'false');
    });

    document.addEventListener('blur', (e) => {
      const n = e.target;
      if (!n || !n.matches || !n.matches('input, select, textarea')) return;
      const st = dirtyMap.get(n) || { edited: false, touched: false };
      if (st.edited) st.touched = true;
      dirtyMap.set(n, st);
      syncAria(n, true);
    }, true);

    document.addEventListener('input', (e) => {
      const n = e.target;
      if (!n || !n.matches || !n.matches('input, select, textarea')) return;
      const st = dirtyMap.get(n) || { edited: false, touched: false };
      st.edited = true;
      dirtyMap.set(n, st);
      if (n.getAttribute('aria-invalid') === 'true') {
        n.setCustomValidity('');
        syncAria(n, false);
      }
    });

    document.addEventListener('invalid', (e) => {
      const n = e.target;
      dirtyMap.set(n, { edited: true, touched: true });
      announced.add(n);
      syncAria(n, false);
    }, true);

    return {
      clearFormErrors(form) {
        if (!form) return;
        form.querySelectorAll('input, select, textarea').forEach((n) => {
          n.setCustomValidity('');
          n.classList.remove('user-invalid-fallback');
          n.setAttribute('aria-invalid', 'false');
          linkError(n, false);
          flagged.delete(n);
          announced.delete(n);
          dirtyMap.delete(n);
        });
      },
      markInvalid(node) {
        dirtyMap.set(node, { edited: true, touched: true });
        node.classList.add('user-invalid-fallback');
        node.setAttribute('aria-invalid', 'true');
        linkError(node, true);
        flagged.add(node);
      },
    };
  }

  /* ========================================================================
     Native Confirmation <dialog> & Image Upload
     ======================================================================== */
  function setupConfirmDialog() {
    const dialog = $('confirm-dialog');
    const titleEl = $('confirm-dialog-title');
    const msgEl = $('confirm-dialog-message');
    const okBtn = $('confirm-dialog-ok');
    enableDialogLightDismiss(dialog, '');

    return function confirmAction({ title, message, confirmLabel }) {
      return new Promise((resolve) => {
        titleEl.textContent = title || 'Confirm Action';
        msgEl.textContent = message || 'Are you sure?';
        okBtn.textContent = confirmLabel || 'Delete';
        const onClose = () => {
          const accepted = dialog.returnValue === 'confirm';
          dialog.returnValue = '';
          dialog.removeEventListener('close', onClose);
          resolve(accepted);
        };
        dialog.addEventListener('close', onClose);
        dialog.showModal();
      });
    };
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsDataURL(file);
    });
  }

  async function uploadImageFile(file) {
    if (!file) return null;
    if (file.size > 8 * 1024 * 1024) throw new Error('Image exceeds the 8 MB upload limit.');
    const dataUrl = await fileToDataUrl(file);
    const res = await apiRequest('/api/upload', { method: 'POST', body: { filename: file.name, dataUrl } });
    return res.path;
  }

  /* ========================================================================
     Navigation Tabs & Markdown Helpers
     ======================================================================== */
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.rail-tab').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.tab === tabName ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.hidden = panel.id !== `panel-${tabName}`;
    });
    if (tabName === 'github') refreshGitHubStatus();
  }

  function insertMarkdownSnippet(textarea, action, onChanged) {
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = textarea.value.slice(start, end);
    const needsLeadBreak = start > 0 && !textarea.value.slice(0, start).endsWith('\n\n') ? '\n\n' : '';
    let replacement = '';
    let selStart = 0;
    let selEnd = 0;

    if (action === 'footnote') {
      const nextNum = (textarea.value.match(/\[\^(\d+)\]/g) || []).length + 1;
      const ref = `[^${nextNum}]`;
      const before = textarea.value.slice(0, start);
      const after = textarea.value.slice(end);
      textarea.value = `${before}${selected}${ref}${after.trimEnd()}\n\n[^${nextNum}]: Footnote explanation here.\n`;
      const pos = before.length + selected.length + ref.length;
      textarea.focus();
      textarea.setSelectionRange(pos, pos);
      onChanged();
      return;
    }

    const snippets = {
      h2: () => {
        const heading = selected || 'Side-Margin Heading';
        return [`${needsLeadBreak}## ${heading}\n\n`, needsLeadBreak.length + 3, heading.length];
      },
      bold: () => {
        const t = selected || 'bold text';
        return [`**${t}**`, 2, t.length];
      },
      italic: () => {
        const t = selected || 'italic text';
        return [`*${t}*`, 1, t.length];
      },
      code: () =>
        selected.includes('\n')
          ? [`\n\`\`\`js\n${selected}\n\`\`\`\n`, 7, selected.length]
          : [`\`${selected || 'code'}\``, 1, (selected || 'code').length],
      callout: () => [
        `${needsLeadBreak}> [!note] Note Title\n> ${selected || 'Write an Obsidian callout note here.'}\n\n`,
        needsLeadBreak.length + 10,
        10,
      ],
      wikilink: () => {
        const t = selected || '2026-12-25-abstraction|Abstraction';
        return [`[[${t}]]`, 2, t.length];
      },
    };

    const spec = snippets[action];
    if (!spec) return;
    [replacement, selStart, selEnd] = spec();
    textarea.setRangeText(replacement, start, end, 'select');
    textarea.focus();
    textarea.setSelectionRange(start + selStart, start + selStart + selEnd);
    onChanged();
  }

  function wirePreviewDom(grid) {
    grid.querySelectorAll('img').forEach((img) => {
      const rawSrc = img.getAttribute('src') || '';
      if (rawSrc && !/^(https?:|data:|\/|\.\.\/)/i.test(rawSrc)) {
        img.setAttribute('src', resolvePreviewAssetUrl(rawSrc));
      }
    });
    grid.querySelectorAll('a.wikilink').forEach((a) => {
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        const href = a.getAttribute('href') || '';
        const match = href.match(/^#wiki-(essay|project):(.+)$/);
        if (match && collections[match[1]]) {
          switchTab(match[1] === 'project' ? 'projects' : 'essays');
          collections[match[1]].open(decodeURIComponent(match[2]));
        }
      });
    });
    window.ObsidianMarkdown.wireCopyButtons(grid);
  }

  /* ========================================================================
     TABS 1 & 2: UNIFIED MARKDOWN COLLECTION CONTROLLER (Essays & Projects)
     ======================================================================== */
  function createCollectionController(cfg) {
    const p = cfg.prefix; // 'essay' | 'project'
    const plural = cfg.plural; // 'essays' | 'projects'
    const label = cfg.label; // 'Essay' | 'Project'
    const lower = label.toLowerCase();

    const ctrl = {
      items: [],
      currentSlug: null,
      dirty: false,
      viewMode: 'split',

      setDirty(flag) {
        ctrl.dirty = Boolean(flag);
        const badge = $(`${p}-dirty-badge`);
        if (badge) badge.hidden = !ctrl.dirty;
      },

      renderList() {
        const list = $(`${p}-list`);
        const query = ($(`${p}-search`).value || '').trim().toLowerCase();
        $(`count-${plural}`).textContent = String(ctrl.items.length);

        const filtered = ctrl.items.filter((item) => {
          if (!query) return true;
          return `${item.title} ${item.slug} ${item.date} ${item.link || ''}`.toLowerCase().includes(query);
        });

        if (filtered.length === 0) {
          const empty = el(
            'li',
            { class: 'empty-hint' },
            query ? `No ${plural} match your search.` : `No ${plural} yet. Click "+ New ${label}".`
          );
          empty.style.padding = '0.75rem';
          list.replaceChildren(empty);
          return;
        }

        list.replaceChildren(
          ...filtered.map((item) =>
            el(
              'li',
              { class: `list-item${item.slug === ctrl.currentSlug ? ' list-item--active' : ''}` },
              el(
                'button',
                { type: 'button', class: 'list-item__btn', onclick: () => ctrl.open(item.slug) },
                el(
                  'div',
                  { class: 'list-item__top' },
                  el('span', { class: 'list-item__title' }, item.title || item.slug),
                  item.draft ? el('span', { class: 'mini-badge mini-badge--warn' }, 'Draft') : null
                ),
                el(
                  'div',
                  { class: 'list-item__meta' },
                  el('span', null, item.date || 'no date'),
                  el(
                    'span',
                    null,
                    item.lastEditedSource === 'git' ? `git · ${formatTimestamp(item.lastEdited)}` : 'local edit'
                  )
                )
              )
            )
          )
        );
      },

      populateForm(item) {
        showBannerError(`${p}-error-banner`, '');
        if (validationHelper) validationHelper.clearFormErrors($(`${p}-form`));

        if (!item) {
          ctrl.currentSlug = null;
          $(`${p}-form-heading`).textContent = `New ${label}`;
          $(`${p}-slug-badge`).textContent = 'new file';
          $(`${p}-title`).value = '';
          $(`${p}-date`).value = todayIso();
          if (cfg.includeLink) $(`${p}-link`).value = '';
          if (cfg.includeReadingMeta) {
            $(`${p}-period`).value = '';
            $(`${p}-sources`).value = '';
          }
          $(`${p}-summary`).value = '';
          $(`${p}-draft`).checked = false;
          $(`${p}-custom-slug`).value = '';
          $(`${p}-body`).value = '';
          $(`${p}-last-edited`).textContent = 'Not yet saved or committed to GitHub';
          $(`${p}-last-commit`).hidden = true;
          $(`btn-delete-${p}`).hidden = true;
        } else {
          ctrl.currentSlug = item.slug;
          $(`${p}-form-heading`).textContent = `Edit ${label}`;
          $(`${p}-slug-badge`).textContent = `${item.slug}.md`;
          $(`${p}-title`).value = item.title || '';
          $(`${p}-date`).value = item.date || '';
          if (cfg.includeLink) $(`${p}-link`).value = item.link || '';
          if (cfg.includeReadingMeta) {
            $(`${p}-period`).value = item.readingPeriod || '';
            $(`${p}-sources`).value = Array.isArray(item.sources) ? item.sources.join('\n') : (item.sources || '');
          }
          $(`${p}-summary`).value = item.summary || '';
          $(`${p}-draft`).checked = Boolean(item.draft);
          $(`${p}-custom-slug`).value = item.slug || '';
          $(`${p}-body`).value = item.body || '';
          $(`btn-delete-${p}`).hidden = false;

          const commitPill = $(`${p}-last-commit`);
          if (item.lastEditedSource === 'git' && item.lastEdited) {
            $(`${p}-last-edited`).textContent = `${formatTimestamp(item.lastEdited)} (Git commit)`;
            commitPill.textContent = item.lastCommit || '';
            commitPill.hidden = !item.lastCommit;
          } else if (item.lastEdited) {
            $(`${p}-last-edited`).textContent = `${formatTimestamp(item.lastEdited)} (local file — commit to sync GitHub timestamp)`;
            commitPill.hidden = true;
          } else {
            $(`${p}-last-edited`).textContent = 'Not yet committed';
            commitPill.hidden = true;
          }
        }

        ctrl.setDirty(false);
        ctrl.renderList();
        ctrl.renderPreview();
      },

      async confirmDiscard(actionPrompt, confirmLabel) {
        if (!ctrl.dirty) return true;
        return confirmDialog({
          title: `Discard unsaved ${lower} changes?`,
          message: `You have unsaved edits in the current ${lower}. ${actionPrompt}`,
          confirmLabel,
        });
      },

      async open(slug) {
        if (!(await ctrl.confirmDiscard('Switch anyway?', 'Discard & Switch'))) return;
        try {
          const item = await apiRequest(`/api/${plural}/${encodeURIComponent(slug)}`);
          ctrl.populateForm(item);
        } catch (err) {
          showToast(err.message, 'error');
        }
      },

      async startNew() {
        if (!(await ctrl.confirmDiscard(`Start a new ${lower} anyway?`, 'Discard'))) return;
        ctrl.populateForm(null);
        $(`${p}-title`).focus();
      },

      renderPreview() {
        const grid = $(`${p}-preview-grid`);
        if (!grid) return;
        const title = ($(`${p}-title`).value || '').trim() || `Untitled ${label}`;
        const dateVal = ($(`${p}-date`).value || '').trim();
        const linkVal = cfg.includeLink ? ($(`${p}-link`).value || '').trim() : '';
        const periodVal = cfg.includeReadingMeta ? ($(`${p}-period`).value || '').trim() : '';
        const sourcesVal = cfg.includeReadingMeta
          ? ($(`${p}-sources`).value || '').split('\n').map((s) => s.trim()).filter(Boolean)
          : [];
        const body = $(`${p}-body`).value || '';

        const rendered = window.ObsidianMarkdown.render(body, {
          essays: getAllWikiTargets(),
          resolveWikiHref: (match) =>
            `#wiki-${match._kind === 'project' ? 'project' : 'essay'}:${encodeURIComponent(match.slug)}`,
        });

        const words = rendered.wordCount || 0;
        const mins = Math.max(1, Math.round(words / 220));
        $(`${p}-word-count`).textContent = `${words} word${words === 1 ? '' : 's'} · ${mins} min`;

        const lastEditedText = $(`${p}-last-edited`).textContent || '—';
        let linkGroupHtml = '';
        if (linkVal) {
          const safeUrl = sanitizeUrl(linkVal);
          const extAttrs = /^https?:\/\//i.test(safeUrl) ? ' target="_blank" rel="noopener noreferrer"' : '';
          linkGroupHtml =
            `<div class="essay-meta__group"><dt>Project link</dt>` +
            `<dd><a class="project-meta-link" href="${esc(safeUrl)}"${extAttrs}>${LINK_ICON_SVG}<span>${esc(formatDisplayUrl(linkVal))}</span></a></dd></div>`;
        }
        let readingGroupsHtml = '';
        if (cfg.includeReadingMeta) {
          readingGroupsHtml += `<div class="essay-meta__group"><dt>Reading period</dt><dd>${periodVal ? esc(periodVal) : '—'}</dd></div>`;
          const sourcesHtml = sourcesVal.length
            ? sourcesVal
                .map((src) => {
                  if (/^https?:\/\//i.test(src)) {
                    const safe = sanitizeUrl(src);
                    return `<div><a class="project-meta-link" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(formatDisplayUrl(src))}</a></div>`;
                  }
                  return `<div>${esc(src)}</div>`;
                })
                .join('')
            : '—';
          readingGroupsHtml += `<div class="essay-meta__group"><dt>Sources</dt><dd>${sourcesHtml}</dd></div>`;
        }

        const headerHtml =
          `<header class="split-grid__aside essay-header">` +
            `<h1>${esc(title)}</h1>` +
            `<dl class="essay-meta">` +
              `<div class="essay-meta__group"><dt>Date</dt><dd>${esc(dateVal ? formatDateDot(dateVal) : 'YYYY-MM-DD')}</dd></div>` +
              `<div class="essay-meta__group"><dt>Last edited</dt><dd>${esc(lastEditedText)}</dd></div>` +
              linkGroupHtml +
              readingGroupsHtml +
              `<div class="essay-meta__group"><dt>Length</dt><dd>${words} words · ${mins} min read</dd></div>` +
            `</dl>` +
          `</header>`;

        grid.innerHTML = headerHtml + (rendered.html || cfg.emptyPreviewHtml);
        wirePreviewDom(grid);
      },

      async save(event) {
        if (event) event.preventDefault();
        showBannerError(`${p}-error-banner`, '');

        const titleInput = $(`${p}-title`);
        const dateInput = $(`${p}-date`);
        const title = titleInput.value.trim();
        const dateStr = dateInput.value.trim();
        const linkInput = cfg.includeLink ? $(`${p}-link`) : null;
        const linkVal = linkInput ? linkInput.value.trim() : '';

        if (!title) {
          validationHelper.markInvalid(titleInput);
          showBannerError(`${p}-error-banner`, `Title is required before saving a${lower === 'essay' ? 'n' : ''} ${lower}.`);
          titleInput.focus();
          return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          validationHelper.markInvalid(dateInput);
          showBannerError(`${p}-error-banner`, `A valid YYYY-MM-DD date is required before saving a${lower === 'essay' ? 'n' : ''} ${lower}.`);
          dateInput.focus();
          return;
        }
        if (linkInput && linkVal && !/^https?:\/\/\S+/i.test(linkVal)) {
          validationHelper.markInvalid(linkInput);
          showBannerError(`${p}-error-banner`, 'Project link must start with http:// or https://.');
          linkInput.focus();
          return;
        }

        const customSlug = $(`${p}-custom-slug`).value.trim();
        const payload = {
          title,
          date: dateStr,
          summary: $(`${p}-summary`).value.trim(),
          draft: $(`${p}-draft`).checked,
          body: $(`${p}-body`).value,
        };
        if (cfg.includeLink) payload.link = linkVal;
        if (cfg.includeReadingMeta) {
          payload.readingPeriod = ($(`${p}-period`).value || '').trim();
          payload.sources = ($(`${p}-sources`).value || '').split('\n').map((s) => s.trim()).filter(Boolean);
        }

        const saveBtn = $(`btn-save-${p}`);
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';

        try {
          let saved;
          if (!ctrl.currentSlug) {
            payload.slug = customSlug || undefined;
            saved = await apiRequest(`/api/${plural}`, { method: 'POST', body: payload });
            showToast(`Created ${lower} "${saved.title}" and updated ${plural}/index.json.`, 'success');
          } else {
            payload.newSlug = customSlug && customSlug !== ctrl.currentSlug ? customSlug : undefined;
            saved = await apiRequest(`/api/${plural}/${encodeURIComponent(ctrl.currentSlug)}`, { method: 'PUT', body: payload });
            showToast(`Saved "${saved.title}" and refreshed ${plural}/index.json.`, 'success');
          }
          await ctrl.load(saved.slug);
          cfg.onCatalogChanged();
          refreshGitHubStatus({ silent: true });
        } catch (err) {
          showBannerError(`${p}-error-banner`, err.message);
          showToast(err.message, 'error');
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = `Save ${label}`;
        }
      },

      async remove() {
        if (!ctrl.currentSlug) return;
        const title = $(`${p}-title`).value.trim() || ctrl.currentSlug;
        const ok = await confirmDialog({
          title: `Delete ${label}?`,
          message: `Permanently delete "${title}" (${ctrl.currentSlug}.md) and rebuild ${plural}/index.json?`,
          confirmLabel: `Delete ${label}`,
        });
        if (!ok) return;

        try {
          await apiRequest(`/api/${plural}/${encodeURIComponent(ctrl.currentSlug)}`, { method: 'DELETE' });
          showToast(`Deleted "${title}".`, 'warning');
          ctrl.currentSlug = null;
          ctrl.setDirty(false);
          await ctrl.load();
          cfg.onCatalogChanged();
          refreshGitHubStatus({ silent: true });
        } catch (err) {
          showToast(err.message, 'error');
        }
      },

      async load(selectSlug) {
        ctrl.items = await apiRequest(`/api/${plural}`);
        const targetSlug = selectSlug || ctrl.currentSlug;
        if (targetSlug && ctrl.items.some((item) => item.slug === targetSlug)) {
          ctrl.populateForm(await apiRequest(`/api/${plural}/${encodeURIComponent(targetSlug)}`));
        } else if (ctrl.items.length > 0 && !selectSlug) {
          ctrl.populateForm(await apiRequest(`/api/${plural}/${encodeURIComponent(ctrl.items[0].slug)}`));
        } else {
          ctrl.populateForm(null);
        }
      },

      wireEvents() {
        $(`btn-new-${p}`).addEventListener('click', () => ctrl.startNew());
        $(`${p}-search`).addEventListener('input', () => ctrl.renderList());
        $(`${p}-form`).addEventListener('submit', (e) => ctrl.save(e));
        $(`btn-delete-${p}`).addEventListener('click', () => ctrl.remove());

        const fieldIds = [`${p}-title`, `${p}-date`, `${p}-summary`, `${p}-custom-slug`, `${p}-body`];
        if (cfg.includeLink) fieldIds.push(`${p}-link`);
        if (cfg.includeReadingMeta) fieldIds.push(`${p}-period`, `${p}-sources`);
        fieldIds.forEach((id) => {
          $(id).addEventListener('input', () => {
            ctrl.setDirty(true);
            ctrl.renderPreview();
          });
        });
        $(`${p}-draft`).addEventListener('change', () => ctrl.setDirty(true));

        const bodyEl = $(`${p}-body`);
        bodyEl.addEventListener('keydown', (e) => {
          if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            bodyEl.setRangeText('  ', bodyEl.selectionStart, bodyEl.selectionEnd, 'end');
            ctrl.setDirty(true);
            ctrl.renderPreview();
          }
        });

        $(`btn-${p}-upload-img`).addEventListener('click', () => $(`${p}-image-file`).click());
        $(`${p}-image-file`).addEventListener('change', async (e) => {
          const file = e.target.files && e.target.files[0];
          e.target.value = '';
          if (!file) return;
          try {
            const uploadedPath = await uploadImageFile(file);
            const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
            bodyEl.setRangeText(`![${alt}](${uploadedPath})`, bodyEl.selectionStart, bodyEl.selectionEnd, 'end');
            bodyEl.focus();
            ctrl.setDirty(true);
            ctrl.renderPreview();
            showToast(`Uploaded ${uploadedPath}`, 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      },
    };

    return ctrl;
  }

  /* ========================================================================
     TAB 3: PINBOARD (Strictly note, link, image — No Tags)
     ======================================================================== */
  function getSelectedPinType() {
    const checked = document.querySelector('input[name="pinType"]:checked');
    const val = checked ? checked.value : 'note';
    return ALLOWED_PIN_TYPES.has(val) ? val : 'note';
  }

  function setSelectedPinType(type) {
    const radio = $(`pin-type-${ALLOWED_PIN_TYPES.has(type) ? type : 'note'}`);
    if (radio) radio.checked = true;
  }

  function renderPinList() {
    const list = $('pin-list');
    $('count-pins').textContent = String(state.pins.length);

    if (state.pins.length === 0) {
      const empty = el('li', { class: 'empty-hint' }, 'No pins yet. Click "+ New Pin".');
      empty.style.padding = '0.75rem';
      list.replaceChildren(empty);
      return;
    }

    list.replaceChildren(
      ...state.pins.map((pin, idx) => {
        const safeType = ALLOWED_PIN_TYPES.has(pin.type) ? pin.type : 'note';
        return el(
          'li',
          { class: `list-item${idx === state.currentPinIndex ? ' list-item--active' : ''}` },
          el(
            'div',
            { class: 'list-item__row' },
            el(
              'button',
              { type: 'button', class: 'list-item__btn', onclick: () => selectPin(idx) },
              el('div', { class: 'list-item__top' }, el('span', { class: 'list-item__title' }, pin.title || pin.id)),
              el(
                'div',
                { class: 'list-item__meta' },
                el('span', { class: 'mini-badge mini-badge--accent' }, safeType),
                pin.pinnedHome ? el('span', { class: 'mini-badge mini-badge--ok' }, 'Home') : null,
                pin.date ? el('span', null, pin.date) : null
              )
            ),
            el(
              'div',
              { class: 'list-item__reorder' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'reorder-btn',
                  title: 'Move pin up',
                  'aria-label': `Move "${pin.title}" up`,
                  disabled: idx === 0,
                  onclick: () => reorderPin(idx, idx - 1),
                },
                '↑'
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'reorder-btn',
                  title: 'Move pin down',
                  'aria-label': `Move "${pin.title}" down`,
                  disabled: idx === state.pins.length - 1,
                  onclick: () => reorderPin(idx, idx + 1),
                },
                '↓'
              )
            )
          )
        );
      })
    );
  }

  function updatePinImageThumb() {
    const raw = ($('pin-image').value || '').trim();
    const wrap = $('pin-image-preview-wrap');
    const img = $('pin-image-preview');
    img.src = raw ? resolvePreviewAssetUrl(raw) : '';
    wrap.hidden = !raw;
  }

  function renderPinLivePreview() {
    const host = $('pin-live-preview');
    if (!host) return;
    const rawImg = $('pin-image').value.trim();
    host.replaceChildren(
      createPinCardElement({
        id: 'preview',
        type: getSelectedPinType(),
        title: $('pin-title').value.trim() || 'Pin Title',
        body: $('pin-body').value.trim(),
        url: $('pin-url').value.trim(),
        source: $('pin-source').value.trim(),
        image: rawImg ? resolvePreviewAssetUrl(rawImg) : '',
        pinnedHome: $('pin-home').checked,
        date: $('pin-date').value.trim(),
      })
    );
  }

  function selectPin(index) {
    showBannerError('pin-error-banner', '');
    if (validationHelper) validationHelper.clearFormErrors($('pin-form'));

    if (index < 0 || index >= state.pins.length) {
      state.currentPinIndex = -1;
      $('pin-form-heading').textContent = 'New Pin';
      $('pin-id-badge').textContent = 'new';
      setSelectedPinType('note');
      $('pin-title').value = '';
      $('pin-date').value = todayIso();
      $('pin-body').value = '';
      $('pin-url').value = '';
      $('pin-source').value = '';
      $('pin-image').value = '';
      $('pin-home').checked = true;
      $('btn-delete-pin').hidden = true;
    } else {
      const pin = state.pins[index];
      state.currentPinIndex = index;
      $('pin-form-heading').textContent = 'Edit Pin';
      $('pin-id-badge').textContent = pin.id || `pin-${index + 1}`;
      setSelectedPinType(pin.type || 'note');
      $('pin-title').value = pin.title || '';
      $('pin-date').value = pin.date || '';
      $('pin-body').value = pin.body || '';
      $('pin-url').value = pin.url || '';
      $('pin-source').value = pin.source || '';
      $('pin-image').value = pin.image || '';
      $('pin-home').checked = Boolean(pin.pinnedHome);
      $('btn-delete-pin').hidden = false;
    }

    updatePinImageThumb();
    renderPinList();
    renderPinLivePreview();
  }

  async function persistPins(nextPins, nextSelectedIndex, toastMsg) {
    state.pins = await apiRequest('/api/pins', { method: 'PUT', body: nextPins });
    selectPin(Math.min(nextSelectedIndex, state.pins.length - 1));
    if (toastMsg) showToast(toastMsg, 'success');
    refreshGitHubStatus({ silent: true });
  }

  async function reorderPin(fromIdx, toIdx) {
    if (toIdx < 0 || toIdx >= state.pins.length) return;
    const copy = state.pins.slice();
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    const nextActive =
      state.currentPinIndex === fromIdx ? toIdx : state.currentPinIndex === toIdx ? fromIdx : state.currentPinIndex;
    try {
      await persistPins(copy, nextActive, 'Pin order updated.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function saveCurrentPin(event) {
    if (event) event.preventDefault();
    showBannerError('pin-error-banner', '');

    const titleInput = $('pin-title');
    const urlInput = $('pin-url');
    const title = titleInput.value.trim();
    const urlVal = urlInput.value.trim();

    if (!title) {
      validationHelper.markInvalid(titleInput);
      showBannerError('pin-error-banner', 'Pin title is required.');
      titleInput.focus();
      return;
    }
    if (urlVal && !/^https?:\/\/\S+/i.test(urlVal)) {
      validationHelper.markInvalid(urlInput);
      showBannerError('pin-error-banner', 'Pin URL must start with http:// or https://.');
      urlInput.focus();
      return;
    }

    const existing = state.currentPinIndex >= 0 ? state.pins[state.currentPinIndex] : null;
    const pinObj = {
      id: existing ? existing.id : `pin-${Date.now()}`,
      type: getSelectedPinType(),
      title,
      body: $('pin-body').value.trim(),
      url: urlVal,
      source: $('pin-source').value.trim(),
      image: $('pin-image').value.trim(),
      pinnedHome: $('pin-home').checked,
      date: $('pin-date').value.trim(),
    };

    const nextPins = state.pins.slice();
    let targetIdx = state.currentPinIndex;
    if (targetIdx >= 0) nextPins[targetIdx] = pinObj;
    else {
      nextPins.unshift(pinObj);
      targetIdx = 0;
    }

    const saveBtn = $('btn-save-pin');
    saveBtn.disabled = true;
    try {
      await persistPins(nextPins, targetIdx, `Saved pin "${pinObj.title}".`);
    } catch (err) {
      showBannerError('pin-error-banner', err.message);
      showToast(err.message, 'error');
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function deleteCurrentPin() {
    if (state.currentPinIndex < 0) return;
    const pin = state.pins[state.currentPinIndex];
    const ok = await confirmDialog({
      title: 'Delete Pin?',
      message: `Remove "${pin.title}" from data/pins.json?`,
      confirmLabel: 'Delete Pin',
    });
    if (!ok) return;

    const nextPins = state.pins.toSpliced(state.currentPinIndex, 1);
    try {
      await persistPins(
        nextPins,
        nextPins.length ? Math.max(0, state.currentPinIndex - 1) : -1,
        `Deleted pin "${pin.title}".`
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadPins() {
    state.pins = await apiRequest('/api/pins');
    selectPin(state.pins.length > 0 ? 0 : -1);
  }

  /* ========================================================================
     TAB 4: PROFILE & BIO (data/site.json)
     ======================================================================== */
  function updateAvatarPreview() {
    $('site-avatar-preview').src = resolvePreviewAssetUrl(($('site-avatar').value || '').trim() || 'assets/avatar.svg');
  }

  function renderBioPreview() {
    renderBioContent($('bio-live-preview'), state.site, {
      resolveUrl: resolvePreviewAssetUrl,
      includeSocials: false,
      galleryLabel: 'Bio images preview',
      emptyHtml: '<p style="color: var(--text-faint);">No bio paragraphs or images yet.</p>',
    });
  }

  function createRowControls(list, index, onChanged) {
    return el(
      'div',
      { class: 'dyn-row__controls' },
      el(
        'button',
        {
          type: 'button',
          class: 'reorder-btn',
          title: 'Move up',
          disabled: index === 0,
          onclick: () => {
            const [m] = list.splice(index, 1);
            list.splice(index - 1, 0, m);
            state.siteDirty = true;
            onChanged();
          },
        },
        '↑'
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'reorder-btn',
          title: 'Move down',
          disabled: index === list.length - 1,
          onclick: () => {
            const [m] = list.splice(index, 1);
            list.splice(index + 1, 0, m);
            state.siteDirty = true;
            onChanged();
          },
        },
        '↓'
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn--danger btn--xs',
          onclick: () => {
            list.splice(index, 1);
            state.siteDirty = true;
            onChanged();
          },
        },
        'Remove'
      )
    );
  }

  function renderBioRows() {
    const items = state.site.bio || [];
    $('bio-rows').replaceChildren(
      ...items.map((text, idx) =>
        el(
          'div',
          { class: 'dyn-row' },
          el(
            'div',
            { class: 'dyn-row__head' },
            el('label', { class: 'dyn-row__idx', for: `bio-para-${idx}` }, `Paragraph ${idx + 1}`),
            createRowControls(items, idx, renderBioRows)
          ),
          el('textarea', {
            id: `bio-para-${idx}`,
            name: `bio_${idx}`,
            class: 'textarea',
            rows: 2,
            value: text,
            oninput: (e) => {
              state.site.bio[idx] = e.target.value;
              renderBioPreview();
            },
          })
        )
      )
    );
    renderBioPreview();
  }

  function renderBioImageRows() {
    const container = $('bio-image-rows');
    const items = state.site.bioImages || [];
    if (items.length === 0) {
      container.replaceChildren(
        el('div', { class: 'empty-hint' }, 'No bio images added yet. Click "Upload Bio Image" to add photos or visuals.')
      );
      renderBioPreview();
      return;
    }

    container.replaceChildren(
      ...items.map((item, idx) => {
        const thumb = el('div', { class: 'bio-img-thumb' });
        const syncThumb = (src) => {
          if (src && src.trim()) {
            thumb.replaceChildren(el('img', { src: resolvePreviewAssetUrl(src), alt: item.alt || `Bio image ${idx + 1}` }));
          } else {
            thumb.replaceChildren('No image');
          }
        };
        syncThumb(item.src);

        return el(
          'div',
          { class: 'dyn-row' },
          el(
            'div',
            { class: 'dyn-row__head' },
            el('span', { class: 'dyn-row__idx' }, `Image ${idx + 1}`),
            createRowControls(items, idx, renderBioImageRows)
          ),
          el(
            'div',
            { class: 'bio-img-row' },
            thumb,
            el(
              'div',
              { class: 'bio-img-fields' },
              el(
                'div',
                { class: 'field' },
                el('label', { for: `bio-img-src-${idx}` }, 'Image Path (src)'),
                el('input', {
                  type: 'text',
                  id: `bio-img-src-${idx}`,
                  class: 'input input--sm mono-input',
                  value: item.src || '',
                  placeholder: 'assets/uploads/...',
                  autocorrect: 'off',
                  autocapitalize: 'none',
                  spellcheck: false,
                  oninput: (e) => {
                    item.src = e.target.value;
                    syncThumb(item.src);
                    renderBioPreview();
                  },
                })
              ),
              el(
                'div',
                { class: 'form-grid-2' },
                el(
                  'div',
                  { class: 'field' },
                  el('label', { for: `bio-img-alt-${idx}` }, 'Alt Text'),
                  el('input', {
                    type: 'text',
                    id: `bio-img-alt-${idx}`,
                    class: 'input input--sm',
                    value: item.alt || '',
                    placeholder: 'Accessible description of image',
                    oninput: (e) => {
                      item.alt = e.target.value;
                      renderBioPreview();
                    },
                  })
                ),
                el(
                  'div',
                  { class: 'field' },
                  el('label', { for: `bio-img-cap-${idx}` }, 'Caption (optional)'),
                  el('input', {
                    type: 'text',
                    id: `bio-img-cap-${idx}`,
                    class: 'input input--sm',
                    value: item.caption || '',
                    placeholder: 'Optional short caption',
                    oninput: (e) => {
                      item.caption = e.target.value;
                      renderBioPreview();
                    },
                  })
                )
              )
            )
          )
        );
      })
    );
    renderBioPreview();
  }

  function renderSocialRows() {
    const items = state.site.socials || [];
    $('social-rows').replaceChildren(
      ...items.map((item, idx) =>
        el(
          'div',
          { class: 'dyn-row' },
          el(
            'div',
            { class: 'dyn-row__head' },
            el('span', { class: 'dyn-row__idx' }, `Link ${idx + 1}`),
            createRowControls(items, idx, renderSocialRows)
          ),
          el(
            'div',
            { class: 'form-grid-2' },
            el(
              'div',
              { class: 'field' },
              el('label', { for: `social-label-${idx}` }, 'Label'),
              el('input', {
                type: 'text',
                id: `social-label-${idx}`,
                class: 'input input--sm',
                value: item.label || '',
                placeholder: 'GitHub',
                oninput: (e) => {
                  item.label = e.target.value;
                },
              })
            ),
            el(
              'div',
              { class: 'field' },
              el('label', { for: `social-url-${idx}` }, 'URL'),
              el('input', {
                type: 'url',
                id: `social-url-${idx}`,
                class: 'input input--sm mono-input',
                value: item.url || '',
                placeholder: 'https://github.com/...',
                autocorrect: 'off',
                autocapitalize: 'none',
                spellcheck: false,
                oninput: (e) => {
                  item.url = e.target.value;
                },
              })
            )
          )
        )
      )
    );
  }

  function populateSiteForm(site) {
    state.site = {
      siteTitle: site.siteTitle || '',
      name: site.name || '',
      subtitle: site.subtitle || '',
      avatar: site.avatar || 'assets/avatar.svg',
      footerNote: site.footerNote || '',
      github: Object.assign(
        { owner: '', repo: '', branch: 'main', essaysPath: 'essays', projectsPath: 'projects' },
        site.github || {}
      ),
      bio: Array.isArray(site.bio) ? site.bio.slice() : [],
      bioImages: Array.isArray(site.bioImages)
        ? site.bioImages.map((img) => ({ src: (img && img.src) || '', alt: (img && img.alt) || '', caption: (img && img.caption) || '' }))
        : [],
      socials: Array.isArray(site.socials) ? site.socials.map((s) => ({ ...s })) : [],
    };

    $('site-title').value = state.site.siteTitle;
    $('site-name').value = state.site.name;
    $('site-subtitle').value = state.site.subtitle;
    $('site-avatar').value = state.site.avatar;
    $('site-footer-note').value = state.site.footerNote;
    $('gh-owner').value = state.site.github.owner || '';
    $('gh-repo').value = state.site.github.repo || '';
    $('gh-branch').value = state.site.github.branch || 'main';
    $('gh-essays-path').value = state.site.github.essaysPath || 'essays';
    $('gh-projects-path').value = state.site.github.projectsPath || 'projects';

    updateAvatarPreview();
    renderBioRows();
    renderBioImageRows();
    renderSocialRows();
    state.siteDirty = false;
  }

  async function saveSiteConfig(event, options) {
    if (event) event.preventDefault();
    const opts = options || {};
    showBannerError('site-error-banner', '');

    const titleEl = $('site-title');
    const nameEl = $('site-name');
    if (!titleEl.value.trim()) {
      validationHelper.markInvalid(titleEl);
      showBannerError('site-error-banner', 'Site title is required.');
      titleEl.focus();
      return false;
    }
    if (!nameEl.value.trim()) {
      validationHelper.markInvalid(nameEl);
      showBannerError('site-error-banner', 'Display name is required.');
      nameEl.focus();
      return false;
    }

    const payload = {
      siteTitle: titleEl.value.trim(),
      name: nameEl.value.trim(),
      subtitle: $('site-subtitle').value.trim(),
      avatar: $('site-avatar').value.trim() || 'assets/avatar.svg',
      footerNote: $('site-footer-note').value.trim(),
      github: {
        owner: $('gh-owner').value.trim(),
        repo: $('gh-repo').value.trim(),
        branch: $('gh-branch').value.trim() || 'main',
        essaysPath: $('gh-essays-path').value.trim() || 'essays',
        projectsPath: $('gh-projects-path').value.trim() || 'projects',
      },
      bio: state.site.bio.map((p) => p.trim()).filter(Boolean),
      bioImages: state.site.bioImages
        .map((img) => ({ src: (img.src || '').trim(), alt: (img.alt || '').trim(), caption: (img.caption || '').trim() }))
        .filter((img) => img.src),
      socials: state.site.socials
        .map((s) => ({ label: (s.label || '').trim(), url: (s.url || '').trim() }))
        .filter((s) => s.label && s.url),
    };

    const btn = $('btn-save-site');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const saved = await apiRequest('/api/site', { method: 'PUT', body: payload });
      populateSiteForm(saved);
      if (!opts.silentToast) showToast(opts.toastMessage || 'Saved Profile & Bio to data/site.json.', 'success');
      refreshGitHubStatus({ silent: true });
      return true;
    } catch (err) {
      showBannerError('site-error-banner', err.message);
      showToast(err.message, 'error');
      return false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Profile & Bio';
    }
  }

  async function loadSiteConfig() {
    populateSiteForm(await apiRequest('/api/site'));
  }

  /* ========================================================================
     TAB 5: GITHUB & DEPLOY
     ======================================================================== */
  function renderGitHubDashboard(data) {
    if (!data) return;
    state.githubStatus = data;

    const { git = {}, github: gh = {}, pages = {}, latestRun: run = null } = data;
    $('topbar-repo-label').textContent = `${gh.fullName || 'local'} · ${git.branch || 'main'}`;
    $('gh-branch-pill').textContent = git.branch || 'main';

    const changes = Array.isArray(git.changes) ? git.changes : [];
    const badge = $('badge-git-changes');
    if (changes.length > 0) {
      badge.textContent = String(changes.length);
      badge.hidden = false;
      setTopbarStatus(`${changes.length} uncommitted change${changes.length === 1 ? '' : 's'}`, 'warn');
    } else {
      badge.hidden = true;
      setTopbarStatus(gh.authenticated ? `Synced · ${gh.account}` : 'Clean working tree', 'ok');
    }

    $('dash-gh-account').textContent = gh.authenticated ? `@${gh.account}` : 'Not signed in';
    $('dash-git-email').textContent = git.userEmail || 'git user.email not set';
    $('dash-gh-repo').textContent = gh.fullName || '—';
    $('dash-gh-branch').textContent = `Branch: ${git.branch || 'main'}`;

    const pagesUrlEl = $('dash-pages-url');
    if (pages.htmlUrl) {
      pagesUrlEl.replaceChildren(
        el(
          'a',
          { href: sanitizeUrl(pages.htmlUrl), target: '_blank', rel: 'noopener noreferrer' },
          pages.htmlUrl.replace(/^https?:\/\//, '')
        )
      );
    } else {
      pagesUrlEl.textContent = '—';
    }
    $('dash-pages-status').textContent = pages.available
      ? `Status: ${pages.status}`
      : gh.online
      ? 'Pages not yet active'
      : 'Offline / API unavailable';

    const runEl = $('dash-run-status');
    const runMeta = $('dash-run-meta');
    if (run) {
      const label = run.conclusion || run.status || 'unknown';
      if (run.url) {
        runEl.replaceChildren(
          el('a', { href: sanitizeUrl(run.url), target: '_blank', rel: 'noopener noreferrer' }, `${label} (${run.headSha || 'run'}) ↗`)
        );
      } else {
        runEl.textContent = label;
      }
      runMeta.textContent = run.createdAt ? formatTimestamp(run.createdAt) : run.displayTitle || '—';
    } else {
      runEl.textContent = gh.online ? 'No runs yet' : 'Unavailable';
      runMeta.textContent = gh.online ? 'Push to main to trigger deploy' : 'Check network or gh auth';
    }

    const lastCommitEl = $('dash-last-commit');
    if (git.lastCommit) {
      lastCommitEl.textContent = `${git.lastCommit.hash} · ${git.lastCommit.subject}`;
      lastCommitEl.title = git.lastCommit.date;
    } else {
      lastCommitEl.textContent = 'No commits yet';
    }

    const list = $('git-changes-list');
    if (changes.length === 0) {
      list.replaceChildren(el('div', { class: 'empty-hint' }, 'Working tree is clean — all local edits are committed.'));
    } else {
      list.replaceChildren(
        ...changes.map((ch) => {
          const mod =
            ch.status.includes('A') || ch.status === '??'
              ? ' change-code--added'
              : ch.status.includes('D')
              ? ' change-code--deleted'
              : '';
          return el(
            'div',
            { class: 'change-row' },
            el('span', { class: `change-code${mod}` }, ch.status),
            el('span', { class: 'change-path' }, ch.path)
          );
        })
      );
    }
  }

  async function refreshGitHubStatus(opts) {
    const silent = Boolean(opts && opts.silent);
    const btn = $('btn-gh-refresh');
    if (btn && !silent) btn.disabled = true;
    try {
      renderGitHubDashboard(await apiRequest('/api/github/status'));
    } catch (err) {
      setTopbarStatus('Status error', 'error');
      if (!silent) showToast(err.message, 'error');
    } finally {
      if (btn && !silent) btn.disabled = false;
    }
  }

  async function handleRebuildIndex() {
    const btn = $('btn-rebuild-index');
    btn.disabled = true;
    try {
      const res = await apiRequest('/api/rebuild-index', { method: 'POST', body: {} });
      appendConsole('Rebuild Indexes', [res.stdout, res.stderr].filter(Boolean).join('\n'));
      showToast(`Rebuilt indexes: ${res.essayCount} essay(s), ${res.projectCount} project(s).`, 'success');
      await Promise.all([
        collections.essay.load(collections.essay.currentSlug),
        collections.project.load(collections.project.currentSlug),
      ]);
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      appendConsole('Rebuild Indexes FAILED', err.message);
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function handleGitPull() {
    const btn = $('btn-gh-pull');
    btn.disabled = true;
    setTopbarStatus('Pulling from GitHub…', 'warn');
    try {
      const res = await apiRequest('/api/github/pull', { method: 'POST', body: {} });
      appendConsole(`git pull --rebase origin ${res.branch}`, [res.output, res.indexOutput].filter(Boolean).join('\n'));
      showToast('Pulled latest changes from GitHub.', 'success');
      await Promise.all([
        collections.essay.load(collections.essay.currentSlug),
        collections.project.load(collections.project.currentSlug),
        loadPins(),
        loadSiteConfig(),
      ]);
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      appendConsole('Pull from GitHub FAILED', (err.data && err.data.output) || err.message);
      showToast(err.message, 'error');
      await refreshGitHubStatus({ silent: true });
    } finally {
      btn.disabled = false;
    }
  }

  async function handlePublishDeploy(event) {
    if (event) event.preventDefault();
    if (state.busy) return;
    state.busy = true;

    const deployBtn = $('btn-publish-deploy');
    const topBtn = $('topbar-publish-btn');
    const origDeployLabel = deployBtn.textContent;
    deployBtn.disabled = true;
    topBtn.disabled = true;
    deployBtn.textContent = 'Publishing…';
    setTopbarStatus('Publishing to GitHub…', 'warn');

    const msgInput = $('commit-message');
    const message = (msgInput && msgInput.value.trim()) || 'Update site content via Website 1.0 Studio';

    try {
      if (state.siteDirty && !(await saveSiteConfig(null, { silentToast: true }))) return;
      const res = await apiRequest('/api/github/publish', { method: 'POST', body: { message } });
      appendConsole(`Publish (${res.commitHash || 'HEAD'} → origin/${res.branch || 'main'})`, res.output || 'Published successfully.');
      if (msgInput) msgInput.value = '';
      showToast(
        res.committed ? `Committed (${res.commitHash}) & pushed to GitHub Pages!` : 'Pushed to GitHub Pages!',
        'success'
      );
      await Promise.all([
        collections.essay.load(collections.essay.currentSlug),
        collections.project.load(collections.project.currentSlug),
      ]);
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      appendConsole('Publish FAILED', (err.data && err.data.output) || err.message);
      showToast(err.message, 'error');
      await refreshGitHubStatus({ silent: true });
    } finally {
      state.busy = false;
      deployBtn.disabled = false;
      topBtn.disabled = false;
      deployBtn.textContent = origDeployLabel;
    }
  }

  /* ========================================================================
     Event Wiring & Boot
     ======================================================================== */
  function wireEvents() {
    document.querySelectorAll('.rail-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('topbar-publish-btn').addEventListener('click', () => {
      switchTab('github');
      handlePublishDeploy();
    });

    collections.reading.wireEvents();
    collections.essay.wireEvents();
    collections.project.wireEvents();

    // Shared Markdown formatting toolbar & view mode switchers
    document.querySelectorAll('[data-md-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.mdTarget === 'project' ? 'project' : 'essay';
        const ctrl = collections[key];
        insertMarkdownSnippet($(`${key}-body`), btn.dataset.mdAction, () => {
          ctrl.setDirty(true);
          ctrl.renderPreview();
        });
      });
    });

    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.viewTarget === 'project' ? 'project' : 'essay';
        const mode = btn.dataset.viewMode;
        collections[key].viewMode = mode;
        $(`${key}-workbench`).dataset.mode = mode;
        document.querySelectorAll(`[data-view-target="${key}"]`).forEach((b) => {
          b.setAttribute('aria-pressed', b.dataset.viewMode === mode ? 'true' : 'false');
        });
      });
    });

    // Pinboard events
    $('btn-new-pin').addEventListener('click', () => {
      selectPin(-1);
      $('pin-title').focus();
    });
    $('pin-form').addEventListener('submit', saveCurrentPin);
    $('btn-delete-pin').addEventListener('click', deleteCurrentPin);
    document.querySelectorAll('input[name="pinType"]').forEach((r) => r.addEventListener('change', renderPinLivePreview));
    ['pin-title', 'pin-date', 'pin-body', 'pin-url', 'pin-source'].forEach((id) =>
      $(id).addEventListener('input', renderPinLivePreview)
    );
    $('pin-home').addEventListener('change', renderPinLivePreview);
    $('pin-image').addEventListener('input', () => {
      updatePinImageThumb();
      renderPinLivePreview();
    });
    $('btn-pin-clear-img').addEventListener('click', () => {
      $('pin-image').value = '';
      updatePinImageThumb();
      renderPinLivePreview();
    });
    $('btn-pin-upload-img').addEventListener('click', () => $('pin-image-file').click());
    $('pin-image-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const uploadedPath = await uploadImageFile(file);
        $('pin-image').value = uploadedPath;
        updatePinImageThumb();
        renderPinLivePreview();
        showToast(`Uploaded ${uploadedPath}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Profile & Bio events
    $('site-form').addEventListener('submit', saveSiteConfig);
    $('site-form').addEventListener('input', () => {
      state.siteDirty = true;
    });
    $('site-avatar').addEventListener('input', updateAvatarPreview);
    $('btn-avatar-upload').addEventListener('click', () => $('avatar-image-file').click());
    $('avatar-image-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const uploadedPath = await uploadImageFile(file);
        $('site-avatar').value = uploadedPath;
        updateAvatarPreview();
        await saveSiteConfig(null, { toastMessage: `Uploaded and saved avatar (${uploadedPath}).` });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    $('btn-add-bio').addEventListener('click', () => {
      state.site.bio.push('');
      state.siteDirty = true;
      renderBioRows();
    });
    $('btn-add-bio-image').addEventListener('click', () => {
      state.site.bioImages.push({ src: '', alt: '', caption: '' });
      state.siteDirty = true;
      renderBioImageRows();
    });
    $('btn-bio-upload-img').addEventListener('click', () => $('bio-image-file').click());
    $('bio-image-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const uploadedPath = await uploadImageFile(file);
        const defaultAlt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
        state.site.bioImages.push({ src: uploadedPath, alt: defaultAlt, caption: '' });
        renderBioImageRows();
        await saveSiteConfig(null, { toastMessage: `Uploaded and saved bio image (${uploadedPath}).` });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    $('btn-add-social').addEventListener('click', () => {
      state.site.socials.push({ label: '', url: '' });
      state.siteDirty = true;
      renderSocialRows();
    });

    // GitHub & Deploy events
    $('publish-form').addEventListener('submit', handlePublishDeploy);
    $('btn-gh-pull').addEventListener('click', handleGitPull);
    $('btn-rebuild-index').addEventListener('click', handleRebuildIndex);
    $('btn-gh-refresh').addEventListener('click', () => refreshGitHubStatus());
    $('btn-clear-console').addEventListener('click', () => {
      $('git-console').textContent = '';
    });

    // Global Ctrl/Cmd+S saves the active tab
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state.activeTab === 'reading-reflections') collections.reading.save();
        else if (state.activeTab === 'essays') collections.essay.save();
        else if (state.activeTab === 'projects') collections.project.save();
        else if (state.activeTab === 'pinboard') saveCurrentPin();
        else if (state.activeTab === 'profile') saveSiteConfig();
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (collections.reading.dirty || collections.essay.dirty || collections.project.dirty || state.siteDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function init() {
    collections.reading = createCollectionController({
      prefix: 'reading',
      plural: 'reading-reflections',
      label: 'Reading Reflection',
      includeLink: false,
      includeReadingMeta: true,
      emptyPreviewHtml:
        '<p style="color: var(--text-faint);">Start writing your reading reflection on the left. Any <code>## Heading</code> automatically aligns in the left side-margin rail.</p>',
      onCatalogChanged: () => {
        collections.essay.renderPreview();
        collections.project.renderPreview();
      },
    });
    collections.essay = createCollectionController({
      prefix: 'essay',
      plural: 'essays',
      label: 'Essay',
      includeLink: false,
      emptyPreviewHtml:
        '<p style="color: var(--text-faint);">Start writing in Markdown on the left. Any <code>## Heading</code> automatically aligns in the left side-margin rail.</p>',
      onCatalogChanged: () => collections.project.renderPreview(),
    });
    collections.project = createCollectionController({
      prefix: 'project',
      plural: 'projects',
      label: 'Project',
      includeLink: true,
      emptyPreviewHtml:
        '<p style="color: var(--text-faint);">Write your project write-up on the left. Any <code>## Heading</code> aligns in the left side-margin rail, and <code>[[Wikilinks]]</code> resolve across both essays and projects.</p>',
      onCatalogChanged: () => collections.essay.renderPreview(),
    });

    validationHelper = setupAccessibleValidation();
    confirmDialog = setupConfirmDialog();
    wireEvents();

    try {
      const health = await apiRequest('/api/health');
      if (!health.ok) throw new Error('Studio backend health check failed.');
      await Promise.all([collections.reading.load(), collections.essay.load(), collections.project.load(), loadPins(), loadSiteConfig()]);
      collections.reading.renderPreview();
      collections.essay.renderPreview();
      collections.project.renderPreview();
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      setTopbarStatus('Backend unreachable', 'error');
      showToast(`Failed to connect to Studio backend: ${err.message}`, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
