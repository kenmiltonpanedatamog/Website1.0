/**
 * Pure Vanilla JS Obsidian-Flavored Markdown Parser
 * Supports:
 * - YAML frontmatter parsing & stripping (title, date, tags, summary, draft)
 * - Automatic Tercek-style side-margin <h2> elements (<h2 class="split-grid__aside">)
 * - Obsidian callouts (> [!note], [!tip], [!info], [!warning], [!danger], [!quote])
 * - Obsidian [[wikilinks]] and [[Target|Alias]] resolved against known essays
 * - Footnotes ([^1] and [^1]: ...)
 * - Fenced code blocks with Obsidian syntax highlighting + copy button
 * - Tables, lists, task lists, blockquotes, images, ==highlights==, inline code
 * - XSS-safe HTML escaping & URL protocol validation
 */
(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(rawUrl) {
    if (!rawUrl) return '#';
    const trimmed = String(rawUrl).trim();
    if (/^(https?:|mailto:|#|\/|\.{1,2}\/)/i.test(trimmed)) {
      return trimmed;
    }
    // Allow relative asset paths like assets/uploads/foo.png
    if (/^[a-zA-Z0-9_\-./]+(\?[^#\s]*)?(#[^\s]*)?$/.test(trimmed)) {
      return trimmed;
    }
    return '#';
  }

  function slugifyHeading(text) {
    return String(text)
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
  }

  function uniqueHeadingId(text, ctx) {
    const base = slugifyHeading(text);
    const count = (ctx.usedHeadingIds.get(base) || 0) + 1;
    ctx.usedHeadingIds.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  }

  function parseFrontmatter(raw) {
    const text = String(raw || '').replace(/\r\n/g, '\n');
    const match = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
    if (!match) {
      return { meta: {}, body: text };
    }
    const yaml = match[1];
    const body = text.slice(match[0].length);
    const meta = {};
    const lines = yaml.split('\n');
    let currentKey = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() || line.trim().startsWith('#')) continue;

      const listMatch = line.match(/^\s*-\s+(.*)$/);
      if (listMatch && currentKey) {
        if (!Array.isArray(meta[currentKey])) meta[currentKey] = [];
        meta[currentKey].push(stripQuotes(listMatch[1].trim()));
        continue;
      }

      const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].trim();
      let val = kv[2].trim();
      currentKey = key;

      if (val === '') {
        meta[key] = '';
      } else if (val.startsWith('[') && val.endsWith(']')) {
        const inner = val.slice(1, -1).trim();
        meta[key] = inner
          ? inner.split(',').map((s) => stripQuotes(s.trim())).filter(Boolean)
          : [];
      } else if (val === 'true' || val === 'false') {
        meta[key] = val === 'true';
      } else {
        meta[key] = stripQuotes(val);
      }
    }

    return { meta, body };
  }

  function stripQuotes(s) {
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1);
    }
    return s;
  }

  /* ------------------------------------------------------------------------
     Lightweight Obsidian Syntax Highlighter (Pure Vanilla JS)
     ------------------------------------------------------------------------ */
  function highlightCode(code, lang) {
    const l = (lang || '').toLowerCase();
    const escaped = escapeHtml(code);

    if (!l || l === 'text' || l === 'plain') {
      return escaped;
    }

    const tokens = [];
    function stash(cls, text) {
      const idx = tokens.length;
      tokens.push(`<span class="${cls}">${text}</span>`);
      return `\u0000TOK${idx}\u0000`;
    }

    let out = escaped;

    // 1. Comments
    if (['js', 'javascript', 'ts', 'typescript', 'css', 'c', 'cpp', 'rust', 'go', 'java', 'zig'].includes(l)) {
      out = out.replace(/\/\*[\s\S]*?\*\//g, (m) => stash('tok-comment', m));
      if (l !== 'css') {
        out = out.replace(/(^|[^:])\/\/[^\n]*/g, (m, pre) => pre + stash('tok-comment', m.slice(pre.length)));
      }
    } else if (['py', 'python', 'sh', 'bash', 'zsh', 'yaml', 'yml', 'toml'].includes(l)) {
      out = out.replace(/#[^\n]*/g, (m) => stash('tok-comment', m));
    } else if (l === 'html' || l === 'xml' || l === 'svg') {
      out = out.replace(/&lt;!--[\s\S]*?--&gt;/g, (m) => stash('tok-comment', m));
    }

    // 2. Strings
    out = out.replace(/(&quot;(?:\\.|[^&\n]|&(?!quot;))*?&quot;|&#39;(?:\\.|[^&\n]|&(?!#39;))*?&#39;|`(?:\\.|[^`])*?`)/g, (m) =>
      stash('tok-string', m)
    );

    // 3. Language-specific rules
    if (l === 'css') {
      out = out.replace(/(@[a-zA-Z-]+)/g, (m) => stash('tok-keyword', m));
      out = out.replace(/(--[a-zA-Z0-9_-]+)/g, (m) => stash('tok-property', m));
      out = out.replace(/(#[0-9a-fA-F]{3,8}\b)/g, (m) => stash('tok-number', m));
      out = out.replace(/\b(\d+(?:\.\d+)?(?:px|rem|em|fr|%|dvh|dvw|dvb|vh|vw|ms|s|deg)?)\b/g, (m) =>
        stash('tok-number', m)
      );
      out = out.replace(/([a-z-]+)(\s*:)/g, (_, prop, colon) => stash('tok-property', prop) + colon);
    } else if (l === 'html' || l === 'xml' || l === 'svg') {
      out = out.replace(/(&lt;\/?)([a-zA-Z0-9:-]+)/g, (_, open, tag) => open + stash('tok-tag', tag));
      out = out.replace(/\b([a-zA-Z:-]+)=/g, (_, attr) => stash('tok-property', attr) + '=');
    } else if (l === 'json') {
      out = out.replace(/\b(true|false|null)\b/g, (m) => stash('tok-const', m));
      out = out.replace(/\b(-?\d+(?:\.\d+)?)\b/g, (m) => stash('tok-number', m));
    } else {
      const kwPattern =
        l === 'py' || l === 'python'
          ? /\b(def|class|return|if|elif|else|for|while|in|import|from|as|with|try|except|finally|raise|pass|break|continue|lambda|yield|async|await|and|or|not|is|None|True|False)\b/g
          : l === 'sh' || l === 'bash'
          ? /\b(if|then|else|fi|for|do|done|case|esac|export|local|return|echo|cd|set|exit|function)\b/g
          : /\b(const|let|var|function|return|if|else|for|while|of|in|switch|case|break|continue|new|class|extends|import|export|default|from|async|await|try|catch|finally|throw|typeof|null|undefined|true|false)\b/g;

      out = out.replace(kwPattern, (m) => stash('tok-keyword', m));
      out = out.replace(/\b(\d+(?:\.\d+)?)\b/g, (m) => stash('tok-number', m));
      out = out.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\s*(?=\()/g, (_, fn) => stash('tok-function', fn));
    }

    // Restore stashed spans
    out = out.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)]);
    return out;
  }

  /* ------------------------------------------------------------------------
     Wikilink Resolution & Inline Formatting
     ------------------------------------------------------------------------ */
  function buildEssayLookup(essays) {
    const map = new Map();
    if (!Array.isArray(essays)) return map;
    for (const e of essays) {
      if (!e) continue;
      if (e.slug) map.set(e.slug.toLowerCase(), e);
      if (e.title) map.set(e.title.toLowerCase(), e);
      // Also allow slug without leading YYYY-MM-DD-
      if (e.slug) {
        const stripped = e.slug.replace(/^\d{4}-\d{2}-\d{2}-/, '').toLowerCase();
        if (stripped) map.set(stripped, e);
      }
    }
    return map;
  }

  function renderInline(text, ctx) {
    const placeholders = [];
    function hold(html) {
      const id = placeholders.length;
      placeholders.push(html);
      return `\u0001INL${id}\u0001`;
    }

    let s = escapeHtml(text);

    // 1. Inline code (`...`)
    s = s.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));

    // 2. Images (![alt](url))
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, alt, url) => {
      const safe = sanitizeUrl(url);
      return hold(`<img src="${escapeHtml(safe)}" alt="${alt}" loading="lazy">`);
    });

    // 3. Obsidian [[Wikilinks]] or [[Target|Label]]
    s = s.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => {
      const parts = inner.split('|');
      const targetRaw = parts[0].trim();
      const label = (parts[1] || targetRaw).trim();
      const key = targetRaw.toLowerCase();
      const match = ctx.essayLookup.get(key) || ctx.essayLookup.get(slugifyHeading(targetRaw));

      if (match) {
        const href = typeof ctx.resolveWikiHref === 'function'
          ? ctx.resolveWikiHref(match)
          : `essay?slug=${encodeURIComponent(match.slug)}`;
        return hold(`<a class="wikilink" href="${escapeHtml(href)}">${label}</a>`);
      }
      return hold(`<span class="wikilink--unresolved" title="Unpublished note">${label}</span>`);
    });

    // 4. Footnote references ([^id])
    s = s.replace(/\[\^([A-Za-z0-9_-]+)\]/g, (_, id) => {
      if (!ctx.footnoteOrder.includes(id)) {
        ctx.footnoteOrder.push(id);
      }
      const num = ctx.footnoteOrder.indexOf(id) + 1;
      return hold(
        `<a class="footnote-ref" id="fnref-${escapeHtml(id)}" href="#fn-${escapeHtml(id)}" aria-label="Footnote ${num}">[${num}]</a>`
      );
    });

    // 5. Standard Markdown links ([label](url))
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const safe = sanitizeUrl(url);
      const isExternal = /^https?:\/\//i.test(safe);
      const extAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
      return hold(`<a href="${escapeHtml(safe)}"${extAttrs}>${label}</a>`);
    });

    // 6. Bold, Italic, Strikethrough, Obsidian Highlight (==text==)
    s = s.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|\s)_([^_\n]+)_(?=\s|[.,!?;:]|$)/g, '$1<em>$2</em>');

    // Restore placeholders
    s = s.replace(/\u0001INL(\d+)\u0001/g, (_, idx) => placeholders[Number(idx)]);
    return s;
  }

  /* ------------------------------------------------------------------------
     Obsidian Callout Metadata
     ------------------------------------------------------------------------ */
  const CALLOUT_LABELS = {
    note: 'Note',
    tip: 'Tip',
    hint: 'Tip',
    info: 'Info',
    abstract: 'Summary',
    summary: 'Summary',
    warning: 'Warning',
    caution: 'Caution',
    danger: 'Danger',
    error: 'Error',
    quote: 'Quote',
    success: 'Success',
  };

  function calloutClass(type) {
    const t = type.toLowerCase();
    if (['tip', 'hint', 'success'].includes(t)) return 'callout--tip';
    if (['info', 'abstract', 'summary'].includes(t)) return 'callout--info';
    if (['warning', 'caution'].includes(t)) return 'callout--warning';
    if (['danger', 'error'].includes(t)) return 'callout--danger';
    if (t === 'quote') return 'callout--quote';
    return 'callout--note';
  }

  function calloutIcon(type) {
    const t = type.toLowerCase();
    if (['tip', 'hint', 'success'].includes(t)) {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83"/></svg>';
    }
    if (['warning', 'caution', 'danger', 'error'].includes(t)) {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4m0 4h.01"/></svg>';
    }
    if (t === 'quote') {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>';
    }
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4m0-4h.01"/></svg>';
  }

  /* ------------------------------------------------------------------------
     Block-Level Parser
     ------------------------------------------------------------------------ */
  function renderMarkdown(rawMarkdown, options) {
    const opts = options || {};
    const { meta, body } = parseFrontmatter(rawMarkdown);
    const lines = body.split('\n');

    // First pass: extract footnote definitions [^id]: text
    const footnotes = new Map();
    const contentLines = [];
    for (let i = 0; i < lines.length; i++) {
      const fnMatch = lines[i].match(/^\[\^([A-Za-z0-9_-]+)\]:\s*(.*)$/);
      if (fnMatch) {
        const id = fnMatch[1];
        const parts = [fnMatch[2]];
        while (i + 1 < lines.length && /^(?: {2,4}|\t)\S/.test(lines[i + 1])) {
          i++;
          parts.push(lines[i].trim());
        }
        footnotes.set(id, parts.join(' '));
      } else {
        contentLines.push(lines[i]);
      }
    }

    const ctx = {
      essayLookup: buildEssayLookup(opts.essays || []),
      resolveWikiHref: opts.resolveWikiHref,
      footnoteOrder: [],
      usedHeadingIds: new Map(),
    };

    const htmlParts = [];
    let i = 0;
    const n = contentLines.length;

    while (i < n) {
      const line = contentLines[i];

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Fenced code block
      const fenceMatch = line.match(/^```([^\s`]*)(?:\s.*)?$/);
      if (fenceMatch) {
        const lang = fenceMatch[1] || '';
        const codeLines = [];
        i++;
        while (i < n && !/^```\s*$/.test(contentLines[i])) {
          codeLines.push(contentLines[i]);
          i++;
        }
        i++; // skip closing fence
        const codeStr = codeLines.join('\n');
        const highlighted = highlightCode(codeStr, lang);
        const langLabel = lang ? escapeHtml(lang) : 'code';
        htmlParts.push(
          `<div class="code-block">` +
            `<div class="code-block__bar"><span>${langLabel}</span>` +
            `<button type="button" class="code-copy-btn" data-copy-code="true">copy</button></div>` +
            `<pre tabindex="0" role="region" aria-label="Code block (${langLabel})"><code>${highlighted}</code></pre>` +
          `</div>`
        );
        continue;
      }

      // Horizontal rule
      if (/^(?:---|\*\*\*|___)\s*$/.test(line.trim())) {
        htmlParts.push('<hr>');
        i++;
        continue;
      }

      // Headings (# .. ######)
      const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        const text = hMatch[2].replace(/\s+#*\s*$/, '').trim();
        i++;
        if (!text) continue;
        const id = uniqueHeadingId(text, ctx);
        if (level === 1 && opts.skipFirstH1) continue;
        // Tercek signature: H2 automatically lands in left side-margin column!
        if (level === 2 && !opts.plainHeadings) {
          htmlParts.push(`<h2 class="split-grid__aside" id="${escapeHtml(id)}">${renderInline(text, ctx)}</h2>`);
        } else {
          const tag = level === 1 ? 'h2' : `h${level}`;
          htmlParts.push(`<${tag} id="${escapeHtml(id)}">${renderInline(text, ctx)}</${tag}>`);
        }
        continue;
      }

      // Blockquote or Obsidian Callout (> [!type] Optional Title)
      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < n && /^>\s?/.test(contentLines[i])) {
          quoteLines.push(contentLines[i].replace(/^>\s?/, ''));
          i++;
        }
        const calloutMatch = quoteLines[0].match(/^\[!([A-Za-z]+)\][+-]?\s*(.*)$/);
        if (calloutMatch) {
          const rawType = calloutMatch[1].toLowerCase();
          const customTitle = calloutMatch[2].trim();
          const title = customTitle || CALLOUT_LABELS[rawType] || rawType.charAt(0).toUpperCase() + rawType.slice(1);
          const bodyText = quoteLines.slice(1).join('\n').trim();
          const bodyParagraphs = bodyText
            ? bodyText.split(/\n{2,}/).map((p) => `<p>${renderInline(p.replace(/\n/g, ' '), ctx)}</p>`).join('')
            : '';
          htmlParts.push(
            `<aside class="callout ${calloutClass(rawType)}">` +
              `<div class="callout__title">${calloutIcon(rawType)}<span>${renderInline(title, ctx)}</span></div>` +
              `<div class="callout__body">${bodyParagraphs}</div>` +
            `</aside>`
          );
        } else {
          const quoteParagraphs = quoteLines
            .join('\n')
            .split(/\n{2,}/)
            .map((p) => `<p>${renderInline(p.replace(/\n/g, ' '), ctx)}</p>`)
            .join('');
          htmlParts.push(`<blockquote>${quoteParagraphs}</blockquote>`);
        }
        continue;
      }

      // Markdown Table (| col | col | followed by | --- | --- |)
      if (
        line.includes('|') &&
        i + 1 < n &&
        /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(contentLines[i + 1])
      ) {
        const parseRow = (rowStr) =>
          rowStr
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());

        const headers = parseRow(line);
        i += 2; // skip header & divider
        const rows = [];
        while (i < n && contentLines[i].includes('|') && contentLines[i].trim() !== '') {
          rows.push(parseRow(contentLines[i]));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h, ctx)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map((r) => `<tr>${headers.map((_, idx) => `<td>${renderInline(r[idx] || '', ctx)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`;
        htmlParts.push(`<div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable table"><table class="essay-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // Standalone image figure (![alt](url))
      const imgOnly = line.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imgOnly) {
        const alt = escapeHtml(imgOnly[1]);
        const safe = escapeHtml(sanitizeUrl(imgOnly[2]));
        const caption = imgOnly[1] ? `<figcaption>${alt}</figcaption>` : '';
        htmlParts.push(`<figure class="essay-figure"><img src="${safe}" alt="${alt}" loading="lazy">${caption}</figure>`);
        i++;
        continue;
      }

      // Unordered / Task List
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        let isTaskList = false;
        while (i < n && /^\s*[-*+]\s+/.test(contentLines[i])) {
          const itemRaw = contentLines[i].replace(/^\s*[-*+]\s+/, '');
          const taskMatch = itemRaw.match(/^\[( |x|X)\]\s+(.*)$/);
          if (taskMatch) {
            isTaskList = true;
            const checked = taskMatch[1].toLowerCase() === 'x' ? ' checked' : '';
            items.push(`<li><input type="checkbox" disabled${checked}>${renderInline(taskMatch[2], ctx)}</li>`);
          } else {
            items.push(`<li>${renderInline(itemRaw, ctx)}</li>`);
          }
          i++;
        }
        htmlParts.push(`<ul${isTaskList ? ' class="task-list"' : ''}>${items.join('')}</ul>`);
        continue;
      }

      // Ordered List
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < n && /^\s*\d+\.\s+/.test(contentLines[i])) {
          const itemRaw = contentLines[i].replace(/^\s*\d+\.\s+/, '');
          items.push(`<li>${renderInline(itemRaw, ctx)}</li>`);
          i++;
        }
        htmlParts.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph (accumulate lines until blank line or block starter)
      const paraLines = [];
      while (i < n && contentLines[i].trim() !== '') {
        if (
          paraLines.length > 0 &&
          /^(```|#{1,6}\s+|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(?:---|\*\*\*|___)\s*$)/.test(contentLines[i])
        ) {
          break;
        }
        paraLines.push(contentLines[i].trim());
        i++;
      }
      if (paraLines.length) {
        htmlParts.push(`<p>${renderInline(paraLines.join(' '), ctx)}</p>`);
      }
    }

    // Append Footnotes section if referenced
    if (ctx.footnoteOrder.length > 0) {
      const fnItems = ctx.footnoteOrder
        .map((id) => {
          const def = footnotes.get(id) || '(Footnote definition not found)';
          return (
            `<li id="fn-${escapeHtml(id)}">${renderInline(def, ctx)}` +
            `<a class="footnote-backref" href="#fnref-${escapeHtml(id)}" aria-label="Back to reference">↩</a></li>`
          );
        })
        .join('');
      htmlParts.push(
        `<section class="footnotes" aria-label="Footnotes">` +
          `<div class="footnotes__title">Footnotes</div>` +
          `<ol>${fnItems}</ol>` +
        `</section>`
      );
    }

    return {
      meta,
      html: htmlParts.join('\n'),
      wordCount: body.trim() ? body.trim().split(/\s+/).length : 0,
    };
  }

  function wireCopyButtons(container) {
    if (!container) return;
    container.querySelectorAll('[data-copy-code="true"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const block = btn.closest('.code-block');
        const codeEl = block ? block.querySelector('pre code') : null;
        if (!codeEl) return;
        try {
          await navigator.clipboard.writeText(codeEl.textContent || '');
          const orig = btn.textContent;
          btn.textContent = 'copied';
          setTimeout(() => {
            btn.textContent = orig;
          }, 1400);
        } catch {
          btn.textContent = 'failed';
          setTimeout(() => {
            btn.textContent = 'copy';
          }, 1400);
        }
      });
    });
  }

  global.ObsidianMarkdown = {
    parseFrontmatter,
    render: renderMarkdown,
    escapeHtml,
    sanitizeUrl,
    wireCopyButtons,
  };
})(window);
