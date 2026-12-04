/** The same CSS and role/name matching in the toolbar and in Chrome replay. */
export function pickElements({ selector, target, root = document }) {
  const roleSelector = (node) => {
    const tag = node.localName;
    const implicit = { button: 'button', a: 'link', select: 'combobox', textarea: 'textbox', img: 'img' };
    const input = { button: 'button', submit: 'button', reset: 'button', checkbox: 'checkbox', radio: 'radio', text: 'textbox', search: 'searchbox' };
    let role = node.getAttribute('role')?.trim().split(/\s+/)[0];
    if (!role) {
      if (tag === 'input') role = Object.hasOwn(input, node.type) ? input[node.type] : null;
      else if (tag === 'a' && !node.hasAttribute('href')) return null;
      else if (tag === 'select' && (node.multiple || node.size > 1)) role = 'listbox';
      else if (/^h[1-6]$/.test(tag)) role = 'heading';
      else if (Object.hasOwn(implicit, tag)) role = implicit[tag];
    }
    if (!role) return null;
    const ids = node.getAttribute('aria-labelledby')?.trim().split(/\s+/) ?? [];
    const labelledBy = ids.map((id) => root.getElementById(id)?.textContent ?? '').join(' ').trim();
    const labels = Array.from(node.labels ?? [], (label) => label.textContent).join(' ').trim();
    const text = ['button', 'link', 'heading', 'tab', 'menuitem', 'option'].includes(role)
      ? (tag === 'input' ? node.value : node.textContent) : '';
    const name = (labelledBy || node.getAttribute('aria-label') || labels || text || node.getAttribute('alt') || node.getAttribute('title') || '')
      .trim().replace(/\s+/g, ' ');
    return name ? `role=${JSON.stringify([role, name])}` : null;
  };
  if (target) return roleSelector(target);
  if (selector.startsWith('role=')) {
    return Array.from(root.querySelectorAll('[role],button,a[href],input,select,textarea,img,h1,h2,h3,h4,h5,h6')).filter((node) => roleSelector(node) === selector);
  }
  return Array.from(root.querySelectorAll(selector));
}

/** Prefer an exact hook; fall back to a short path under a stable ancestor. */
export function selectorFor(target, root = document) {
  if (target.getRootNode() !== root) return null;
  const attributes = (node) => ['data-testid', 'id', 'aria-label'].flatMap((key) => {
    const value = node.getAttribute(key);
    // CSS strings need escapes for quotes, backslashes and control characters.
    // eslint-disable-next-line no-control-regex
    return value ? [`[${key}="${value.replace(/["\\\x00-\x1f\x7f]/g, (char) => '\\' + char.charCodeAt(0).toString(16) + ' ')}"]`] : [];
  });
  const unique = (selector) => {
    const hits = pickElements({ selector, root });
    return hits.length === 1 && hits[0] === target;
  };
  const hooks = [...attributes(target), pickElements({ target, root })];
  const hook = hooks.find((selector) => selector && selector.length <= 4096 && unique(selector));
  if (hook) return hook;
  const path = [];
  for (let node = target; node && path.length < 6; node = node.parentElement) {
    if (path.length) {
      const anchored = attributes(node).map((anchor) => [anchor, ...path].join(' > ')).find(unique);
      if (anchored) return anchored;
    }
    const tag = node.localName.replace(/[^a-zA-Z0-9_-]/g, (char) => '\\' + char.codePointAt(0).toString(16) + ' ');
    const peers = Array.from(node.parentElement?.children ?? [node]).filter((el) => el.localName === node.localName);
    path.unshift(peers.length === 1 ? tag : `${tag}:nth-of-type(${peers.indexOf(node) + 1})`);
    const selector = path.join(' > ');
    if (unique(selector)) return selector;
  }
  return null;
}
