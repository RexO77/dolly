import { candidates, chooseSource, inlineUrls, mediaAtScale } from './sources.js';

const SVG = 'http://www.w3.org/2000/svg';
const HTML = 'http://www.w3.org/1999/xhtml';
const XLINK = 'http://www.w3.org/1999/xlink';
const skipped = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript', 'source']);
const computed = element => element.ownerDocument.defaultView.getComputedStyle(element);
const parentOf = element => element.assignedSlot ?? element.parentElement ?? element.getRootNode().host;
const finite = Number.isFinite;
const abort = signal => signal?.throwIfAborted();
const set = (element, styles) => {
  for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value);
  return element;
};

function waitFor(promise, signal) {
  if (!signal) return promise;
  abort(signal);
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

const nextFrame = signal => waitFor(new Promise(resolve => requestAnimationFrame(resolve)), signal);

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function assets(proxy, signal, issues) {
  const cache = new Map();
  return async (value, base, kind = 'Asset') => {
    if (!value || value.startsWith('#') || value.startsWith('data:')) return value;
    let url;
    try {
      url = new URL(value, base);
      const hash = url.hash;
      url.hash = '';
      if (!cache.has(url.href)) {
        cache.set(url.href, (async () => {
          const fetchAsset = async (href, credentials) => {
            const response = await fetch(href, { mode: 'cors', credentials, signal });
            if (!response.ok) throw new Error('Asset request failed.');
            return response;
          };
          let response;
          try {
            response = await fetchAsset(url.href, 'same-origin');
          } catch (error) {
            if (!proxy || !/^https?:$/.test(url.protocol) || signal?.aborted) throw error;
            response = await fetchAsset(proxy + encodeURIComponent(url.href), 'same-origin');
          }
          return dataUrl(await response.blob());
        })());
      }
      return (await cache.get(url.href)) + hash;
    } catch {
      abort(signal);
      issues.add(`${kind} could not be embedded: ${url ? url.origin + url.pathname : 'invalid URL'}.`);
    }
  };
}

const familyNames = value => value.split(/,(?=(?:[^"']|"[^"]*"|'[^']*')*$)/)
  .map(name => name.trim().replace(/^["']|["']$/g, '').toLowerCase());

async function fontRules(snapshot) {
  const { roots, fonts, embed, issues } = snapshot;
  const sheets = new Set();
  const found = new Set();
  const pending = [];
  const visitedUrls = new Set();

  async function visitRules(rules, base, view) {
    for (const rule of rules) {
      if (rule.type === 5) {
        const [family] = familyNames(rule.style.getPropertyValue('font-family'));
        if (!fonts.has(family)) continue;
        found.add(family);
        pending.push(rule.cssText.includes('url(')
          ? inlineUrls(rule.cssText, url => embed(url, base, 'Font'))
          : Promise.resolve(rule.cssText));
      } else if (rule.type === 3) {
        if (!rule.media.length || view.matchMedia(rule.media.mediaText).matches) {
          if (rule.styleSheet) await visitSheet(rule.styleSheet, base, view);
          else await visitRemote(new URL(rule.href, base).href, view);
        }
      } else if (rule.cssRules) {
        if (rule.type === 4 && !view.matchMedia(rule.conditionText).matches) continue;
        if (rule.type === 12 && !view.CSS.supports(rule.conditionText)) continue;
        await visitRules(rule.cssRules, base, view);
      }
    }
  }

  async function visitRemote(url, view) {
    if (visitedUrls.has(url)) return;
    visitedUrls.add(url);
    const embedded = await embed(url, url, 'Stylesheet');
    if (!embedded) return;
    const css = await (await fetch(embedded, { signal: snapshot.signal })).text();
    // Constructed stylesheets omit imports. Read them before parsing the remaining rules.
    const importRule = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s);]+))\s*\)?[^;]*;/gi;
    for (const [, double, single, bare] of css.matchAll(importRule)) {
      await visitRemote(new URL(double ?? single ?? bare, url).href, view);
    }
    const parsed = new CSSStyleSheet({ baseURL: url });
    parsed.replaceSync(css.replace(importRule, ''));
    await visitRules(parsed.cssRules, url, view);
  }

  async function visitSheet(sheet, base, view) {
    if (sheets.has(sheet) || sheet.disabled) return;
    if (sheet.media?.length && !view.matchMedia(sheet.media.mediaText).matches) return;
    sheets.add(sheet);
    const href = sheet.href ?? base;
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      await visitRemote(href, view);
      return;
    }
    await visitRules(rules, href, view);
  }

  for (const root of roots) {
    const doc = root.ownerDocument ?? root;
    for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) {
      await visitSheet(sheet, doc.baseURI, doc.defaultView);
    }
  }
  const faces = await Promise.all(pending);
  for (const root of roots) {
    if (root.nodeType !== Node.DOCUMENT_NODE) continue;
    for (const font of root.fonts) {
      const [family] = familyNames(font.family);
      if (fonts.has(family) && !found.has(family)) {
        issues.add(`Font "${font.family}" has no accessible CSS source and may fall back.`);
      }
    }
  }
  return [...new Set(faces)].join('\n');
}

function localSvgReference(element, hash, snapshot) {
  if (element.ownerDocument !== snapshot.sourceDocument) return;
  const reference = element.getRootNode().getElementById?.(hash.slice(1));
  if (!reference) return;
  for (let ancestor = reference; ancestor; ancestor = parentOf(ancestor)) {
    if (ancestor === snapshot.subject) return;
  }
  snapshot.issues.add('A referenced SVG definition sits outside the captured element.');
}

function inlineStyle(target, style, element, snapshot) {
  const { fonts, pending, embed } = snapshot;
  for (const family of familyNames(style.fontFamily)) fonts.add(family);
  for (const name of style) {
    if (name.startsWith('--') || /^(animation|transition)(-|$)/.test(name)) continue;
    let value = style.getPropertyValue(name);
    if (value.includes('url(') && !name.startsWith('cursor')) {
      const doc = element.ownerDocument;
      pending.push(inlineUrls(value, url => {
        const resolved = URL.parse(url, element.baseURI);
        if (resolved?.hash && resolved.href.split('#')[0] === doc.URL.split('#')[0]) {
          localSvgReference(element, resolved.hash, snapshot);
          return resolved.hash;
        }
        return embed(url, element.baseURI);
      }).then(embedded => target.setProperty(name, embedded)));
      value = 'none';
    }
    target.setProperty(name, value);
  }
  target.setProperty('content-visibility', 'visible');
  target.setProperty('caret-color', 'transparent');
}

function pseudos(copy, element, snapshot) {
  const { pseudoRules } = snapshot;
  const id = pseudoRules.length;
  for (const pseudo of ['::before', '::after', '::marker', '::placeholder', '::file-selector-button']) {
    if (pseudo === '::marker' && computed(element).display !== 'list-item') continue;
    if (pseudo === '::placeholder' && !element.hasAttribute('placeholder')) continue;
    if (pseudo === '::file-selector-button' && element.type !== 'file') continue;
    const style = element.ownerDocument.defaultView.getComputedStyle(element, pseudo);
    if (['::before', '::after'].includes(pseudo) && /^(none|normal)$/.test(style.content)) continue;
    const declaration = snapshot.doc.createElement('div').style;
    inlineStyle(declaration, style, element, snapshot);
    copy.setAttribute('data-dolly-node', id);
    pseudoRules.push(() => `[data-dolly-node="${id}"]${pseudo} {${declaration.cssText}}`);
  }
}

function imageCopy(copy, element, snapshot) {
  const view = element.ownerDocument.defaultView;
  const picture = element.parentElement;
  const source = picture?.localName === 'picture' && [...picture.children].find(child => {
    if (child === element || child.localName !== 'source' || !child.srcset) return false;
    if (child.media && !view.matchMedia(mediaAtScale(child.media, snapshot.scale)).matches) return false;
    const type = child.type.split(';')[0].trim().toLowerCase();
    return !type || /^image\/(avif|bmp|gif|jpeg|png|svg\+xml|webp|x-icon)$/.test(type)
      || candidates(child.srcset).some(({ url }) => new URL(url, child.baseURI).href === element.currentSrc);
  });
  const fallback = element.getAttribute('src') || element.currentSrc;
  const cssWidth = parseFloat(computed(element).width) || element.clientWidth;
  const url = chooseSource(source?.srcset || element.srcset || '', source ? '' : fallback, cssWidth, snapshot.scale);
  if (!url) return;
  snapshot.pending.push((async () => {
    const embedded = await snapshot.embed(url, element.baseURI, 'Image');
    if (embedded) copy.setAttribute('src', embedded);
    else if (element.currentSrc && new URL(url, element.baseURI).href !== element.currentSrc) {
      const alternate = await snapshot.embed(element.currentSrc, element.baseURI, 'Image');
      if (alternate) copy.setAttribute('src', alternate);
    }
  })());
}

function mediaCopy(copy, element, snapshot) {
  const video = element.localName === 'video';
  const width = video ? element.videoWidth : element.width;
  const height = video ? element.videoHeight : element.height;
  if (!width || !height || (video && element.readyState < 2)) {
    if (video && element.poster) {
      snapshot.pending.push(snapshot.embed(element.poster, element.baseURI, 'Video poster').then(url => {
        if (url) copy.setAttribute('src', url);
      }));
    }
    snapshot.issues.add(video ? 'The current video frame is unavailable.' : 'A canvas has no pixels to capture.');
    return;
  }
  const frame = element.ownerDocument.createElement('canvas');
  frame.width = width;
  frame.height = height;
  const context = frame.getContext('2d', { willReadFrequently: !video });
  try {
    context.drawImage(element, 0, 0);
    if (!video) {
      const probe = element.ownerDocument.createElement('canvas');
      probe.width = probe.height = 8;
      const sample = probe.getContext('2d', { willReadFrequently: true });
      sample.drawImage(frame, 0, 0, 8, 8);
      const pixels = sample.getImageData(0, 0, 8, 8).data;
      if (!pixels.some((channel, index) => index % 4 !== 3 && channel)) {
        snapshot.issues.add('A canvas is blank or black. A WebGL frame may have been cleared before capture.');
      }
    }
    copy.setAttribute('src', frame.toDataURL());
  } catch {
    snapshot.issues.add(video ? 'A video frame could not be read.' : 'A canvas could not be read.');
  }
  if (video && element.controls) snapshot.issues.add('Native video controls are omitted.');
}

function iframeCopy(copy, element, snapshot) {
  const frame = element.contentDocument;
  if (!frame?.documentElement) {
    set(copy, { background: '#e6e8eb', color: '#3e4552', display: 'grid', 'place-items': 'center', 'font': '14px system-ui' });
    copy.append('Cross-origin iframe');
    const box = element.getBoundingClientRect();
    const crop = snapshot.crop;
    if (element.ownerDocument !== snapshot.sourceDocument
      || box.right > crop.x && box.bottom > crop.y && box.left < crop.x + crop.width && box.top < crop.y + crop.height) {
      snapshot.issues.add('A cross-origin iframe was replaced with a placeholder.');
    }
    return;
  }
  const view = frame.defaultView;
  // Fixed descendants use the frame viewport as their containing block.
  const viewport = set(snapshot.doc.createElement('div'), {
    position: 'relative', overflow: 'hidden', width: `${element.clientWidth}px`, height: `${element.clientHeight}px`,
    transform: 'translate(0)',
  });
  const root = frame.documentElement;
  const tree = cloneNode(root, snapshot);
  anchor(tree, root, { x: -view.scrollX, y: -view.scrollY });
  viewport.append(tree);
  copy.append(viewport);
  copy.style.setProperty('display', 'inline-block');
}

function setFormState(copy, element, snapshot) {
  switch (element.localName) {
    case 'input':
      if (element.type === 'password') copy.setAttribute('value', '•'.repeat(element.value.length));
      else if (element.type !== 'file') copy.setAttribute('value', element.value);
      copy.toggleAttribute('checked', element.checked);
      if (element.indeterminate) {
        snapshot.issues.add('An indeterminate checkbox uses its checked or unchecked appearance.');
      }
      if (element.type === 'file' && element.files.length) {
        snapshot.issues.add('A file input omits its selected filenames.');
      }
      break;
    case 'option':
      copy.toggleAttribute('selected', element.selected);
      break;
    case 'details':
      copy.toggleAttribute('open', element.open);
      break;
  }
}

function stickyPosition(child, copy, parent, snapshot) {
  const bounds = child.getBoundingClientRect();
  const container = parent.getBoundingClientRect();
  const x = bounds.left - container.left - parent.clientLeft + parent.scrollLeft;
  const y = bounds.top - container.top - parent.clientTop + parent.scrollTop;
  const spacer = copy.cloneNode(false);
  spacer.removeAttribute('data-dolly-node');
  spacer.removeAttribute('id');
  spacer.style.setProperty('visibility', 'hidden');
  spacer.style.setProperty('position', 'static');
  for (const side of ['top', 'right', 'bottom', 'left']) spacer.style.removeProperty(side);
  // Preserve the flow slot and paint the sticky box where the live scroller put it.
  set(copy, { position: 'absolute', left: `${x}px`, top: `${y}px`, right: 'auto', bottom: 'auto', margin: '0' });
  if (hasTransform(computed(child)) || hasTransform(computed(parent))) {
    snapshot.issues.add('A transformed sticky element may be offset in the capture.');
  }
  return spacer;
}

function hasTransform(style) {
  return ['transform', 'translate', 'rotate', 'scale', 'perspective'].some(name => {
    const value = style.getPropertyValue(name);
    return value && value !== 'none';
  });
}

function establishesFixedBlock(style) {
  return hasTransform(style) || style.filter !== 'none' || style.backdropFilter !== 'none'
    || /\b(layout|paint|strict|content)\b/.test(style.contain)
    || /\b(transform|translate|rotate|scale|perspective|filter|backdrop-filter|contain)\b/.test(style.willChange);
}

function fixedPosition(element, copy) {
  for (let parent = parentOf(element); parent; parent = parentOf(parent)) {
    if (establishesFixedBlock(computed(parent))) return;
  }
  const bounds = element.getBoundingClientRect();
  const offset = transformOffset(element, computed(element));
  set(copy, {
    left: `${bounds.left - offset.x}px`, top: `${bounds.top - offset.y}px`,
    right: 'auto', bottom: 'auto', margin: '0',
  });
}

function scrollBody(copy, element, style, snapshot) {
  const doc = element.ownerDocument;
  if ((!element.scrollTop && !element.scrollLeft) || element === doc.scrollingElement) return copy;
  if (element.namespaceURI !== HTML || /^(textarea|input|select)$/.test(element.localName)) {
    snapshot.issues.add('A native control or SVG scroll offset could not be preserved.');
    return copy;
  }
  const inner = snapshot.doc.createElement('div');
  const size = {
    width: `${element.clientWidth}px`, height: `${element.clientHeight}px`,
    position: 'relative', left: `${-element.scrollLeft}px`, top: `${-element.scrollTop}px`,
    'box-sizing': 'border-box', display: style.display.replace(/^inline-/, ''),
  };
  for (const name of style) {
    if (/^(align-|justify-|grid-|flex-|place-|column-|row-gap|gap|padding-)/.test(name)) {
      size[name] = style.getPropertyValue(name);
    }
  }
  set(inner, size);
  // A scroll container keeps its inner width and padding after the scroll is baked in.
  const bordersX = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
  const bordersY = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
  set(copy, {
    'box-sizing': 'border-box', width: `${element.offsetWidth}px`, height: `${element.offsetHeight}px`,
    display: style.display.startsWith('inline') ? 'inline-block' : 'block', padding: '0', overflow: 'hidden',
  });
  if (element.offsetWidth - element.clientWidth - bordersX > 1 || element.offsetHeight - element.clientHeight - bordersY > 1) {
    snapshot.issues.add('A scrolled container has a native scrollbar that may be omitted.');
  }
  copy.append(inner);
  return inner;
}

function cloneNode(element, snapshot) {
  if (element.nodeType === Node.TEXT_NODE) {
    // XML 1.0 cannot serialize these control characters in a text node.
    // eslint-disable-next-line no-control-regex
    return snapshot.doc.createTextNode(element.data.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''));
  }
  if (element.nodeType !== Node.ELEMENT_NODE || skipped.has(element.localName)) return null;
  if (snapshot.area && element.hasAttribute('data-dolly-kit')) return null;
  const style = computed(element);
  if (style.display === 'none' && !['option', 'optgroup'].includes(element.localName)) return null;
  const root = element.getRootNode();
  snapshot.roots.add(root);
  snapshot.roots.add(element.ownerDocument);
  const html = element.namespaceURI === HTML;
  const tag = element.localName;
  const name = html ? ({ canvas: 'img', video: 'img', iframe: 'div', slot: 'span' }[tag] ?? tag) : tag;
  const copy = snapshot.doc.createElementNS(element.namespaceURI, name);
  for (const attr of element.attributes) {
    if (/^on/i.test(attr.name) || ['style', 'srcdoc', 'srcset', 'sizes', 'loading', 'crossorigin', 'poster', 'autofocus', 'data-dolly-node'].includes(attr.name)) continue;
    if (attr.localName === 'href' && !html && ['image', 'feImage', 'use'].includes(tag)) {
      const resolved = URL.parse(attr.value, element.baseURI);
      if (resolved?.hash && resolved.href.split('#')[0] === element.ownerDocument.URL.split('#')[0]) {
        copy.setAttributeNS(attr.namespaceURI, attr.name, resolved.hash);
        localSvgReference(element, resolved.hash, snapshot);
      } else if (tag === 'use') {
        snapshot.issues.add('An external SVG use reference could not be embedded.');
      } else {
        snapshot.pending.push(snapshot.embed(attr.value, element.baseURI, 'SVG image').then(url => {
          if (url) copy.setAttributeNS(attr.namespaceURI, attr.name, url);
        }));
      }
      continue;
    }
    if (attr.name === 'src' || attr.name === 'xmlns') continue;
    if (attr.namespaceURI) copy.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    // Framework attributes such as @click cannot be represented in XML.
    else if (/^[\p{L}_][\p{L}\p{N}_.-]*$/u.test(attr.name)) copy.setAttribute(attr.name, attr.value);
  }
  inlineStyle(copy.style, style, element, snapshot);
  if (style.position === 'fixed') fixedPosition(element, copy);
  if (tag === 'img' || (tag === 'input' && element.type === 'image')) imageCopy(copy, element, snapshot);
  if (tag === 'iframe') iframeCopy(copy, element, snapshot);
  if (tag === 'video' || tag === 'canvas') mediaCopy(copy, element, snapshot);
  if (style.resize !== 'none') copy.style.setProperty('resize', 'none');
  if (html) {
    if (element.selectionStart < element.selectionEnd && element.getRootNode().activeElement === element) {
      snapshot.issues.add('A native control selection highlight is omitted.');
    }
    pseudos(copy, element, snapshot);
    setFormState(copy, element, snapshot);
  }
  if (tag === 'textarea') {
    copy.textContent = element.value;
    if (element.scrollTop || element.scrollLeft) snapshot.issues.add('A textarea scroll offset could not be preserved.');
    return copy;
  }
  if (['iframe', 'video', 'canvas', 'img'].includes(tag)) return copy;
  if (['object', 'embed'].includes(tag)) {
    copy.removeAttribute('data');
    snapshot.issues.add('An embedded object could not be captured.');
    return copy;
  }

  const body = scrollBody(copy, element, style, snapshot);
  const shadow = element.shadowRoot;
  if (shadow) snapshot.roots.add(shadow);
  const assigned = tag === 'slot' ? element.assignedNodes({ flatten: true }) : [];
  const children = assigned.length ? assigned : (shadow ?? element).childNodes;
  for (const child of children) {
    const clone = cloneNode(child, snapshot);
    if (!clone) continue;
    if (child.nodeType === Node.ELEMENT_NODE && computed(child).position === 'sticky' && clone.style) {
      if (body.style.position === 'static' || !body.style.position) body.style.setProperty('position', 'relative');
      body.append(stickyPosition(child, clone, element, snapshot));
    }
    body.append(clone);
  }
  return copy;
}

function transformOffset(element, style) {
  if (!hasTransform(style)) return { x: 0, y: 0 };
  const [ox, oy, oz = 0] = style.transformOrigin.split(' ').map(parseFloat);
  const width = element.offsetWidth ?? element.getBBox?.().width ?? 0;
  const height = element.offsetHeight ?? element.getBBox?.().height ?? 0;
  const matrix = new DOMMatrix().translate(ox, oy, oz);
  if (style.translate !== 'none' && style.translate) {
    const translate = style.translate.split(' ');
    const distance = (value = '0', size = 0) => parseFloat(value) * (value.endsWith('%') ? size / 100 : 1);
    matrix.translateSelf(distance(translate[0], width), distance(translate[1], height), distance(translate[2]));
  }
  if (style.rotate !== 'none' && style.rotate) {
    const parts = style.rotate.split(' ');
    const angle = parseFloat(parts.pop());
    const axes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    const axis = axes[parts[0]] ?? (parts.length ? parts.map(Number) : axes.z);
    matrix.rotateAxisAngleSelf(...axis, angle);
  }
  if (style.scale !== 'none' && style.scale) {
    const [x, y = x, z = 1] = style.scale.split(' ').map(Number);
    matrix.scaleSelf(x, y, z);
  }
  if (style.transform !== 'none') matrix.multiplySelf(new DOMMatrix(style.transform));
  matrix.translateSelf(-ox, -oy, -oz);
  const points = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => matrix.transformPoint({ x, y }));
  return { x: Math.min(...points.map(p => p.x / p.w)), y: Math.min(...points.map(p => p.y / p.w)) };
}

function anchor(copy, element, { x, y }) {
  const offset = transformOffset(element, computed(element));
  set(copy, {
    position: 'absolute', margin: '0', left: `${x - offset.x}px`, top: `${y - offset.y}px`,
    right: 'auto', bottom: 'auto',
  });
  if (computed(element).display === 'inline') copy.style.setProperty('display', 'inline-block');
}

async function fontReady(element, signal, visited = new Set()) {
  const doc = element.ownerDocument;
  if (!visited.has(doc)) {
    visited.add(doc);
    await waitFor(doc.fonts.ready, signal);
  }
  const frames = [];
  const visit = node => {
    if (node.localName === 'iframe' && node.contentDocument?.documentElement) frames.push(node.contentDocument.documentElement);
    for (const child of (node.shadowRoot ?? node).children) visit(child);
  };
  visit(element);
  await Promise.all(frames.filter(frame => !visited.has(frame.ownerDocument)).map(frame => fontReady(frame, signal, visited)));
}

function inspectContext(element, issues) {
  const style = computed(element);
  if (style.mixBlendMode !== 'normal' || style.backdropFilter !== 'none') {
    issues.add('The subject may blend differently when its surrounding backdrop is omitted.');
  }
  if (style.display === 'contents' || element.getClientRects().length > 1) {
    issues.add('A subject split across multiple layout boxes may wrap differently.');
  }
  if (element.namespaceURI === SVG && element.localName !== 'svg') {
    issues.add('An SVG fragment may need its containing SVG and definitions.');
  }
  if (element.matches(':modal, :popover-open, :fullscreen')) {
    issues.add('A top-layer element may lose its backdrop.');
  }
  for (let parent = parentOf(element); parent; parent = parentOf(parent)) {
    const style = computed(parent);
    if (hasTransform(style) || style.opacity !== '1' || style.filter !== 'none' || style.clipPath !== 'none' || style.maskImage !== 'none') {
      issues.add('An ancestor transform, effect, or clip may be missing from the isolated subject.');
      break;
    }
  }
}

/**
 * Draw a live element or viewport rectangle at a new pixel density. The page
 * keeps its styles, scroll, focus and state throughout the capture.
 */
export async function capture(target, { scale = 4, proxy = '/__dolly/proxy?url=', signal } = {}) {
  abort(signal);
  if (!finite(scale) || scale < 1 || scale > 8) throw new RangeError('Capture scale must be between 1 and 8.');
  const isElement = target?.nodeType === Node.ELEMENT_NODE;
  const element = isElement ? target : document.documentElement;
  if (!element.isConnected) throw new TypeError('Capture requires a connected element.');
  if (!isElement && (!target || ![target.x, target.y, target.width, target.height].every(finite))) {
    throw new TypeError('Provide an element or a rectangle in viewport CSS pixels.');
  }
  await fontReady(element, signal);
  // Sample canvases in the frame callbacks, before the drawing buffer is presented and cleared.
  await nextFrame(signal);
  await nextFrame(signal);

  const bounds = element.getBoundingClientRect();
  const { x, y, width, height } = isElement ? bounds : target;
  const pixelsWide = Math.round(width * scale);
  const pixelsHigh = Math.round(height * scale);
  if (pixelsWide <= 0 || pixelsHigh <= 0) throw new RangeError('The capture rectangle has no visible size.');
  if (pixelsWide > 32767 || pixelsHigh > 32767 || pixelsWide * pixelsHigh > 100_000_000) {
    throw new RangeError('The capture exceeds the canvas size limit.');
  }
  // Build in an inert document so custom elements and page scripts never run in the copy.
  const doc = element.ownerDocument.implementation.createHTMLDocument();
  const issues = new Set();
  const snapshot = {
    doc, scale, signal, issues, area: !isElement, subject: element, sourceDocument: element.ownerDocument,
    crop: { x, y, width, height }, pending: [], fonts: new Set(), roots: new Set(), pseudoRules: [],
    embed: assets(proxy, signal, issues),
  };
  const tree = cloneNode(element, snapshot);
  if (!tree) throw new RangeError('The subject is not displayed.');
  if (isElement) inspectContext(element, issues);
  anchor(tree, element, bounds);
  const [fontCss] = await Promise.all([fontRules(snapshot), ...snapshot.pending]);
  abort(signal);

  const view = element.ownerDocument.defaultView;
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('width', pixelsWide);
  svg.setAttribute('height', pixelsHigh);
  svg.setAttribute('viewBox', `${x} ${y} ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const object = doc.createElementNS(SVG, 'foreignObject');
  // The layout keeps its viewport coordinates while the SVG viewBox crops it.
  object.setAttribute('width', Math.max(view.innerWidth, x + width));
  object.setAttribute('height', Math.max(view.innerHeight, y + height));
  object.setAttribute('overflow', 'visible');
  const stage = set(doc.createElement('div'), {
    position: 'absolute', inset: '0', width: `${view.innerWidth}px`, height: `${view.innerHeight}px`,
    'color-scheme': view.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  });
  const css = doc.createElement('style');
  css.textContent = `${fontCss}\n${snapshot.pseudoRules.map(rule => rule()).join('\n')}`;
  stage.append(css, tree);
  object.append(stage);
  svg.append(object);
  svg.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:xlink', XLINK);
  const source = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  image.src = await waitFor(dataUrl(new Blob([source], { type: 'image/svg+xml;charset=utf-8' })), signal);
  await waitFor(image.decode(), signal);
  abort(signal);
  const canvas = element.ownerDocument.createElement('canvas');
  canvas.width = pixelsWide;
  canvas.height = pixelsHigh;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser could not allocate a capture canvas.');
  context.drawImage(image, 0, 0);
  return { canvas, width, height, scale, issues: [...issues] };
}
