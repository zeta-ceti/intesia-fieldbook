/* Base palettes only: preserve semantic colors and all application data. */
(() => {
  'use strict';
  const choices = new Map([["mono-color", "モノトーン＋カラー"], ["forest-teal", "深緑"], ["midnight-blue", "ミッドナイトブルー"], ["slate", "スレート"], ["deep-indigo", "ディープインディゴ"], ["plum", "プラム"], ["olive-gray", "オリーブグレー"], ["warm-charcoal", "ウォームチャコール"], ["deep-ocean", "ディープオーシャン"], ["paper-white", "ペーパーホワイト"], ["warm-paper", "ウォームペーパー"], ["mist-blue", "ミストブルー"]]);
  const lightThemes = new Set(["paper-white", "warm-paper", "mist-blue"]);
  const storageKey = 'harness-ui-base-theme-v1';
  const root = document.documentElement;
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch (_) { /* file/storage restrictions */ }
  const requested = new URL(location.href).searchParams.get('theme');
  let current = choices.has(requested) ? requested : choices.has(root.dataset.theme) ? root.dataset.theme : choices.has(saved) ? saved : 'mono-color';
  root.dataset.theme = current;
  root.dataset.themeMode = lightThemes.has(current) ? "light" : "dark";
  function decorateLinks() {
    if (current === 'mono-color' && !new URL(location.href).searchParams.has('theme')) return;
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
  function mount() {
    const host = document.querySelector('.app-header') || document.querySelector('.hero .catalog-shell') || document.querySelector('header') || document.querySelector('main') || document.body;
    const label = document.createElement('label');
    label.className = 'theme-picker';
    label.append('基調色');
    const select = document.createElement('select');
    select.setAttribute('aria-label', '基調色');
    const darkGroup = document.createElement("optgroup"), lightGroup = document.createElement("optgroup");
    darkGroup.label = "ダーク（9色）"; lightGroup.label = "ライト（3色）";
    select.append(darkGroup, lightGroup);
    for (const [value, text] of choices) {
      const option = document.createElement('option');
      option.value = value; option.textContent = text; (lightThemes.has(value) ? lightGroup : darkGroup).append(option);
    }
    select.value = current;
    label.append(select); host.append(label);
    select.addEventListener('change', () => {
      current = select.value; root.dataset.theme = current;
      root.dataset.themeMode = lightThemes.has(current) ? "light" : "dark";
      try { localStorage.setItem(storageKey, current); } catch (_) { /* URL still works */ }
      const url = new URL(location.href); url.searchParams.set('theme', current);
      try { history.replaceState(history.state, '', url); } catch (_) { /* restrictive local origin */ }
      decorateLinks();
      document.dispatchEvent(new CustomEvent("ui-theme-change", {detail:{theme:current}}));
    });
    decorateLinks();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once:true});
  else mount();
})();
