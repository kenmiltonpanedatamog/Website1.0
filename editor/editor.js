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
    projects: [],
    currentProjectSlug: null, // null => creating new project
    projectDirty: false,
    projectViewMode: 'split',
    pins: [],
    currentPinIndex: -1, // -1 => creating new pin
    site: null,
    siteDirty: false,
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

  function formatDisplayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
      return `${u.host}${path}`;
    } catch {
      return rawUrl;
    }
  }

  function getAllWikiTargets() {
    return [
      ...state.essays.map((e) => ({ ...e, _kind: 'essay' })),
      ...state.projects.map((p) => ({ ...p, _kind: 'project' })),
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
     Shared Markdown Toolbar Snippet Insertion & Preview Wikilink Wiring
     ======================================================================== */
  function insertMarkdownSnippet(textarea, action, onChanged) {
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = textarea.value.slice(start, end);
    let replacement = '';
    let cursorOffsetStart = 0;
    let cursorOffsetEnd = 0;

    switch (action) {
      case 'h2': {
        const heading = selected || 'Side-Margin Heading';
        const prefix = start > 0 && !textarea.value.slice(0, start).endsWith('\n\n') ? '\n\n' : '';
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
        const prefix = start > 0 && !textarea.value.slice(0, start).endsWith('\n\n') ? '\n\n' : '';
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
        const existingMatches = textarea.value.match(/\[\^(\d+)\]/g) || [];
        const nextNum = existingMatches.length + 1;
        const ref = `[^${nextNum}]`;
        const before = textarea.value.slice(0, start);
        const after = textarea.value.slice(end);
        const footnoteDef = `\n\n[^${nextNum}]: Footnote explanation here.`;
        textarea.value = `${before}${selected}${ref}${after.trimEnd()}${footnoteDef}\n`;
        const pos = before.length + selected.length + ref.length;
        textarea.focus();
        textarea.setSelectionRange(pos, pos);
        onChanged();
        return;
      }
      default:
        return;
    }

    textarea.setRangeText(replacement, start, end, 'select');
    textarea.focus();
    textarea.setSelectionRange(start + cursorOffsetStart, start + cursorOffsetEnd);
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
        if (href.startsWith('#wiki-project:')) {
          const slug = decodeURIComponent(href.slice('#wiki-project:'.length));
          switchTab('projects');
          openProject(slug);
        } else if (href.startsWith('#wiki-essay:')) {
          const slug = decodeURIComponent(href.slice('#wiki-essay:'.length));
          switchTab('essays');
          openEssay(slug);
        }
      });
    });

    window.ObsidianMarkdown.wireCopyButtons(grid);
  }

  /* ========================================================================
     TAB 1: ESSAYS (No Tags)
     ======================================================================== */
  function setEssayDirty(isDirty) {
    state.essayDirty = Boolean(isDirty);
    const badge = $('essay-dirty-badge');
    if (badge) badge.hidden = !state.essayDirty;
  }

  function showEssayError(msg) {
    const banner = $('essay-error-banner');
    if (!banner) return;
    banner.hidden = !msg;
    banner.textContent = msg || '';
  }

  function renderEssayList() {
    const list = $('essay-list');
    const query = ($('essay-search').value || '').trim().toLowerCase();
    $('count-essays').textContent = String(state.essays.length);

    const filtered = state.essays.filter((e) => {
      if (!query) return true;
      const hay = `${e.title} ${e.slug} ${e.date}`.toLowerCase();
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
    const body = $('essay-body').value || '';

    const rendered = window.ObsidianMarkdown.render(body, {
      essays: getAllWikiTargets(),
      resolveWikiHref: (match) =>
        match._kind === 'project'
          ? `#wiki-project:${encodeURIComponent(match.slug)}`
          : `#wiki-essay:${encodeURIComponent(match.slug)}`,
    });

    const words = rendered.wordCount || 0;
    const mins = Math.max(1, Math.round(words / 220));
    $('essay-word-count').textContent = `${words} word${words === 1 ? '' : 's'} · ${mins} min`;

    const esc = window.ObsidianMarkdown.escapeHtml;
    const lastEditedText = $('essay-last-edited').textContent || '—';

    const headerHtml =
      `<header class="split-grid__aside essay-header">` +
        `<h1>${esc(title)}</h1>` +
        `<dl class="essay-meta">` +
          `<div class="essay-meta__group"><dt>Date</dt><dd>${esc(dateVal ? window.SiteApp.formatDateDot(dateVal) : 'YYYY-MM-DD')}</dd></div>` +
          `<div class="essay-meta__group"><dt>Last edited</dt><dd>${esc(lastEditedText)}</dd></div>` +
          `<div class="essay-meta__group"><dt>Length</dt><dd>${words} words · ${mins} min read</dd></div>` +
        `</dl>` +
      `</header>`;

    const bodyHtml =
      rendered.html ||
      '<p style="color: var(--text-faint);">Start writing in Markdown on the left. Any <code>## Heading</code> automatically aligns in the left side-margin rail.</p>';

    grid.innerHTML = headerHtml + bodyHtml;
    wirePreviewDom(grid);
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
            summary,
            draft,
            body,
            newSlug: customSlug && customSlug !== state.currentEssaySlug ? customSlug : undefined,
          },
        });
        showToast(`Saved "${saved.title}" and refreshed essays/index.json.`, 'success');
      }

      await loadEssays(saved.slug);
      renderProjectPreview();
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
      renderProjectPreview();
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
     TAB 2: PROJECTS (Dedicated Markdown Studio + Project Link, No Tags)
     ======================================================================== */
  function setProjectDirty(isDirty) {
    state.projectDirty = Boolean(isDirty);
    const badge = $('project-dirty-badge');
    if (badge) badge.hidden = !state.projectDirty;
  }

  function showProjectError(msg) {
    const banner = $('project-error-banner');
    if (!banner) return;
    banner.hidden = !msg;
    banner.textContent = msg || '';
  }

  function renderProjectList() {
    const list = $('project-list');
    const query = ($('project-search').value || '').trim().toLowerCase();
    $('count-projects').textContent = String(state.projects.length);

    const filtered = state.projects.filter((p) => {
      if (!query) return true;
      const hay = `${p.title} ${p.slug} ${p.date} ${p.link || ''}`.toLowerCase();
      return hay.includes(query);
    });

    list.innerHTML = '';
    if (filtered.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-hint';
      li.style.padding = '0.75rem';
      li.textContent = query ? 'No projects match your search.' : 'No projects yet. Click "+ New Project".';
      list.appendChild(li);
      return;
    }

    for (const proj of filtered) {
      const li = document.createElement('li');
      li.className = `list-item${proj.slug === state.currentProjectSlug ? ' list-item--active' : ''}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-item__btn';

      const top = document.createElement('div');
      top.className = 'list-item__top';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'list-item__title';
      titleSpan.textContent = proj.title || proj.slug;
      top.appendChild(titleSpan);

      if (proj.draft) {
        const draftBadge = document.createElement('span');
        draftBadge.className = 'mini-badge mini-badge--warn';
        draftBadge.textContent = 'Draft';
        top.appendChild(draftBadge);
      }

      const meta = document.createElement('div');
      meta.className = 'list-item__meta';
      const dateSpan = document.createElement('span');
      dateSpan.textContent = proj.date || 'no date';
      meta.appendChild(dateSpan);

      const gitSpan = document.createElement('span');
      if (proj.lastEditedSource === 'git') {
        gitSpan.textContent = `git · ${window.SiteApp.formatTimestamp(proj.lastEdited)}`;
      } else {
        gitSpan.textContent = 'local edit';
      }
      meta.appendChild(gitSpan);

      btn.appendChild(top);
      btn.appendChild(meta);
      btn.addEventListener('click', () => openProject(proj.slug));
      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  function populateProjectForm(project) {
    showProjectError('');
    if (validationHelper) validationHelper.clearFormErrors($('project-form'));

    if (!project) {
      state.currentProjectSlug = null;
      $('project-form-heading').textContent = 'New Project';
      $('project-slug-badge').textContent = 'new file';
      $('project-title').value = '';
      $('project-date').value = todayIso();
      $('project-link').value = '';
      $('project-summary').value = '';
      $('project-draft').checked = false;
      $('project-custom-slug').value = '';
      $('project-body').value = '';
      $('project-last-edited').textContent = 'Not yet saved or committed to GitHub';
      $('project-last-commit').hidden = true;
      $('btn-delete-project').hidden = true;
    } else {
      state.currentProjectSlug = project.slug;
      $('project-form-heading').textContent = 'Edit Project';
      $('project-slug-badge').textContent = `${project.slug}.md`;
      $('project-title').value = project.title || '';
      $('project-date').value = project.date || '';
      $('project-link').value = project.link || '';
      $('project-summary').value = project.summary || '';
      $('project-draft').checked = Boolean(project.draft);
      $('project-custom-slug').value = project.slug || '';
      $('project-body').value = project.body || '';
      $('btn-delete-project').hidden = false;

      if (project.lastEditedSource === 'git' && project.lastEdited) {
        $('project-last-edited').textContent = `${window.SiteApp.formatTimestamp(project.lastEdited)} (Git commit)`;
        if (project.lastCommit) {
          $('project-last-commit').textContent = project.lastCommit;
          $('project-last-commit').hidden = false;
        } else {
          $('project-last-commit').hidden = true;
        }
      } else if (project.lastEdited) {
        $('project-last-edited').textContent = `${window.SiteApp.formatTimestamp(project.lastEdited)} (local file — commit to sync GitHub timestamp)`;
        $('project-last-commit').hidden = true;
      } else {
        $('project-last-edited').textContent = 'Not yet committed';
        $('project-last-commit').hidden = true;
      }
    }

    setProjectDirty(false);
    renderProjectList();
    renderProjectPreview();
  }

  async function openProject(slug) {
    if (state.projectDirty) {
      const ok = await confirmDialog({
        title: 'Discard unsaved project changes?',
        message: 'You have unsaved edits in the current project. Switch anyway?',
        confirmLabel: 'Discard & Switch',
      });
      if (!ok) return;
    }
    try {
      const project = await apiRequest(`/api/projects/${encodeURIComponent(slug)}`);
      populateProjectForm(project);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function startNewProject() {
    if (state.projectDirty) {
      const ok = await confirmDialog({
        title: 'Discard unsaved project changes?',
        message: 'You have unsaved edits in the current project. Start a new project anyway?',
        confirmLabel: 'Discard',
      });
      if (!ok) return;
    }
    populateProjectForm(null);
    $('project-title').focus();
  }

  function renderProjectPreview() {
    const grid = $('project-preview-grid');
    if (!grid) return;

    const title = ($('project-title').value || '').trim() || 'Untitled Project';
    const dateVal = ($('project-date').value || '').trim();
    const linkVal = ($('project-link').value || '').trim();
    const body = $('project-body').value || '';

    const rendered = window.ObsidianMarkdown.render(body, {
      essays: getAllWikiTargets(),
      resolveWikiHref: (match) =>
        match._kind === 'project'
          ? `#wiki-project:${encodeURIComponent(match.slug)}`
          : `#wiki-essay:${encodeURIComponent(match.slug)}`,
    });

    const words = rendered.wordCount || 0;
    const mins = Math.max(1, Math.round(words / 220));
    $('project-word-count').textContent = `${words} word${words === 1 ? '' : 's'} · ${mins} min`;

    const esc = window.ObsidianMarkdown.escapeHtml;
    const lastEditedText = $('project-last-edited').textContent || '—';

    let linkGroupHtml = '';
    if (linkVal) {
      const safeUrl = window.ObsidianMarkdown.sanitizeUrl(linkVal);
      const isExt = /^https?:\/\//i.test(safeUrl);
      const extAttrs = isExt ? ' target="_blank" rel="noopener noreferrer"' : '';
      linkGroupHtml =
        `<div class="essay-meta__group">` +
          `<dt>Project link</dt>` +
          `<dd><a class="project-meta-link" href="${esc(safeUrl)}"${extAttrs}>${window.SiteApp.LINK_ICON_SVG}<span>${esc(formatDisplayUrl(linkVal))}</span></a></dd>` +
        `</div>`;
    }

    const headerHtml =
      `<header class="split-grid__aside essay-header">` +
        `<h1>${esc(title)}</h1>` +
        `<dl class="essay-meta">` +
          `<div class="essay-meta__group"><dt>Date</dt><dd>${esc(dateVal ? window.SiteApp.formatDateDot(dateVal) : 'YYYY-MM-DD')}</dd></div>` +
          `<div class="essay-meta__group"><dt>Last edited</dt><dd>${esc(lastEditedText)}</dd></div>` +
          linkGroupHtml +
          `<div class="essay-meta__group"><dt>Length</dt><dd>${words} words · ${mins} min read</dd></div>` +
        `</dl>` +
      `</header>`;

    const bodyHtml =
      rendered.html ||
      '<p style="color: var(--text-faint);">Write your project write-up on the left. Any <code>## Heading</code> aligns in the left side-margin rail, and <code>[[Wikilinks]]</code> resolve across both essays and projects.</p>';

    grid.innerHTML = headerHtml + bodyHtml;
    wirePreviewDom(grid);
  }

  async function saveCurrentProject(event) {
    if (event) event.preventDefault();
    showProjectError('');

    const titleInput = $('project-title');
    const dateInput = $('project-date');
    const linkInput = $('project-link');
    const title = titleInput.value.trim();
    const dateStr = dateInput.value.trim();
    const linkVal = linkInput.value.trim();

    if (!title) {
      validationHelper.markInvalid(titleInput);
      showProjectError('Title is required before saving a project.');
      titleInput.focus();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      validationHelper.markInvalid(dateInput);
      showProjectError('A valid YYYY-MM-DD date is required before saving a project.');
      dateInput.focus();
      return;
    }
    if (linkVal && !/^https?:\/\/\S+/i.test(linkVal)) {
      validationHelper.markInvalid(linkInput);
      showProjectError('Project link must start with http:// or https://.');
      linkInput.focus();
      return;
    }

    const summary = $('project-summary').value.trim();
    const draft = $('project-draft').checked;
    const body = $('project-body').value;
    const customSlug = $('project-custom-slug').value.trim();

    const saveBtn = $('btn-save-project');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      let saved;
      if (!state.currentProjectSlug) {
        saved = await apiRequest('/api/projects', {
          method: 'POST',
          body: {
            title,
            date: dateStr,
            link: linkVal,
            summary,
            draft,
            body,
            slug: customSlug || undefined,
          },
        });
        showToast(`Created project "${saved.title}" and updated projects/index.json.`, 'success');
      } else {
        saved = await apiRequest(`/api/projects/${encodeURIComponent(state.currentProjectSlug)}`, {
          method: 'PUT',
          body: {
            title,
            date: dateStr,
            link: linkVal,
            summary,
            draft,
            body,
            newSlug: customSlug && customSlug !== state.currentProjectSlug ? customSlug : undefined,
          },
        });
        showToast(`Saved "${saved.title}" and refreshed projects/index.json.`, 'success');
      }

      await loadProjects(saved.slug);
      renderEssayPreview();
      refreshGitHubStatus({ silent: true });
    } catch (err) {
      showProjectError(err.message);
      showToast(err.message, 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Project';
    }
  }

  async function deleteCurrentProject() {
    if (!state.currentProjectSlug) return;
    const title = $('project-title').value.trim() || state.currentProjectSlug;
    const confirmed = await confirmDialog({
      title: 'Delete Project?',
      message: `Permanently delete "${title}" (${state.currentProjectSlug}.md) and rebuild projects/index.json?`,
      confirmLabel: 'Delete Project',
    });
    if (!confirmed) return;

    try {
      await apiRequest(`/api/projects/${encodeURIComponent(state.currentProjectSlug)}`, {
        method: 'DELETE',
      });
      showToast(`Deleted "${title}".`, 'warning');
      state.currentProjectSlug = null;
      setProjectDirty(false);
      await loadProjects();
      renderEssayPreview();
      refreshGitHubStatus({ silent: true });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadProjects(selectSlug) {
    state.projects = await apiRequest('/api/projects');
    const targetSlug = selectSlug || state.currentProjectSlug;
    if (targetSlug && state.projects.some((p) => p.slug === targetSlug)) {
      const full = await apiRequest(`/api/projects/${encodeURIComponent(targetSlug)}`);
      populateProjectForm(full);
    } else if (state.projects.length > 0 && !selectSlug) {
      const full = await apiRequest(`/api/projects/${encodeURIComponent(state.projects[0].slug)}`);
      populateProjectForm(full);
    } else {
      populateProjectForm(null);
    }
  }

  /* ========================================================================
     TAB 3: PINBOARD (Strictly note, link, image — No Tags)
     ======================================================================== */
  function showPinError(msg) {
    const banner = $('pin-error-banner');
    if (!banner) return;
    banner.hidden = !msg;
    banner.textContent = msg || '';
  }

  function getSelectedPinType() {
    const checked = document.querySelector('input[name="pinType"]:checked');
    const val = checked ? checked.value : 'note';
    return ['note', 'link', 'image'].includes(val) ? val : 'note';
  }

  function setSelectedPinType(type) {
    const valid = ['note', 'link', 'image'].includes(type) ? type : 'note';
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

      const safeType = ['note', 'link', 'image'].includes(pin.type) ? pin.type : 'note';
      const typeBadge = document.createElement('span');
      typeBadge.className = 'mini-badge mini-badge--accent';
      typeBadge.textContent = safeType;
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
     TAB 4: PROFILE & BIO (data/site.json — Bio Images + Universal Link Icon)
     ======================================================================== */
  function showSiteError(msg) {
    const banner = $('site-error-banner');
    if (!banner) return;
    banner.hidden = !msg;
    banner.textContent = msg || '';
  }

  function updateAvatarPreview() {
    const raw = ($('site-avatar').value || '').trim() || 'assets/avatar.svg';
    $('site-avatar-preview').src = resolvePreviewAssetUrl(raw);
  }

  function renderBioPreview() {
    const host = $('bio-live-preview');
    if (!host || !state.site) return;
    host.innerHTML = '';

    const inlineImages = [];
    const paras = (state.site.bio || []).map((p) => String(p || '').trim()).filter(Boolean);
    for (const para of paras) {
      const imgOnly = para.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imgOnly) {
        inlineImages.push({ alt: imgOnly[1], src: imgOnly[2], caption: imgOnly[1] });
        continue;
      }
      const p = document.createElement('p');
      p.innerHTML = window.SiteApp.renderBioParagraph(para);
      host.appendChild(p);
    }

    const galleryImages = [
      ...(Array.isArray(state.site.bioImages) ? state.site.bioImages.filter((i) => i && i.src && i.src.trim()) : []),
      ...inlineImages,
    ];

    if (galleryImages.length > 0) {
      const gallery = document.createElement('div');
      gallery.className = 'bio-gallery';
      gallery.setAttribute('aria-label', 'Bio images preview');
      for (const item of galleryImages) {
        const previewItem = {
          src: resolvePreviewAssetUrl(item.src),
          alt: item.alt || '',
          caption: item.caption || '',
        };
        gallery.appendChild(window.SiteApp.createBioImageFigure(previewItem));
      }
      host.appendChild(gallery);
    }

    if (host.children.length === 0) {
      host.innerHTML = '<p style="color: var(--text-faint);">No bio paragraphs or images yet.</p>';
    }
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
            state.siteDirty = true;
            renderBioRows();
          },
          (rm) => {
            state.site.bio.splice(rm, 1);
            state.siteDirty = true;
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

  function renderBioImageRows() {
    const container = $('bio-image-rows');
    const items = state.site.bioImages || [];
    container.innerHTML = '';

    if (items.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = 'No bio images added yet. Click "Upload Bio Image" to add photos or visuals.';
      container.appendChild(hint);
      renderBioPreview();
      return;
    }

    items.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'dyn-row';

      const head = document.createElement('div');
      head.className = 'dyn-row__head';
      const idxEl = document.createElement('span');
      idxEl.className = 'dyn-row__idx';
      idxEl.textContent = `Image ${idx + 1}`;
      head.appendChild(idxEl);
      head.appendChild(
        createRowControls(
          idx,
          items.length,
          (from, to) => {
            const [m] = state.site.bioImages.splice(from, 1);
            state.site.bioImages.splice(to, 0, m);
            state.siteDirty = true;
            renderBioImageRows();
          },
          (rm) => {
            state.site.bioImages.splice(rm, 1);
            state.siteDirty = true;
            renderBioImageRows();
          }
        )
      );

      const bodyGrid = document.createElement('div');
      bodyGrid.className = 'bio-img-row';

      const thumb = document.createElement('div');
      thumb.className = 'bio-img-thumb';
      if (item.src && item.src.trim()) {
        const img = document.createElement('img');
        img.src = resolvePreviewAssetUrl(item.src);
        img.alt = item.alt || `Bio image ${idx + 1}`;
        thumb.appendChild(img);
      } else {
        thumb.textContent = 'No image';
      }

      const fields = document.createElement('div');
      fields.className = 'bio-img-fields';

      const fSrc = document.createElement('div');
      fSrc.className = 'field';
      const lSrc = document.createElement('label');
      lSrc.htmlFor = `bio-img-src-${idx}`;
      lSrc.textContent = 'Image Path (src)';
      const iSrc = document.createElement('input');
      iSrc.type = 'text';
      iSrc.id = `bio-img-src-${idx}`;
      iSrc.className = 'input input--sm mono-input';
      iSrc.value = item.src || '';
      iSrc.placeholder = 'assets/uploads/...';
      iSrc.autocorrect = 'off';
      iSrc.autocapitalize = 'none';
      iSrc.spellcheck = false;
      iSrc.addEventListener('input', () => {
        state.site.bioImages[idx].src = iSrc.value;
        thumb.innerHTML = '';
        if (iSrc.value.trim()) {
          const img = document.createElement('img');
          img.src = resolvePreviewAssetUrl(iSrc.value);
          img.alt = state.site.bioImages[idx].alt || `Bio image ${idx + 1}`;
          thumb.appendChild(img);
        } else {
          thumb.textContent = 'No image';
        }
        renderBioPreview();
      });
      fSrc.appendChild(lSrc);
      fSrc.appendChild(iSrc);

      const subGrid = document.createElement('div');
      subGrid.className = 'form-grid-2';

      const fAlt = document.createElement('div');
      fAlt.className = 'field';
      const lAlt = document.createElement('label');
      lAlt.htmlFor = `bio-img-alt-${idx}`;
      lAlt.textContent = 'Alt Text';
      const iAlt = document.createElement('input');
      iAlt.type = 'text';
      iAlt.id = `bio-img-alt-${idx}`;
      iAlt.className = 'input input--sm';
      iAlt.value = item.alt || '';
      iAlt.placeholder = 'Accessible description of image';
      iAlt.addEventListener('input', () => {
        state.site.bioImages[idx].alt = iAlt.value;
        renderBioPreview();
      });
      fAlt.appendChild(lAlt);
      fAlt.appendChild(iAlt);

      const fCap = document.createElement('div');
      fCap.className = 'field';
      const lCap = document.createElement('label');
      lCap.htmlFor = `bio-img-cap-${idx}`;
      lCap.textContent = 'Caption (optional)';
      const iCap = document.createElement('input');
      iCap.type = 'text';
      iCap.id = `bio-img-cap-${idx}`;
      iCap.className = 'input input--sm';
      iCap.value = item.caption || '';
      iCap.placeholder = 'Optional short caption';
      iCap.addEventListener('input', () => {
        state.site.bioImages[idx].caption = iCap.value;
        renderBioPreview();
      });
      fCap.appendChild(lCap);
      fCap.appendChild(iCap);

      subGrid.appendChild(fAlt);
      subGrid.appendChild(fCap);

      fields.appendChild(fSrc);
      fields.appendChild(subGrid);

      bodyGrid.appendChild(thumb);
      bodyGrid.appendChild(fields);

      row.appendChild(head);
      row.appendChild(bodyGrid);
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
            state.siteDirty = true;
            renderSocialRows();
          },
          (rm) => {
            state.site.socials.splice(rm, 1);
            state.siteDirty = true;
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
        ? site.bioImages.map((img) => ({
            src: (img && img.src) || '',
            alt: (img && img.alt) || '',
            caption: (img && img.caption) || '',
          }))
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
    showSiteError('');

    const titleEl = $('site-title');
    const nameEl = $('site-name');
    if (!titleEl.value.trim()) {
      validationHelper.markInvalid(titleEl);
      showSiteError('Site title is required.');
      titleEl.focus();
      return false;
    }
    if (!nameEl.value.trim()) {
      validationHelper.markInvalid(nameEl);
      showSiteError('Display name is required.');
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
        .map((img) => ({
          src: (img.src || '').trim(),
          alt: (img.alt || '').trim(),
          caption: (img.caption || '').trim(),
        }))
        .filter((img) => img.src),
      socials: state.site.socials
        .map((s) => ({ label: (s.label || '').trim(), url: (s.url || '').trim() }))
        .filter((s) => s.label && s.url),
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
      if (!opts.silentToast) {
        showToast(opts.toastMessage || 'Saved Profile & Bio to data/site.json.', 'success');
      }
      refreshGitHubStatus({ silent: true });
      return true;
    } catch (err) {
      showSiteError(err.message);
      showToast(err.message, 'error');
      return false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Profile & Bio';
    }
  }

  async function loadSiteConfig() {
    const site = await apiRequest('/api/site');
    populateSiteForm(site);
  }

  /* ========================================================================
     TAB 5: GITHUB & DEPLOY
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
      appendConsole('Rebuild Indexes', [res.stdout, res.stderr].filter(Boolean).join('\n'));
      showToast(
        `Rebuilt indexes: ${res.essayCount} essay(s), ${res.projectCount} project(s).`,
        'success'
      );
      await Promise.all([
        loadEssays(state.currentEssaySlug),
        loadProjects(state.currentProjectSlug),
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
      appendConsole(
        `git pull --rebase origin ${res.branch}`,
        [res.output, res.indexOutput].filter(Boolean).join('\n')
      );
      showToast('Pulled latest changes from GitHub.', 'success');
      await Promise.all([
        loadEssays(state.currentEssaySlug),
        loadProjects(state.currentProjectSlug),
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
    deployBtn.disabled = true;
    topBtn.disabled = true;
    const origDeployLabel = deployBtn.textContent;
    deployBtn.textContent = 'Publishing…';
    setTopbarStatus('Publishing to GitHub…', 'warn');

    const msgInput = $('commit-message');
    const message = (msgInput && msgInput.value.trim()) || 'Update site content via Website 1.0 Studio';

    try {
      if (state.siteDirty) {
        const savedOk = await saveSiteConfig(null, { silentToast: true });
        if (!savedOk) return;
      }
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
      await Promise.all([
        loadEssays(state.currentEssaySlug),
        loadProjects(state.currentProjectSlug),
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
  function wireTabIndent(textarea, onChanged) {
    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.setRangeText('  ', start, end, 'end');
        onChanged();
      }
    });
  }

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

    ['essay-title', 'essay-date', 'essay-summary', 'essay-custom-slug', 'essay-body'].forEach((id) => {
      $(id).addEventListener('input', () => {
        setEssayDirty(true);
        renderEssayPreview();
      });
    });
    $('essay-draft').addEventListener('change', () => setEssayDirty(true));
    wireTabIndent($('essay-body'), () => {
      setEssayDirty(true);
      renderEssayPreview();
    });

    // Projects events
    $('btn-new-project').addEventListener('click', startNewProject);
    $('project-search').addEventListener('input', renderProjectList);
    $('project-form').addEventListener('submit', saveCurrentProject);
    $('btn-delete-project').addEventListener('click', deleteCurrentProject);

    ['project-title', 'project-date', 'project-link', 'project-summary', 'project-custom-slug', 'project-body'].forEach(
      (id) => {
        $(id).addEventListener('input', () => {
          setProjectDirty(true);
          renderProjectPreview();
        });
      }
    );
    $('project-draft').addEventListener('change', () => setProjectDirty(true));
    wireTabIndent($('project-body'), () => {
      setProjectDirty(true);
      renderProjectPreview();
    });

    // Shared Markdown formatting toolbar buttons (Essays & Projects)
    document.querySelectorAll('[data-md-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.mdTarget;
        const action = btn.dataset.mdAction;
        if (target === 'project') {
          insertMarkdownSnippet($('project-body'), action, () => {
            setProjectDirty(true);
            renderProjectPreview();
          });
        } else {
          insertMarkdownSnippet($('essay-body'), action, () => {
            setEssayDirty(true);
            renderEssayPreview();
          });
        }
      });
    });

    // View mode toggles (Split / Write / Preview) for both Essays & Projects
    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.viewTarget;
        const mode = btn.dataset.viewMode;
        if (target === 'project') {
          state.projectViewMode = mode;
          $('project-workbench').dataset.mode = mode;
        } else {
          state.essayViewMode = mode;
          $('essay-workbench').dataset.mode = mode;
        }
        document.querySelectorAll(`[data-view-target="${target}"]`).forEach((b) => {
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

    // Project image upload
    $('btn-project-upload-img').addEventListener('click', () => $('project-image-file').click());
    $('project-image-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const uploadedPath = await uploadImageFile(file);
        const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
        const ta = $('project-body');
        const snippet = `![${alt}](${uploadedPath})`;
        const start = ta.selectionStart;
        ta.setRangeText(snippet, start, ta.selectionEnd, 'end');
        ta.focus();
        setProjectDirty(true);
        renderProjectPreview();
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
    ['pin-title', 'pin-date', 'pin-body', 'pin-url', 'pin-source'].forEach((id) => {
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

    // Global Ctrl/Cmd+S shortcut saves the currently active tab
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state.activeTab === 'essays') saveCurrentEssay();
        else if (state.activeTab === 'projects') saveCurrentProject();
        else if (state.activeTab === 'pinboard') saveCurrentPin();
        else if (state.activeTab === 'profile') saveSiteConfig();
      }
    });

    // Warn before closing tab with unsaved essay/project changes
    window.addEventListener('beforeunload', (e) => {
      if (state.essayDirty || state.projectDirty) {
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
      await Promise.all([loadEssays(), loadProjects(), loadPins(), loadSiteConfig()]);
      // Re-render both previews now that both essays & projects are loaded for cross-wikilinks
      renderEssayPreview();
      renderProjectPreview();
      await refreshGitHubStatus({ silent: true });
    } catch (err) {
      setTopbarStatus('Backend unreachable', 'error');
      showToast(`Failed to connect to Studio backend: ${err.message}`, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
