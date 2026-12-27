/**
 * Website 1.0 Studio — Pure Vanilla JS Client
 * Connects to local Python stdlib API at /api/* on 127.0.0.1
 */
(function () {
  'use strict';

  /* ========================================================================
     State
     ======================================================================== */
  const state = {
    activeTab: 'essays',
    essays: [],
    currentEssaySlug: null, // null => creating new essay
    essayDirty: false,
    essayViewMode: 'split',
    pins: [],
    currentPinIndex: -1, // -1 => creating new pin
    site: null,
    githubStatus: null,
    busy: false,
  };

  /* ========================================================================
     DOM Helpers & API Client
     ======================================================================== */
  const $ = (id) => document.getElementById(id);

  function todayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function resolvePreviewAssetUrl(url) {
    if (!url) return '';
    const trimmed = String(url).trim();
    if (/^(https?:|data:|\/|\.\.\/)/i.test(trimmed)) return trimmed;
    return `../${trimmed.replace(/^\.\//, '')}`;
  }

  async function apiRequest(url, options) {
    const opts = options || {};
    const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    let body = opts.body;
    if (body !== undefined && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body,
      cache: 'no-store',
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `HTTP ${res.status}` };
    }
    if (!res.ok) {
      const msg = (data && data.error) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function showToast(message, variant) {
    const region = $('toast-region');
    if (!region) return;
    const toast = document.createElement('div');
    toast.className = `toast${variant ? ` toast--${variant}` : ''}`;
    toast.textContent = message;
    region.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4200);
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
    const stamp = new Date().toLocaleTimeString();
    const block = `[${stamp}] ${title}${body ? `\n${body}` : ''}`;
    pre.textContent = pre.textContent.trim()
      ? `${pre.textContent.trim()}\n\n${block}`
      : block;
    pre.scrollTop = pre.scrollHeight;
  }

  /* ========================================================================
     Accessible Form Validation Sync (:user-invalid <-> aria-invalid)
     ======================================================================== */
  function setupAccessibleValidation() {
    const linkError = (el, shown) => {
      const errorId = el.dataset.error;
      if (!errorId) return;
      const ids = (el.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (shown) ids.push(errorId);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    };

    const announcer = document.createElement('div');
    announcer.setAttribute('aria-live', 'polite');
    announcer.className = 'visually-hidden';
    document.body.append(announcer);

    let announceTimer = null;
    let announcedField = null;
    const flagged = new WeakSet();
    const announced = new WeakSet();
    const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
    const dirtyMap = new WeakMap();

    const announceError = (el) => {
      const errNode = el.dataset.error ? document.getElementById(el.dataset.error) : null;
      if (!errNode) return;
      const label = el.labels && el.labels[0] ? `${el.labels[0].textContent.replace('*', '').trim()}: ` : '';
      clearTimeout(announceTimer);
      announcer.textContent = '';
      announcedField = el;
      announceTimer = setTimeout(() => {
        announcer.textContent = `${label}${errNode.textContent.trim()}`;
      }, 450);
    };

    const syncAria = (el, shouldAnnounce) => {
      if (!el || !el.matches || !el.matches('input, select, textarea')) return;
      let isInvalid = false;
      if (supportsUserInvalid) {
        isInvalid = el.matches(':user-invalid');
      } else {
        const st = dirtyMap.get(el);
        isInvalid = Boolean(st && st.touched && !el.validity.valid);
        el.classList.toggle('user-invalid-fallback', isInvalid);
      }

      if (isInvalid) {
        if (shouldAnnounce && !announced.has(el)) {
          announceError(el);
          announced.add(el);
        }
        el.setAttribute('aria-invalid', 'true');
        linkError(el, true);
        flagged.add(el);
      } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
        el.setAttribute('aria-invalid', 'false');
        linkError(el, false);
        flagged.delete(el);
        announced.delete(el);
        if (announcedField === el) {
          clearTimeout(announceTimer);
          announcer.textContent = '';
        }
      }
    };

    document.querySelectorAll('input, select, textarea').forEach((el) => {
      if (!el.hasAttribute('aria-invalid')) el.setAttribute('aria-invalid', 'false');
    });

    document.addEventListener(
      'blur',
      (e) => {
        const el = e.target;
        if (!el || !el.matches || !el.matches('input, select, textarea')) return;
        const st = dirtyMap.get(el) || { edited: false, touched: false };
        if (st.edited) st.touched = true;
        dirtyMap.set(el, st);
        syncAria(el, true);
      },
      true
    );

    document.addEventListener('input', (e) => {
      const el = e.target;
      if (!el || !el.matches || !el.matches('input, select, textarea')) return;
      const st = dirtyMap.get(el) || { edited: false, touched: false };
      st.edited = true;
      dirtyMap.set(el, st);
      if (el.getAttribute('aria-invalid') === 'true') {
        el.setCustomValidity('');
        syncAria(el, false);
      }
    });

    document.addEventListener(
      'invalid',
      (e) => {
        const el = e.target;
        dirtyMap.set(el, { edited: true, touched: true });
        announced.add(el);
        syncAria(el, false);
      },
      true
    );

    return {
      clearFormErrors(form) {
        if (!form) return;
        form.querySelectorAll('input, select, textarea').forEach((el) => {
          el.setCustomValidity('');
          el.classList.remove('user-invalid-fallback');
          el.setAttribute('aria-invalid', 'false');
          linkError(el, false);
          flagged.delete(el);
          announced.delete(el);
          dirtyMap.delete(el);
        });
      },
      markInvalid(el) {
        dirtyMap.set(el, { edited: true, touched: true });
        el.classList.add('user-invalid-fallback');
        el.setAttribute('aria-invalid', 'true');
        linkError(el, true);
        flagged.add(el);
      },
    };
  }

  let validationHelper = null;

  /* ========================================================================
     Native Confirmation <dialog> (closedby="any" + fallback)
     ======================================================================== */
  function setupConfirmDialog() {
    const dialog = $('confirm-dialog');
    const titleEl = $('confirm-dialog-title');
    const msgEl = $('confirm-dialog-message');
    const okBtn = $('confirm-dialog-ok');

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e)) dialog.close('');
      });
    }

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

  let confirmDialog = null;

  /* ========================================================================
     Image Upload Helper (POST /api/upload)
     ======================================================================== */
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
    if (file.size > 8 * 1024 * 1024) {
      throw new Error('Image exceeds the 8 MB upload limit.');
    }
    const dataUrl = await fileToDataUrl(file);
    const res = await apiRequest('/api/upload', {
      method: 'POST',
      body: { filename: file.name, dataUrl },
    });
    return res.path;
  }

  /* ========================================================================
     Navigation Tabs
     ======================================================================== */
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.rail-tab').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.hidden = panel.id !== `panel-${tabName}`;
    });
    if (tabName === 'github') {
      refreshGitHubStatus();
    }
  }

  /* ========================================================================
     TAB 1: ESSAYS
     ======================================================================== */
  function setEssayDirty(isDirty) {
    state.essayDirty = Boolean(isDirty);
    const badge = $('essay-dirty-badge');
    if (badge) badge.hidden = !state.essayDirty;
  }

  function showEssayError(msg) {
    const banner = $('essay-error-banner');
    if (!banner) return;
    if (!msg) {
      banner.hidden = true;
      banner.textContent = '';
    } else {
      banner.hidden = false;
      banner.textContent = msg;
    }
  }

  function renderEssayList() {
    const list = $('essay-list');
    const query = ($('essay-search').value || '').trim().toLowerCase();
    $('count-essays').textContent = String(state.essays.length);

    const filtered = state.essays.filter((e) => {
      if (!query) return true;
      const hay = `${e.title} ${e.slug} ${(e.tags || []).join(' ')} ${e.date}`.toLowerCase();
      return hay.includes(query);
    });

    list.innerHTML = '';
    if (filtered.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-hint';
      li.style.padding = '0.75rem';
      li.textContent = query ? 'No essays match your search.' : 'No essays yet. Click "+ New Essay".';
      list.appendChild(li);
      return;
    }

    for (const essay of filtered) {
      const li = document.createElement('li');
      li.className = `list-item${essay.slug === state.currentEssaySlug ? ' list-item--active' : ''}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-item__btn';

      const top = document.createElement('div');
      top.className = 'list-item__top';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'list-item__title';
      titleSpan.textContent = essay.title || essay.slug;
      top.appendChild(titleSpan);

      if (essay.draft) {
        const draftBadge = document.createElement('span');
        draftBadge.className = 'mini-badge mini-badge--warn';
        draftBadge.textContent = 'Draft';
        top.appendChild(draftBadge);
      }

      const meta = document.createElement('div');
      meta.className = 'list-item__meta';
      const dateSpan = document.createElement('span');
      dateSpan.textContent = essay.date || 'no date';
      meta.appendChild(dateSpan);

      const gitSpan = document.createElement('span');
      if (essay.lastEditedSource === 'git') {
        gitSpan.textContent = `git · ${window.SiteApp.formatTimestamp(essay.lastEdited)}`;
      } else {
        gitSpan.textContent = 'local edit';
      }
      meta.appendChild(gitSpan);

      btn.appendChild(top);
      btn.appendChild(meta);
      btn.addEventListener('click', () => openEssay(essay.slug));
      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  function populateEssayForm(essay) {
    showEssayError('');
    if (validationHelper) validationHelper.clearFormErrors($('essay-form'));

    if (!essay) {
      state.currentEssaySlug = null;
      $('essay-form-heading').textContent = 'New Essay';
      $('essay-slug-badge').textContent = 'new file';
      $('essay-title').value = '';
      $('essay-date').value = todayIso();
      $('essay-tags').value = '';
      $('essay-summary').value = '';
      $('essay-draft').checked = false;
      $('essay-custom-slug').value = '';
      $('essay-body').value = '';
      $('essay-last-edited').textContent = 'Not yet saved or committed to GitHub';
      $('essay-last-commit').hidden = true;
      $('btn-delete-essay').hidden = true;
    } else {
      state.currentEssaySlug = essay.slug;
      $('essay-form-heading').textContent = 'Edit Essay';
      $('essay-slug-badge').textContent = `${essay.slug}.md`;
      $('essay-title').value = essay.title || '';
      $('essay-date').value = essay.date || '';
      $('essay-tags').value = Array.isArray(essay.tags) ? essay.tags.join(', ') : '';
      $('essay-summary').value = essay.summary || '';
      $('essay-draft').checked = Boolean(essay.draft);
      $('essay-custom-slug').value = essay.slug || '';
      $('essay-body').value = essay.body || '';
      $('btn-delete-essay').hidden = false;

      if (essay.lastEditedSource === 'git' && essay.lastEdited) {
        $('essay-last-edited').textContent = `${window.SiteApp.formatTimestamp(essay.lastEdited)} (Git commit)`;
        if (essay.lastCommit) {
          $('essay-last-commit').textContent = essay.lastCommit;
          $('essay-last-commit').hidden = false;
        } else {
          $('essay-last-commit').hidden = true;
        }
      } else if (essay.lastEdited) {
        $('essay-last-edited').textContent = `${window.SiteApp.formatTimestamp(essay.lastEdited)} (local file — commit to sync GitHub timestamp)`;
        $('essay-last-commit').hidden = true;
      } else {
        $('essay-last-edited').textContent = 'Not yet committed';
        $('essay-last-commit').hidden = true;
      }
    }

    setEssayDirty(false);
    renderEssayList();
    renderEssayPreview();
  }

  async function openEssay(slug) {
    if (state.essayDirty) {
      const ok = await confirmDialog({
        title: 'Discard unsaved essay changes?',
        message: 'You have unsaved edits in the current essay. Switch anyway?',
        confirmLabel: 'Discard & Switch',
      });
      if (!ok) return;
    }
    try {
      const essay = await apiRequest(`/api/essays/${encodeURIComponent(slug)}`);
      populateEssayForm(essay);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function startNewEssay() {
    if (state.essayDirty) {
      const ok = await confirmDialog({
        title: 'Discard unsaved essay changes?',
        message: 'You have unsaved edits in the current essay. Start a new essay anyway?',
        confirmLabel: 'Discard',
      });
      if (!ok) return;
    }
    populateEssayForm(null);
    $('essay-title').focus();
  }

  function renderEssayPreview() {
    const grid = $('essay-preview-grid');
    if (!grid) return;

    const title = ($('essay-title').value || '').trim() || 'Untitled Essay';
    const dateVal = ($('essay-date').value || '').trim();
    const tagsRaw = ($('essay-tags').value || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const body = $('essay-body').value || '';

    const rendered = window.ObsidianMarkdown.render(body, {
      essays: state.essays,
      resolveWikiHref: (match) => `#wiki:${encodeURIComponent(match.slug)}`,
    });

    const words = rendered.wordCount || 0;
    const mins = Math.max(1, Math.round(words / 220));
    $('essay-word-count').textContent = `${words} word${words === 1 ? '' : 's'} · ${mins} min`;

    const esc = window.ObsidianMarkdown.escapeHtml;
    const lastEditedText = $('essay-last-edited').textContent || '—';

    const tagsHtml = tagsRaw.length
      ? `<div class="essay-meta__group"><dt>Tags</dt><dd class="pin-tags">${tagsRaw
          .map((t) => `<span class="tag-pill">#${esc(t)}</span>`)
          .join('')}</dd></div>`
      : '';

    const headerHtml =
      `<header class="split-grid__aside essay-header">` +
        `<h1>${esc(title)}</h1>` +
        `<dl class="essay-meta">` +
          `<div class="essay-meta__group"><dt>Date</dt><dd>${esc(dateVal ? window.SiteApp.formatDateDot(dateVal) : 'YYYY-MM-DD')}</dd></div>` +
          `<div class="essay-meta__group"><dt>Last edited</dt><dd>${esc(lastEditedText)}</dd></div>` +
          `<div class="essay-meta__group"><dt>Length</dt><dd>${words} words · ${mins} min read</dd></div>` +
          tagsHtml +
        `</dl>` +
      `</header>`;

    const bodyHtml =
      rendered.html ||
      '<p style="color: var(--text-faint);">Start writing in Markdown on the left. Any <code>## Heading</code> automatically aligns in the left side-margin rail.</p>';

    grid.innerHTML = headerHtml + bodyHtml;

    // Resolve relative assets/ URLs to ../assets/ so preview images render from /editor/
    grid.querySelectorAll('img').forEach((img) => {
      const rawSrc = img.getAttribute('src') || '';
      if (rawSrc && !/^(https?:|data:|\/|\.\.\/)/i.test(rawSrc)) {
        img.setAttribute('src', resolvePreviewAssetUrl(rawSrc));
      }
    });

    // Clicking a resolved [[wikilink]] inside preview opens that essay in Studio
    grid.querySelectorAll('a.wikilink').forEach((a) => {
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        const href = a.getAttribute('href') || '';
        if (href.startsWith('#wiki:')) {
          const targetSlug = decodeURIComponent(href.slice(6));
          openEssay(targetSlug);
        }
      });
    });

    window.ObsidianMarkdown.wireCopyButtons(grid);
  }

  function insertMarkdownSnippet(action) {
    const ta = $('essay-body');
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = ta.value.slice(start, end);
    let replacement = '';
    let cursorOffsetStart = 0;
    let cursorOffsetEnd = 0;

    switch (action) {
      case 'h2': {
        const heading = selected || 'Side-Margin Heading';
        const prefix = start > 0 && !ta.value.slice(0, start).endsWith('\n\n') ? '\n\n' : '';
        replacement = `${prefix}## ${heading}\n\n`;
        cursorOffsetStart = prefix.length + 3;
        cursorOffsetEnd = cursorOffsetStart + heading.length;
        break;
      }
      case 'bold': {
        const text = selected || 'bold text';
        replacement = `**${text}**`;
        cursorOffsetStart = 2;
        cursorOffsetEnd = 2 + text.length;
        break;
      }
      case 'italic': {
        const text = selected || 'italic text';
        replacement = `*${text}*`;
        cursorOffsetStart = 1;
        cursorOffsetEnd = 1 + text.length;
        break;
      }
      case 'code': {
        if (selected.includes('\n')) {
          replacement = `\n\`\`\`js\n${selected}\n\`\`\`\n`;
          cursorOffsetStart = 7;
          cursorOffsetEnd = 7 + selected.length;
        } else {
          const text = selected || 'code';
          replacement = `\`${text}\``;
          cursorOffsetStart = 1;
          cursorOffsetEnd = 1 + text.length;
        }
        break;
      }
      case 'callout': {
        const text = selected || 'Write an Obsidian callout note here.';
        const prefix = start > 0 && !ta.value.slice(0, start).endsWith('\n\n') ? '\n\n' : '';
        replacement = `${prefix}> [!note] Note Title\n> ${text}\n\n`;
        cursorOffsetStart = prefix.length + 10;
        cursorOffsetEnd = prefix.length + 20;
        break;
      }
      case 'wikilink': {
        const text = selected || '2026-12-25-abstraction|Abstraction';
        replacement = `[[${text}]]`;
        cursorOffsetStart = 2;
        cursorOffsetEnd = 2 + text.length;
        break;
      }
      case 'footnote': {
        const existingMatches = ta.value.match(/\[\^(\d+)\]/g) || [];
        const nextNum = existingMatches.length + 1;
        const ref = `[^${nextNum}]`;
        const before = ta.value.slice(0, start);
        const after = ta.value.slice(end);
        const footnoteDef = `\n\n[^${nextNum}]: Footnote explanation here.`;
        ta.value = `${before}${selected}${ref}${after.trimEnd()}${footnoteDef}\n`;
        const pos = before.length + selected.length + ref.length;
        ta.focus();
        ta.setSelectionRange(pos, pos);
        setEssayDirty(true);
        renderEssayPreview();
        return;
      }
      default:
        return;
    }

    ta.setRangeText(replacement, start, end, 'select');
    ta.focus();
    ta.setSelectionRange(start + cursorOffsetStart, start + cursorOffsetEnd);
    setEssayDirty(true);
    renderEssayPreview();
  }

  async function saveCurrentEssay(event) {
    if (event) event.preventDefault();
    showEssayError('');

    const titleInput = $('essay-title');
    const dateInput = $('essay-date');
    const title = titleInput.value.trim();
    const dateStr = dateInput.value.trim();

    if (!title) {
      validationHelper.markInvalid(titleInput);
      showEssayError('Title is required before saving an essay.');
      titleInput.focus();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      validationHelper.markInvalid(dateInput);
      showEssayError('A valid YYYY-MM-DD date is required before saving an essay.');
      dateInput.focus();
      return;
    }

    const tags = ($('essay-tags').value || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const summary = $('essay-summary').value.trim();
    const draft = $('essay-draft').checked;
    const body = $('essay-body').value;
    const customSlug = $('essay-custom-slug').value.trim();

    const saveBtn = $('btn-save-essay');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      let saved;
      if (!state.currentEssaySlug) {
        saved = await apiRequest('/api/essays', {
          method: 'POST',
          body: {
            title,
            date: dateStr,
            tags,
            summary,
            draft,
            body,
            slug: customSlug || undefined,
          },
        });
        showToast(`Created essay "${saved.title}" and updated essays/index.json.`, 'success');
      } else {
        saved = await apiRequest(`/api/essays/${encodeURIComponent(state.currentEssaySlug)}`, {
          method: 'PUT',
          body: {
            title,
            date: dateStr,
            tags,
            summary,
            draft,
            body,
            newSlug: customSlug && customSlug !== state.currentEssaySlug ? customSlug : undefined,
          },
        });
        showToast(`Saved "${saved.title}" and refreshed essays/index.json.`, 'success');
      }

      await loadEssays(saved.slug);
      refreshGitHubStatus({ silent: true });
    } catch (err) {
      showEssayError(err.message);
      showToast(err.message, 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Essay';
    }
  }

  async function deleteCurrentEssay() {
    if (!state.currentEssaySlug) return;
    const title = $('essay-title').value.trim() || state.currentEssaySlug;
    const confirmed = await confirmDialog({
      title: 'Delete Essay?',
      message: `Permanently delete "${title}" (${state.currentEssaySlug}.md) and rebuild essays/index.json?`,
      confirmLabel: 'Delete Essay',
    });
    if (!confirmed) return;

    try {
      await apiRequest(`/api/essays/${encodeURIComponent(state.currentEssaySlug)}`, {
        method: 'DELETE',
      });
      showToast(`Deleted "${title}".`, 'warning');
      state.currentEssaySlug = null;
      setEssayDirty(false);
      await loadEssays();
      refreshGitHubStatus({ silent: true });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadEssays(selectSlug) {
    state.essays = await apiRequest('/api/essays');
    const targetSlug = selectSlug || state.currentEssaySlug;
    if (targetSlug && state.essays.some((e) => e.slug === targetSlug)) {
      const full = await apiRequest(`/api/essays/${encodeURIComponent(targetSlug)}`);
      populateEssayForm(full);
    } else if (state.essays.length > 0 && !selectSlug) {
      const full = await apiRequest(`/api/essays/${encodeURIComponent(state.essays[0].slug)}`);
      populateEssayForm(full);
    } else {
      populateEssayForm(null);
    }
  }

  /* ========================================================================
     TAB 2: PINBOARD
     ======================================================================== */
  function showPinError(msg) {
    const banner = $('pin-error-banner');
    if (!banner) return;
    if (!msg) {
      banner.hidden = true;
      banner.textContent = '';
    } else {
      banner.hidden = false;
      banner.textContent = msg;
    }
  }

  function getSelectedPinType() {
    const checked = document.querySelector('input[name="pinType"]:checked');
    return checked ? checked.value : 'note';
  }

  function setSelectedPinType(type) {
    const valid = ['note', 'quote', 'link', 'image'].includes(type) ? type : 'note';
    const radio = $(`pin-type-${valid}`);
    if (radio) radio.checked = true;
  }

  function renderPinList() {
    const list = $('pin-list');
    $('count-pins').textContent = String(state.pins.length);
    list.innerHTML = '';

    if (state.pins.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-hint';
      li.style.padding = '0.75rem';
      li.textContent = 'No pins yet. Click "+ New Pin".';
      list.appendChild(li);
      return;
    }

    state.pins.forEach((pin, idx) => {
      const li = document.createElement('li');
      li.className = `list-item${idx === state.currentPinIndex ? ' list-item--active' : ''}`;

      const row = document.createElement('div');
      row.className = 'list-item__row';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-item__btn';

      const top = document.createElement('div');
      top.className = 'list-item__top';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'list-item__title';
      titleSpan.textContent = pin.title || pin.id;
      top.appendChild(titleSpan);

      const meta = document.createElement('div');
      meta.className = 'list-item__meta';

      const typeBadge = document.createElement('span');
      typeBadge.className = 'mini-badge mini-badge--accent';
      typeBadge.textContent = pin.type || 'note';
      meta.appendChild(typeBadge);

      if (pin.pinnedHome) {
        const homeBadge = document.createElement('span');
        homeBadge.className = 'mini-badge mini-badge--ok';
        homeBadge.textContent = 'Home';
        meta.appendChild(homeBadge);
      }

      if (pin.date) {
        const dSpan = document.createElement('span');
        dSpan.textContent = pin.date;
        meta.appendChild(dSpan);
      }

      btn.appendChild(top);
      btn.appendChild(meta);
      btn.addEventListener('click', () => selectPin(idx));

      const reorder = document.createElement('div');
      reorder.className = 'list-item__reorder';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'reorder-btn';
      upBtn.textContent = '↑';
      upBtn.title = 'Move pin up';
      upBtn.setAttribute('aria-label', `Move "${pin.title}" up`);
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => reorderPin(idx, idx - 1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'reorder-btn';
      downBtn.textContent = '↓';
      downBtn.title = 'Move pin down';
      downBtn.setAttribute('aria-label', `Move "${pin.title}" down`);
      downBtn.disabled = idx === state.pins.length - 1;
      downBtn.addEventListener('click', () => reorderPin(idx, idx + 1));

      reorder.appendChild(upBtn);
      reorder.appendChild(downBtn);

      row.appendChild(btn);
      row.appendChild(reorder);
      li.appendChild(row);
      list.appendChild(li);
    });
  }

  function updatePinImageThumb() {
    const raw = ($('pin-image').value || '').trim();
    const wrap = $('pin-image-preview-wrap');
    const img = $('pin-image-preview');
    if (raw) {
      img.src = resolvePreviewAssetUrl(raw);
      wrap.hidden = false;
    } else {
      img.src = '';
      wrap.hidden = true;
    }
  }

  function renderPinLivePreview() {
    const host = $('pin-live-preview');
    if (!host) return;
    const draftPin = {
      id: 'preview',
      type: getSelectedPinType(),
      title: $('pin-title').value.trim() || 'Pin Title',
      body: $('pin-body').value.trim(),
      url: $('pin-url').value.trim(),
      source: $('pin-source').value.trim(),
      image: $('pin-image').value.trim() ? resolvePreviewAssetUrl($('pin-image').value.trim()) : '',
      tags: ($('pin-tags').value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      pinnedHome: $('pin-home').checked,
      date: $('pin-date').value.trim(),
    };
    host.innerHTML = '';
    host.appendChild(window.SiteApp.createPinCardElement(draftPin));
  }

  function selectPin(index) {
    showPinError('');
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
      $('pin-tags').value = '';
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
      $('pin-tags').value = Array.isArray(pin.tags) ? pin.tags.join(', ') : '';
      $('pin-home').checked = Boolean(pin.pinnedHome);
      $('btn-delete-pin').hidden = false;
    }

    updatePinImageThumb();
    renderPinList();
    renderPinLivePreview();
  }

  async function persistPins(nextPins, nextSelectedIndex, toastMsg) {
    const saved = await apiRequest('/api/pins', {
      method: 'PUT',
      body: nextPins,
    });
    state.pins = saved;
    const idx = Math.min(nextSelectedIndex, state.pins.length - 1);
    selectPin(idx);
    if (toastMsg) showToast(toastMsg, 'success');
    refreshGitHubStatus({ silent: true });
  }

  async function reorderPin(fromIdx, toIdx) {
    if (toIdx < 0 || toIdx >= state.pins.length) return;
    const copy = state.pins.slice();
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    let nextActive = state.currentPinIndex;
    if (state.currentPinIndex === fromIdx) nextActive = toIdx;
    else if (state.currentPinIndex === toIdx) nextActive = fromIdx;
    try {
      await persistPins(copy, nextActive, 'Pin order updated.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function saveCurrentPin(event) {
    if (event) event.preventDefault();
    showPinError('');

    const titleInput = $('pin-title');
    const urlInput = $('pin-url');
    const title = titleInput.value.trim();
    const urlVal = urlInput.value.trim();

    if (!title) {
      validationHelper.markInvalid(titleInput);
      showPinError('Pin title is required.');
      titleInput.focus();
      return;
    }
    if (urlVal && !/^https?:\/\/\S+/i.test(urlVal)) {
      validationHelper.markInvalid(urlInput);
      showPinError('Pin URL must start with http:// or https://.');
      urlInput.focus();
      return;
    }

    const existing = state.currentPinIndex >= 0 ? state.pins[state.currentPinIndex] : null;
    const newId = existing ? existing.id : `pin-${Date.now()}`;
    const pinObj = {
      id: newId,
      type: getSelectedPinType(),
      title,
      body: $('pin-body').value.trim(),
      url: urlVal,
      source: $('pin-source').value.trim(),
      image: $('pin-image').value.trim(),
      tags: ($('pin-tags').value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      pinnedHome: $('pin-home').checked,
      date: $('pin-date').value.trim(),
    };

    const nextPins = state.pins.slice();
    let targetIdx = state.currentPinIndex;
    if (targetIdx >= 0) {
      nextPins[targetIdx] = pinObj;
    } else {
      nextPins.unshift(pinObj);
      targetIdx = 0;
    }

    const saveBtn = $('btn-save-pin');
    saveBtn.disabled = true;
    try {
      await persistPins(nextPins, targetIdx, `Saved pin "${pinObj.title}".`);
    } catch (err) {
      showPinError(err.message);
      showToast(err.message, 'error');
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function deleteCurrentPin() {
    if (state.currentPinIndex < 0) return;
    const pin = state.pins[state.currentPinIndex];
    const confirmed = await confirmDialog({
      title: 'Delete Pin?',
      message: `Remove "${pin.title}" from data/pins.json?`,
      confirmLabel: 'Delete Pin',
    });
    if (!confirmed) return;

    const nextPins = state.pins.slice();
    nextPins.splice(state.currentPinIndex, 1);
    try {
      await persistPins(nextPins, nextPins.length ? Math.max(0, state.currentPinIndex - 1) : -1, `Deleted pin "${pin.title}".`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadPins() {
    state.pins = await apiRequest('/api/pins');
    selectPin(state.pins.length > 0 ? 0 : -1);
  }

  /* ========================================================================
     TAB 3: PROFILE & PROJECTS (data/site.json)
     ======================================================================== */
  function showSiteError(msg) {
    const banner = $('site-error-banner');
    if (!banner) return;
    if (!msg) {
      banner.hidden = true;
      banner.textContent = '';
    } else {
      banner.hidden = false;
      banner.textContent = msg;
    }
  }

  function updateAvatarPreview() {
    const raw = ($('site-avatar').value || '').trim() || 'assets/avatar.svg';
    $('site-avatar-preview').src = resolvePreviewAssetUrl(raw);
  }

  function renderBioPreview() {
    const host = $('bio-live-preview');
    if (!host) return;
    const paras = Array.from($('bio-rows').querySelectorAll('textarea'))
      .map((t) => t.value.trim())
      .filter(Boolean);
    if (paras.length === 0) {
      host.innerHTML = '<p style="color: var(--text-faint);">No bio paragraphs yet.</p>';
      return;
    }
    host.innerHTML = paras.map((p) => `<p>${window.SiteApp.renderBioParagraph(p)}</p>`).join('');
  }

  function createRowControls(index, total, onMove, onRemove) {
    const wrap = document.createElement('div');
    wrap.className = 'dyn-row__controls';

    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'reorder-btn';
    up.textContent = '↑';
    up.title = 'Move up';
    up.disabled = index === 0;
    up.addEventListener('click', () => onMove(index, index - 1));

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'reorder-btn';
    down.textContent = '↓';
    down.title = 'Move down';
    down.disabled = index === total - 1;
    down.addEventListener('click', () => onMove(index, index + 1));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn--danger btn--xs';
    del.textContent = 'Remove';
    del.addEventListener('click', () => onRemove(index));

    wrap.appendChild(up);
    wrap.appendChild(down);
    wrap.appendChild(del);
    return wrap;
  }

  function renderBioRows() {
    const container = $('bio-rows');
    const items = state.site.bio || [];
    container.innerHTML = '';

    items.forEach((text, idx) => {
      const row = document.createElement('div');
      row.className = 'dyn-row';

      const head = document.createElement('div');
      head.className = 'dyn-row__head';
      const label = document.createElement('label');
      label.className = 'dyn-row__idx';
      label.htmlFor = `bio-para-${idx}`;
      label.textContent = `Paragraph ${idx + 1}`;
      head.appendChild(label);
      head.appendChild(
        createRowControls(
          idx,
          items.length,
          (from, to) => {
            const [m] = state.site.bio.splice(from, 1);
            state.site.bio.splice(to, 0, m);
            renderBioRows();
          },
          (rm) => {
            state.site.bio.splice(rm, 1);
            renderBioRows();
          }
        )
      );

      const ta = document.createElement('textarea');
      ta.id = `bio-para-${idx}`;
      ta.name = `bio_${idx}`;
      ta.className = 'textarea';
      ta.rows = 2;
      ta.value = text;
      ta.addEventListener('input', () => {
        state.site.bio[idx] = ta.value;
        renderBioPreview();
      });

      row.appendChild(head);
      row.appendChild(ta);
      container.appendChild(row);
    });

    renderBioPreview();
  }

  function renderSocialRows() {
    const container = $('social-rows');
    const items = state.site.socials || [];
    container.innerHTML = '';

    items.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'dyn-row';

      const head = document.createElement('div');
      head.className = 'dyn-row__head';
      const idxEl = document.createElement('span');
      idxEl.className = 'dyn-row__idx';
      idxEl.textContent = `Link ${idx + 1}`;
      head.appendChild(idxEl);
      head.appendChild(
        createRowControls(
          idx,
          items.length,
          (from, to) => {
            const [m] = state.site.socials.splice(from, 1);
            state.site.socials.splice(to, 0, m);
            renderSocialRows();
          },
          (rm) => {
            state.site.socials.splice(rm, 1);
            renderSocialRows();
          }
        )
      );

      const grid = document.createElement('div');
      grid.className = 'form-grid-2';

      const f1 = document.createElement('div');
      f1.className = 'field';
      const l1 = document.createElement('label');
      l1.htmlFor = `social-label-${idx}`;
      l1.textContent = 'Label';
      const i1 = document.createElement('input');
      i1.type = 'text';
      i1.id = `social-label-${idx}`;
      i1.className = 'input input--sm';
      i1.value = item.label || '';
      i1.placeholder = 'GitHub';
      i1.addEventListener('input', () => {
        state.site.socials[idx].label = i1.value;
      });
      f1.appendChild(l1);
      f1.appendChild(i1);

      const f2 = document.createElement('div');
      f2.className = 'field';
      const l2 = document.createElement('label');
      l2.htmlFor = `social-url-${idx}`;
      l2.textContent = 'URL';
      const i2 = document.createElement('input');
      i2.type = 'url';
      i2.id = `social-url-${idx}`;
      i2.className = 'input input--sm mono-input';
      i2.value = item.url || '';
      i2.placeholder = 'https://github.com/...';
      i2.autocorrect = 'off';
      i2.autocapitalize = 'none';
      i2.spellcheck = false;
      i2.addEventListener('input', () => {
        state.site.socials[idx].url = i2.value;
      });
      f2.appendChild(l2);
      f2.appendChild(i2);

      grid.appendChild(f1);
      grid.appendChild(f2);

      row.appendChild(head);
      row.appendChild(grid);
      container.appendChild(row);
    });
  }

  function renderProjectRows() {
    const container = $('project-rows');
    const items = state.site.projects || [];
    container.innerHTML = '';

    items.forEach((proj, idx) => {
      const row = document.createElement('div');
      row.className = 'dyn-row';

      const head = document.createElement('div');
      head.className = 'dyn-row__head';
      const idxEl = document.createElement('span');
      idxEl.className = 'dyn-row__idx';
      idxEl.textContent = `Project ${idx + 1}`;
      head.appendChild(idxEl);
      head.appendChild(
        createRowControls(
          idx,
          items.length,
          (from, to) => {
            const [m] = state.site.projects.splice(from, 1);
            state.site.projects.splice(to, 0, m);
            renderProjectRows();
          },
          (rm) => {
            state.site.projects.splice(rm, 1);
            renderProjectRows();
          }
        )
      );

      const gridTop = document.createElement('div');
      gridTop.className = 'form-grid-2';

      const fName = document.createElement('div');
      fName.className = 'field';
      const lName = document.createElement('label');
      lName.htmlFor = `proj-name-${idx}`;
      lName.textContent = 'Project Name';
      const iName = document.createElement('input');
      iName.type = 'text';
      iName.id = `proj-name-${idx}`;
      iName.className = 'input input--sm';
      iName.value = proj.name || '';
      iName.addEventListener('input', () => {
        state.site.projects[idx].name = iName.value;
      });
      fName.appendChild(lName);
      fName.appendChild(iName);

      const fYear = document.createElement('div');
      fYear.className = 'field';
      const lYear = document.createElement('label');
      lYear.htmlFor = `proj-year-${idx}`;
      lYear.textContent = 'Year';
      const iYear = document.createElement('input');
      iYear.type = 'text';
      iYear.id = `proj-year-${idx}`;
      iYear.className = 'input input--sm mono-input';
      iYear.value = proj.year || '';
      iYear.placeholder = '2026';
      iYear.addEventListener('input', () => {
        state.site.projects[idx].year = iYear.value;
      });
      fYear.appendChild(lYear);
      fYear.appendChild(iYear);

      gridTop.appendChild(fName);
      gridTop.appendChild(fYear);

      const fUrl = document.createElement('div');
      fUrl.className = 'field';
      const lUrl = document.createElement('label');
      lUrl.htmlFor = `proj-url-${idx}`;
      lUrl.textContent = 'URL';
      const iUrl = document.createElement('input');
      iUrl.type = 'url';
      iUrl.id = `proj-url-${idx}`;
      iUrl.className = 'input input--sm mono-input';
      iUrl.value = proj.url || '';
      iUrl.placeholder = 'https://github.com/...';
      iUrl.autocorrect = 'off';
      iUrl.autocapitalize = 'none';
      iUrl.spellcheck = false;
      iUrl.addEventListener('input', () => {
        state.site.projects[idx].url = iUrl.value;
      });
      fUrl.appendChild(lUrl);
      fUrl.appendChild(iUrl);

      const fDesc = document.createElement('div');
      fDesc.className = 'field';
      const lDesc = document.createElement('label');
      lDesc.htmlFor = `proj-desc-${idx}`;
      lDesc.textContent = 'Description';
      const iDesc = document.createElement('input');
      iDesc.type = 'text';
      iDesc.id = `proj-desc-${idx}`;
      iDesc.className = 'input input--sm';
      iDesc.value = proj.description || '';
      iDesc.addEventListener('input', () => {
        state.site.projects[idx].description = iDesc.value;
      });
      fDesc.appendChild(lDesc);
      fDesc.appendChild(iDesc);

      row.appendChild(head);
      row.appendChild(gridTop);
      row.appendChild(fUrl);
      row.appendChild(fDesc);
      container.appendChild(row);
    });
  }

  function populateSiteForm(site) {
    state.site = {
      siteTitle: site.siteTitle || '',
      name: site.name || '',
      subtitle: site.subtitle || '',
      avatar: site.avatar || 'assets/avatar.svg',
      footerNote: site.footerNote || '',
      github: Object.assign(
        { owner: '', repo: '', branch: 'main', essaysPath: 'essays' },
        site.github || {}
      ),
      bio: Array.isArray(site.bio) ? site.bio.slice() : [],
      socials: Array.isArray(site.socials) ? site.socials.map((s) => ({ ...s })) : [],
      projects: Array.isArray(site.projects) ? site.projects.map((p) => ({ ...p })) : [],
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

    updateAvatarPreview();
    renderBioRows();
    renderSocialRows();
    renderProjectRows();
  }

  async function saveSiteConfig(event) {
    if (event) event.preventDefault();
    showSiteError('');

    const titleEl = $('site-title');
    const nameEl = $('site-name');
    if (!titleEl.value.trim()) {
      validationHelper.markInvalid(titleEl);
      showSiteError('Site title is required.');
      titleEl.focus();
      return;
    }
    if (!nameEl.value.trim()) {
      validationHelper.markInvalid(nameEl);
      showSiteError('Display name is required.');
      nameEl.focus();
      return;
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
      },
      bio: state.site.bio.map((p) => p.trim()).filter(Boolean),
      socials: state.site.socials
        .map((s) => ({ label: (s.label || '').trim(), url: (s.url || '').trim() }))
        .filter((s) => s.label && s.url),
      projects: state.site.projects
        .map((p) => ({
          name: (p.name || '').trim(),
          description: (p.description || '').trim(),
          url: (p.url || '').trim(),
          year: (p.year || '').trim(),
        }))
        .filter((p) => p.name),
    };

    const btn = $('btn-save-site');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const saved = await apiRequest('/api/site', {
        method: 'PUT',
        body: payload,
      });
      populateSiteForm(saved);
      showToast('Saved Profile & Projects to data/site.json.', 'success');
      refreshGitHubStatus({ silent: true });
    } catch (err) {
      showSiteError(err.message);
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Profile & Projects';
    }
  }

  async function loadSiteConfig() {
    const site = await apiRequest('/api/site');
    populateSiteForm(site);
  }

  /* ========================================================================
     TAB 4: GITHUB & DEPLOY
     ======================================================================== */
  function renderGitHubDashboard(data) {
    if (!data) return;
    state.githubStatus = data;

    const git = data.git || {};
    const gh = data.github || {};
    const pages = data.pages || {};
    const run = data.latestRun || null;

    $('topbar-repo-label').textContent = `${gh.fullName || 'local'} · ${git.branch || 'main'}`;
    $('gh-branch-pill').textContent = git.branch || 'main';

    const changeCount = Array.isArray(git.changes) ? git.changes.length : 0;
    const badge = $('badge-git-changes');
    if (changeCount > 0) {
      badge.textContent = String(changeCount);
      badge.hidden = false;
      setTopbarStatus(`${changeCount} uncommitted change${changeCount === 1 ? '' : 's'}`, 'warn');
    } else {
      badge.hidden = true;
      setTopbarStatus(gh.authenticated ? `Synced · ${gh.account}` : 'Clean working tree', 'ok');
    }

    $('dash-gh-account').textContent = gh.authenticated ? `@${gh.account}` : 'Not signed in';
    $('dash-git-email').textContent = git.userEmail || 'git user.email not set';

    $('dash-gh-repo').textContent = gh.fullName || '—';
    $('dash-gh-branch').textContent = `Branch: ${git.branch || 'main'}`;

    const pagesUrlEl = $('dash-pages-url');
    pagesUrlEl.innerHTML = '';
    if (pages.htmlUrl) {
      const a = document.createElement('a');
      a.href = window.ObsidianMarkdown.sanitizeUrl(pages.htmlUrl);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = pages.htmlUrl.replace(/^https?:\/\//, '');
      pagesUrlEl.appendChild(a);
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
    runEl.innerHTML = '';
    if (run) {
      const statusLabel = run.conclusion || run.status || 'unknown';
      if (run.url) {
        const a = document.createElement('a');
        a.href = window.ObsidianMarkdown.sanitizeUrl(run.url);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `${statusLabel} (${run.headSha || 'run'}) ↗`;
        runEl.appendChild(a);
      } else {
        runEl.textContent = statusLabel;
      }
      runMeta.textContent = run.createdAt
        ? `${window.SiteApp.formatTimestamp(run.createdAt)}`
        : run.displayTitle || '—';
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
    list.innerHTML = '';
    if (changeCount === 0) {
      const div = document.createElement('div');
      div.className = 'empty-hint';
      div.textContent = 'Working tree is clean — all local edits are committed.';
      list.appendChild(div);
    } else {
      for (const ch of git.changes) {
        const row = document.createElement('div');
        row.className = 'change-row';
        const code = document.createElement('span');
        code.className = 'change-code';
        if (ch.status.includes('A') || ch.status === '??') code.classList.add('change-code--added');
        if (ch.status.includes('D')) code.classList.add('change-code--deleted');
        code.textContent = ch.status;

        const pathSpan = document.createElement('span');
        pathSpan.className = 'change-path';
        pathSpan.textContent = ch.path;

        row.appendChild(code);
        row.appendChild(pathSpan);
        list.appendChild(row);
      }
    }
  }

  async function refreshGitHubStatus(opts) {
    const silent = Boolean(opts && opts.silent);
    const btn = $('btn-gh-refresh');
    if (btn && !silent) btn.disabled = true;
    try {
      const data = await apiRequest('/api/github/status');
      renderGitHubDashboard(data);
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
      appendConsole('Rebuild Essays Index', [res.stdout, res.stderr].filter(Boolean).join('\n'));
      showToast(`Rebuilt essays/index.json (${res.essayCount} published essays).`, 'success');
      await loadEssays(state.currentEssaySlug);
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      appendConsole('Rebuild Essays Index FAILED', err.message);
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
      appendConsole(
        `git pull --rebase origin ${res.branch}`,
        [res.output, res.indexOutput].filter(Boolean).join('\n')
      );
      showToast('Pulled latest changes from GitHub.', 'success');
      await Promise.all([loadEssays(state.currentEssaySlug), loadPins(), loadSiteConfig()]);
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
    deployBtn.disabled = true;
    topBtn.disabled = true;
    const origDeployLabel = deployBtn.textContent;
    deployBtn.textContent = 'Publishing…';
    setTopbarStatus('Publishing to GitHub…', 'warn');

    const msgInput = $('commit-message');
    const message = (msgInput && msgInput.value.trim()) || 'Update site content via Website 1.0 Studio';

    try {
      const res = await apiRequest('/api/github/publish', {
        method: 'POST',
        body: { message },
      });
      appendConsole(
        `Publish (${res.commitHash || 'HEAD'} → origin/${res.branch || 'main'})`,
        res.output || 'Published successfully.'
      );
      if (msgInput) msgInput.value = '';
      showToast(
        res.committed
          ? `Committed (${res.commitHash}) & pushed to GitHub Pages!`
          : 'Pushed to GitHub Pages!',
        'success'
      );
      await loadEssays(state.currentEssaySlug);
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
    // Left rail navigation
    document.querySelectorAll('.rail-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Topbar Publish quick button
    $('topbar-publish-btn').addEventListener('click', () => {
      switchTab('github');
      handlePublishDeploy();
    });

    // Essays events
    $('btn-new-essay').addEventListener('click', startNewEssay);
    $('essay-search').addEventListener('input', renderEssayList);
    $('essay-form').addEventListener('submit', saveCurrentEssay);
    $('btn-delete-essay').addEventListener('click', deleteCurrentEssay);

    ['essay-title', 'essay-date', 'essay-tags', 'essay-summary', 'essay-custom-slug', 'essay-body'].forEach(
      (id) => {
        $(id).addEventListener('input', () => {
          setEssayDirty(true);
          renderEssayPreview();
        });
      }
    );
    $('essay-draft').addEventListener('change', () => setEssayDirty(true));

    // Tab indentation in markdown textarea
    $('essay-body').addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const ta = e.target;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.setRangeText('  ', start, end, 'end');
        setEssayDirty(true);
        renderEssayPreview();
      }
    });

    // Formatting toolbar buttons
    document.querySelectorAll('[data-md-action]').forEach((btn) => {
      btn.addEventListener('click', () => insertMarkdownSnippet(btn.dataset.mdAction));
    });

    // View mode toggle (Split / Write / Preview)
    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.viewMode;
        state.essayViewMode = mode;
        $('essay-workbench').dataset.mode = mode;
        document.querySelectorAll('[data-view-mode]').forEach((b) => {
          b.setAttribute('aria-pressed', b.dataset.viewMode === mode ? 'true' : 'false');
        });
      });
    });

    // Essay image upload
    $('btn-essay-upload-img').addEventListener('click', () => $('essay-image-file').click());
    $('essay-image-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const uploadedPath = await uploadImageFile(file);
        const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
        const ta = $('essay-body');
        const snippet = `![${alt}](${uploadedPath})`;
        const start = ta.selectionStart;
        ta.setRangeText(snippet, start, ta.selectionEnd, 'end');
        ta.focus();
        setEssayDirty(true);
        renderEssayPreview();
        showToast(`Uploaded ${uploadedPath}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Pinboard events
    $('btn-new-pin').addEventListener('click', () => {
      selectPin(-1);
      $('pin-title').focus();
    });
    $('pin-form').addEventListener('submit', saveCurrentPin);
    $('btn-delete-pin').addEventListener('click', deleteCurrentPin);

    document.querySelectorAll('input[name="pinType"]').forEach((r) => {
      r.addEventListener('change', renderPinLivePreview);
    });
    ['pin-title', 'pin-date', 'pin-body', 'pin-url', 'pin-source', 'pin-tags'].forEach((id) => {
      $(id).addEventListener('input', renderPinLivePreview);
    });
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

    // Profile & Projects events
    $('site-form').addEventListener('submit', saveSiteConfig);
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
        showToast(`Uploaded avatar to ${uploadedPath}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    $('btn-add-bio').addEventListener('click', () => {
      state.site.bio.push('');
      renderBioRows();
    });
    $('btn-add-social').addEventListener('click', () => {
      state.site.socials.push({ label: '', url: '' });
      renderSocialRows();
    });
    $('btn-add-project').addEventListener('click', () => {
      state.site.projects.push({ name: '', description: '', url: '', year: String(new Date().getFullYear()) });
      renderProjectRows();
    });

    // GitHub & Deploy events
    $('publish-form').addEventListener('submit', handlePublishDeploy);
    $('btn-gh-pull').addEventListener('click', handleGitPull);
    $('btn-rebuild-index').addEventListener('click', handleRebuildIndex);
    $('btn-gh-refresh').addEventListener('click', () => refreshGitHubStatus());
    $('btn-clear-console').addEventListener('click', () => {
      $('git-console').textContent = '';
    });

    // Global Ctrl/Cmd+S shortcut saves the currently active tab
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state.activeTab === 'essays') saveCurrentEssay();
        else if (state.activeTab === 'pinboard') saveCurrentPin();
        else if (state.activeTab === 'profile') saveSiteConfig();
      }
    });

    // Warn before closing tab with unsaved essay changes
    window.addEventListener('beforeunload', (e) => {
      if (state.essayDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function init() {
    validationHelper = setupAccessibleValidation();
    confirmDialog = setupConfirmDialog();
    wireEvents();

    try {
      const health = await apiRequest('/api/health');
      if (!health.ok) throw new Error('Studio backend health check failed.');
      await Promise.all([loadEssays(), loadPins(), loadSiteConfig()]);
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      setTopbarStatus('Backend unreachable', 'error');
      showToast(`Failed to connect to Studio backend: ${err.message}`, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
