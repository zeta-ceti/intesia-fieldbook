/* Base palettes & slide-over TOC dismissal; preserve semantic colors and all application data. */
(() => {
  'use strict';
  const groups = [
    {label: "ダーク", polarity: "dark", options: [
      ["mono-color", "モノトーン＋カラー"],
      ["forest-teal", "深緑"],
      ["midnight-blue", "ミッドナイトブルー"],
      ["slate", "スレート"],
      ["graphite", "グラファイト"],
      ["plum", "プラム"],
      ["olive-gray", "オリーブグレー"],
      ["warm-charcoal", "ウォームチャコール"],
    ]},
    {label: "中間", polarity: "light", options: [
      ["gray", "グレー"],
      ["medium-gray", "ミディアムグレー"],
      ["blue-gray", "ブルーグレー"],
      ["sage", "セージ"],
    ]},
    {label: "ライト", polarity: "light", options: [
      ["white", "ホワイト"],
      ["paper-white", "ペーパーホワイト"],
      ["warm-paper", "ウォームペーパー"],
      ["mist-blue", "ミストブルー"],
    ]},
  ];
  const choices = new Map(groups.flatMap(group => group.options.map(([id]) => [id, group.polarity])));
  const aliases = new Map([['deep-indigo', 'midnight-blue'], ['deep-ocean', 'midnight-blue']]);
  const defaultTheme = 'graphite';
  const storageKey = 'harness-ui-base-theme-v1';
  const root = document.documentElement;
  function resolveTheme(value) {
    const theme = aliases.get(value) ?? value;
    return choices.has(theme) ? theme : undefined;
  }
  function saveTheme(theme) {
    try { localStorage.setItem(storageKey, theme); } catch (_) { /* URL still works */ }
  }
  function updateUrl(theme) {
    const url = new URL(location.href);
    url.searchParams.set('theme', theme);
    try { history.replaceState(history.state, '', url); } catch (_) { /* restrictive local origin */ }
  }
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch (_) { /* file/storage restrictions */ }
  const requested = new URL(location.href).searchParams.get('theme');
  let current = resolveTheme(requested) ?? resolveTheme(root.dataset.theme) ?? resolveTheme(saved) ?? defaultTheme;
  root.dataset.theme = current;
  root.dataset.themeMode = choices.get(current);
  if (aliases.has(requested)) updateUrl(current);
  if (aliases.has(saved)) saveTheme(resolveTheme(saved));
  function decorateLinks() {
    if (current === defaultTheme && !new URL(location.href).searchParams.has('theme')) return;
    document.querySelectorAll('a[href]').forEach(link => {
      const raw = link.getAttribute('href');
      if (!raw || raw.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(raw) || raw.startsWith('//')) return;
      const url = new URL(raw, location.href);
      if (!url.pathname.endsWith('.html')) return;
      // Keep relative URLs portable, including existing query parameters/fragments.
      const [pathAndQuery, hash] = raw.split('#');
      const [path, query = ''] = pathAndQuery.split('?');
      const params = new URLSearchParams(query);
      params.set('theme', current);
      link.setAttribute('href', path + '?' + params + (hash !== undefined ? '#' + hash : ''));
    });
  }
  function bindSlideToc() {
    document.addEventListener('click', event => {
      document.querySelectorAll('.reading-toc details[open]').forEach(drawer => {
        if (event.target.closest('a[href^="#"]') && drawer.contains(event.target)) {
          drawer.open = false;
        } else if (!drawer.contains(event.target)) {
          drawer.open = false;
        }
      });
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      document.querySelectorAll('.reading-toc details[open]').forEach(drawer => {
        drawer.open = false;
        drawer.querySelector('summary')?.focus();
      });
    });
  }
  function mountFinish(settings) {
    const existing = settings.querySelector('[data-default-finish]');
    if (existing) {
      existing.value = root.dataset.uiFinish === 'cyber' ? 'cyber' : 'quiet';
      existing.addEventListener('change', () => { root.dataset.uiFinish = existing.value; });
      return;
    }
    if (settings.querySelector('select')) return;
    const field = document.createElement('div');
    field.className = 'display-settings-field';
    const label = document.createElement('label');
    label.htmlFor = 'ui-display-finish';
    label.textContent = '演出';
    const select = document.createElement('select');
    select.id = label.htmlFor;
    select.add(new Option('抑制', 'quiet'));
    select.add(new Option('サイバー', 'cyber'));
    select.value = root.dataset.uiFinish === 'cyber' ? 'cyber' : 'quiet';
    select.addEventListener('change', () => {
      root.dataset.uiFinish = select.value;
    });
    field.append(label, select);
    settings.prepend(field);
  }
  function mount() {
    const settings = document.querySelector('.display-settings-options');
    if (settings) mountFinish(settings);
    if (settings?.parentElement.matches('details')) {
      settings.parentElement.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !settings.parentElement.open) return;
        settings.parentElement.open = false;
        settings.parentElement.querySelector('summary').focus();
        event.stopPropagation();
      });
    }
    const host = settings || document.querySelector('[data-base-theme-host]') || document.querySelector('.app-header') || document.querySelector('.hero .catalog-shell') || document.querySelector('header') || document.querySelector('main') || document.body;
    const existing = settings?.querySelector('.theme-picker');
    const label = existing || document.createElement('label');
    label.className = 'theme-picker';
    if (!existing) label.append('基調色');
    const select = existing?.querySelector('select') || document.createElement('select');
    select.replaceChildren();
    select.setAttribute('aria-label', '基調色');
    for (const {label, options} of groups) {
      const group = document.createElement('optgroup');
      group.label = label + '（' + options.length + '色）';
      for (const [value, text] of options) group.append(new Option(text, value));
      select.append(group);
    }
    select.value = current;
    select.disabled = false;
    if (!existing) {
      label.append(select);
      if (settings) host.prepend(label);
      else host.append(label);
    }
    select.addEventListener('change', () => {
      current = select.value; root.dataset.theme = current;
      root.dataset.themeMode = choices.get(current);
      saveTheme(current);
      updateUrl(current);
      decorateLinks();
      document.dispatchEvent(new CustomEvent("ui-theme-change", {detail:{theme:current}}));
    });
    decorateLinks();
    bindSlideToc();
    const header = document.querySelector('.app-header');
    if (header) {
      const updateHeaderHeight = () => root.style.setProperty('--app-header-height', header.getBoundingClientRect().height + 'px');
      new ResizeObserver(updateHeaderHeight).observe(header);
      updateHeaderHeight();
      document.addEventListener('focusin', event => {
        const target = event.target;
        if (header.contains(target) || target.matches('.skip-link')) return;
        const gap = header.getBoundingClientRect().bottom + 6 - target.getBoundingClientRect().top;
        if (gap > 0 && window.scrollY > 0) window.scrollBy(0, -gap);
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once:true});
  else mount();
})();

/* Switch the sample's styling in place, leaving the document and its state mounted. */
(() => {
  'use strict';
  const root = document.documentElement;
  const outline = 'color-outline';
  const pages = new Set([
    'index', 'reading-template', 'form-template', 'confirmation-form-template', 'dashboard-template',
    'atlas-template', 'roadmap-template', 'kanban-template', 'diagram-gallery',
    'reading-form-template', 'portable-page-example', 'diagram-component-template',
    'analysis-workspace-template', 'motion-depth-template', 'visual-components-template',
  ]);

  function updateLinks(isOutline) {
    for (const link of document.querySelectorAll('a[href]:not([data-edition-fixed]):not([download])')) {
      const href = link.getAttribute('href');
      const match = /^(\.\/)?([^/?#]+)\.html([?#].*)?$/.exec(href);
      if (!match) continue;
      const [, prefix = '', stem, tail = ''] = match;
      const page = stem.replace(/-color-outline$/, '');
      if (pages.has(page)) {
        const target = prefix + page + (isOutline ? '-color-outline' : '') + '.html' + tail;
        if (href !== target) link.setAttribute('href', target);
      }
    }
  }

  function mount() {
    const settings = document.querySelector('.display-settings-options');
    const existing = settings?.querySelector('.design-edition');
    const group = existing || document.createElement('div');
    group.className = 'design-edition';
    group.setAttribute('role', 'group');
    if (!existing) group.setAttribute('aria-label', '表示版');

    const buttons = existing ? [...existing.querySelectorAll('button')] : ['通常版', '色の細枠版'].map(label => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      group.append(button);
      return button;
    });

    function indicate(isOutline) {
      buttons[0].setAttribute('aria-pressed', String(!isOutline));
      buttons[1].setAttribute('aria-pressed', String(isOutline));
    }

    buttons.forEach((button, index) => {
      button.disabled = false;
      // Pointer switching keeps the current text selection and editing focus.
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        event.stopPropagation();
        const isOutline = index === 1;
        if (isOutline === (root.dataset.design === outline)) return;
        if (isOutline) root.dataset.design = outline;
        else delete root.dataset.design;
        indicate(isOutline);
        updateLinks(isOutline);
        document.dispatchEvent(new CustomEvent('ui-design-change', {detail: {outline: isOutline}}));
      });
    });
    indicate(root.dataset.design === outline);

    if (existing) return;
    if (settings) {
      const field = document.createElement('div');
      field.className = 'display-settings-field';
      const label = document.createElement('span');
      label.id = 'ui-display-edition-label';
      label.textContent = '表示版';
      group.removeAttribute('aria-label');
      group.setAttribute('aria-labelledby', label.id);
      field.append(label, group);
      settings.append(field);
      return;
    }
    const host = document.querySelector('[data-design-edition-host]');
    const skip = document.querySelector('body > .skip-link');
    if (host) host.append(group);
    else if (skip) skip.after(group);
    else document.body.prepend(group);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once: true});
  else mount();
})();
