import { CLOSEUP, colourBackground } from '../../../engine/closeup-frame.mjs';
import { agentMarkdown, maxPickName, picksDocument, validatePick } from '../../../engine/picks.mjs';
import { pickElements, selectorFor } from '../../../engine/pick-selector.mjs';
import { embedBackground, pickStore } from './picks.js';
import { boxOf, createPicker, related, viewport } from './picker.js';
import { createRenderer } from './render.js';
import { view } from './view.js';

const key = 'dolly.closeup';
const defaults = {
  look: 'flat', background: CLOSEUP.background, size: 'landscape',
  padding: null, window: false, from: '#2a2733', to: '#0f0e12',
};
const mounts = new WeakMap();
const replayKey = key + '.replay';
const pickViewport = () => ({ width: innerWidth, height: innerHeight });
const colorScheme = () => matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

function draftPick(target, box) {
  const selector = target instanceof Element ? selectorFor(target) : undefined;
  const label = target instanceof Element
    ? target.getAttribute('aria-label') || target.getAttribute('data-testid') || target.id
      || (selector?.startsWith('role=') ? JSON.parse(selector.slice(5))[1] : target.localName)
    : 'Area';
  return {
    name: label.trim().replace(/\s+/g, ' ').slice(0, maxPickName) || 'Close-up',
    url: location.href, viewport: pickViewport(), colorScheme: colorScheme(),
    scroll: { x: scrollX, y: scrollY },
    ...(target instanceof Element ? { selector } : { area: box }),
  };
}

function loadChoices() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key)) }; }
  catch { return { ...defaults }; }
}

function storedImage() {
  try {
    const data = localStorage.getItem(key + '.image');
    return data ? fetch(data).then((response) => response.blob()).catch(() => null) : Promise.resolve(null);
  } catch { return Promise.resolve(null); }
}

/** Save through Dolly's window when there is one (it writes the file and returns its path), else download. */
async function save(blob, name) {
  const hostSave = typeof window !== 'undefined' ? window.__dollyHost?.save : undefined;
  if (!hostSave) {
    download(blob, name);
    return null;
  }
  const { path } = await hostSave(await base64(blob), name);
  return path;
}

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function coverPng(file, width, height) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = new OffscreenCanvas(width, height);
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    canvas.getContext('2d', { alpha: false }).drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h);
    return base64(await canvas.convertToBlob({ type: 'image/png' }));
  } finally {
    bitmap.close();
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Mount the toolbar. shortcut uses KeyboardEvent.code, key and modifier fields.
 * Pass false to disable it. proxy is the optional capture proxy URL.
 */
export function mount({ shortcut = { code: 'KeyD', altKey: true }, proxy } = {}) {
  if (typeof document === 'undefined') return () => {};
  if (mounts.has(document)) return () => {};

  const host = document.createElement('div');
  host.setAttribute('data-dolly-kit', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const $ = view(shadow);
  const video = window.__dollyHost?.video;
  $('video').hidden = !video;
  document.documentElement.append(host);
  const controller = new AbortController();
  const { signal } = controller;
  const on = (element, type, fn) => element.addEventListener(type, fn, { signal });
  const renderer = createRenderer(proxy);
  const choices = loadChoices();
  let image = storedImage();
  let pick;
  let draft;
  let kept = [];
  let busy = false;
  const store = pickStore();
  let lastFocus;
  let mode = 'closed';
  let previewController;
  let previewTimer;
  let previewUrl;
  let exportController;
  let ready = false;
  const picker = createPicker(host, $('picker'), $('outline'), $('measure'), select, signal);

  function show(next, focus = true) {
    if (mode === 'picking' && next !== 'picking') picker.stop();
    mode = next;
    $('panel').hidden = next === 'closed';
    $('toggle').hidden = next !== 'closed';
    $('toggle').setAttribute('aria-expanded', String(next !== 'closed'));
    $('empty').hidden = next !== 'empty';
    $('picking').hidden = next !== 'picking';
    $('editor').hidden = next !== 'editor';
    $('kept').hidden = next === 'picking';
    if (!focus) return;
    if (next === 'picking') picker.start(pick instanceof Element ? pick : lastFocus);
    else $({ closed: 'toggle', empty: 'start', editor: 'repick' }[next]).focus({ preventScroll: true });
  }

  function toggle() {
    if (mode === 'closed') {
      if (document.activeElement !== host) lastFocus = document.activeElement;
      show(pick ? 'editor' : 'empty');
    } else {
      show('closed');
      if (lastFocus?.isConnected && ![document.body, document.documentElement].includes(lastFocus)) lastFocus.focus({ preventScroll: true });
    }
  }

  function settings() {
    const [width, height] = CLOSEUP.sizes[choices.size] ?? CLOSEUP.sizes.landscape;
    let background = choices.background;
    if (background === 'colour') background = choices.from;
    if (background === 'gradient') background = choices.from + ',' + choices.to;
    if (background === 'image') background = CLOSEUP.background;
    return { look: choices.look, width, height, background, padding: choices.padding, window: choices.window };
  }

  function describe() {
    const box = boxOf(pick);
    $('subject').textContent = `${pick instanceof Element ? pick.localName : 'Area'} · ${Math.round(box.w)} × ${Math.round(box.h)}`;
    $('parent').disabled = !related(pick, 'ArrowUp');
    $('child').disabled = !related(pick, 'ArrowDown');
    $('parent').parentElement.hidden = !(pick instanceof Element);
  }

  function select(target, focus = true) {
    const box = boxOf(target);
    if (box.w < 1 || box.h < 1) return;
    pick = target;
    draft = draftPick(target, box);
    pickStatus(target instanceof Element && !draft.selector ? 'This element has no unique selector. Drag an area to keep this view.' : '');
    renderer.clear();
    describe();
    show('editor', focus);
    schedulePreview(true);
  }

  function move(direction) {
    const next = related(pick, direction);
    if (next) {
      const focused = shadow.activeElement;
      select(next, false);
      if (focused?.disabled) $('repick').focus({ preventScroll: true });
    }
  }

  function updateFields() {
    for (const field of ['look', 'size', 'background', 'padding', 'from', 'to']) $(field).value = choices[field];
    $('window').checked = choices.window;
    $('flat').hidden = choices.look === 'film';
    $('colours').hidden = !['colour', 'gradient'].includes(choices.background);
    $('to').hidden = choices.background !== 'gradient';
    $('image-label').hidden = choices.background !== 'image';
  }

  function storeChoices() {
    try { localStorage.setItem(key, JSON.stringify(choices)); } catch { /* Storage can be disabled. */ }
  }

  function actions() {
    $('save').disabled = $('copy').disabled = $('video').disabled = !ready || Boolean(exportController);
  }

  function applyIssues(issues) {
    const list = $('issues');
    list.replaceChildren(...issues.map((issue) => {
      const li = document.createElement('li');
      li.textContent = issue;
      return li;
    }));
    list.hidden = !issues.length;
  }

  async function renderSnapshot(ratio, job) {
    const opts = settings();
    const background = opts.look === 'flat' && choices.background === 'image' ? await image : null;
    if (opts.look === 'flat' && choices.background === 'image' && !background) throw new Error('Choose a background image.');
    const subject = boxOf(job.pick);
    if (subject.w < 1 || subject.h < 1 || (job.pick instanceof Element && !job.pick.isConnected)) throw new Error('Pick a visible part of the page.');
    return renderer.render(job.pick, subject, viewport(), opts, ratio, background, job.controller.signal);
  }

  function schedulePreview(newPick = false) {
    if (!pick) return;
    previewController?.abort();
    clearTimeout(previewTimer);
    previewController = new AbortController();
    const job = { pick, controller: previewController };
    const { signal: previewSignal } = previewController;
    ready = false;
    actions();
    if (newPick) {
      $('preview').hidden = true;
      applyIssues([]);
      $('status').textContent = '';
    }
    $('preview-state').textContent = 'Rendering preview…';
    $('stage').setAttribute('aria-busy', 'true');
    previewTimer = setTimeout(async () => {
      const opts = settings();
      $('stage').style.setProperty('--ratio', String(opts.width / opts.height));
      try {
        const { blob, issues } = await renderSnapshot(640 / Math.max(opts.width, opts.height), job);
        if (previewSignal.aborted) return;
        const url = URL.createObjectURL(blob);
        URL.revokeObjectURL(previewUrl);
        previewUrl = url;
        $('preview').src = url;
        $('preview').hidden = false;
        $('preview-state').textContent = '';
        applyIssues(issues);
        ready = true;
      } catch (error) {
        if (previewSignal.aborted) return;
        $('preview').hidden = true;
        $('preview-state').textContent = error.message || 'Could not render the preview.';
      } finally {
        if (!previewSignal.aborted) {
          $('stage').setAttribute('aria-busy', 'false');
          actions();
        }
      }
    }, newPick ? 0 : 100);
  }

  function change(field) {
    const input = $(field);
    choices[field] = input.type === 'checkbox' ? input.checked : input.value;
    /* Empty is auto: the padding follows the part's size. */
    if (field === 'padding') choices.padding = input.value === '' ? null : Math.round(Math.max(0, Math.min(CLOSEUP.maxPadding, Number(input.value) || 0)));
    storeChoices();
    updateFields();
    schedulePreview();
  }

  async function setImage(file) {
    if (!file) return;
    const selected = createImageBitmap(file).then((bitmap) => {
      bitmap.close();
      return file;
    }).catch(() => null);
    image = selected;
    choices.background = 'image';
    updateFields();
    storeChoices();
    $('image-name').textContent = file.name;
    schedulePreview();
    const blob = await selected;
    if (image !== selected || signal.aborted) return;
    try { localStorage.removeItem(key + '.image'); } catch { /* Storage can be disabled. */ }
    if (!blob) {
      $('image-name').textContent = 'Drop or choose an image';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (image !== selected || signal.aborted) return;
      try { localStorage.setItem(key + '.image', reader.result); } catch { /* The image can exceed the page's quota. */ }
    };
    reader.readAsDataURL(blob);
  }

  async function deliver(kind, filename, replay = false) {
    if ((!ready && !replay) || exportController) return;
    if (kind === 'copy' && (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')) {
      $('status').textContent = 'Image copy needs clipboard access. Save the PNG instead.';
      return;
    }
    exportController = new AbortController();
    const job = { pick, controller: exportController };
    const look = choices.look;
    let savedTo = null;
    actions();
    if (kind === 'video') {
      $('status').textContent = 'Rendering video…';
      const { signal: exporting } = exportController;
      window.addEventListener('dolly:video-progress', ({ detail }) => {
        $('status').textContent = detail === 100 ? 'Saving video…' : `Rendering video… ${detail}%`;
      }, { signal: exporting });
      try {
        const { x, y, w, h } = boxOf(job.pick);
        if (w < 1 || h < 1 || (job.pick instanceof Element && !job.pick.isConnected)) throw new Error('Pick a visible part of the page.');
        const { width, height, ...opts } = settings();
        opts.size = choices.size;
        if (look === 'flat' && choices.background === 'image') {
          const file = await image;
          if (!file) throw new Error('Choose a background image.');
          opts.backgroundPng = await coverPng(file, width, height);
        }
        exporting.throwIfAborted();
        const { path } = await video({ x, y, width: w, height: h }, opts);
        $('status').textContent = `Saved to ${path}`;
      } catch (error) {
        $('status').textContent = error.message || 'Could not export the video.';
      } finally {
        exportController.abort();
        exportController = null;
        actions();
      }
      return;
    }
    $('status').textContent = 'Rendering full size…';
    const output = renderSnapshot(1, job);
    output.catch(() => {});
    try {
      if (kind === 'copy') {
        // Start the write during the click. The clipboard waits for the worker's PNG.
        const png = output.then(({ blob }) => blob);
        png.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      } else {
        const { blob } = await output;
        savedTo = await save(blob, filename ?? `dolly-${look}.png`);
      }
      $('status').textContent = kind === 'copy' ? 'Copied PNG.' : savedTo ? `Saved to ${savedTo}` : 'PNG saved.';
    } catch (error) {
      $('status').textContent = error.name === 'NotAllowedError'
        ? 'Clipboard access was denied. Save the PNG instead.'
        : error.message || 'Could not export the PNG.';
    } finally {
      exportController = null;
      actions();
    }
  }

  function pickStatus(message, error = false) {
    $('pick-status').textContent = message;
    $('pick-status').toggleAttribute('data-error', error);
    $('pick-text').hidden = true;
  }

  async function pickJob(run, clear = true) {
    if (busy) return;
    busy = true;
    if (clear) pickStatus('');
    try {
      await run();
    } catch (error) {
      pickStatus(error.message || 'Could not use this pick.', true);
    } finally {
      busy = false;
    }
  }

  const selectedPick = () => kept.find(({ id }) => id === $('kept-list').value);

  function showKept(doc, id = $('kept-list').value) {
    kept = doc.picks;
    $('kept-list').replaceChildren(...kept.map((item) => new Option(item.name, item.id)));
    if (kept.some((item) => item.id === id)) $('kept-list').value = id;
    $('pick-name').value = selectedPick()?.name ?? '';
    $('kept-empty').hidden = kept.length > 0;
    $('kept-controls').hidden = !kept.length;
  }

  async function currentPick() {
    if (!draft) throw new Error('Pick a part of the page first.');
    if (pick instanceof Element) {
      const hits = draft.selector ? pickElements({ selector: draft.selector }) : [];
      if (hits.length !== 1 || hits[0] !== pick) throw new Error('This element has no unique selector. Drag an area to keep this view.');
    }
    const opts = settings();
    const sourceImage = image;
    const item = {
      ...draft,
      /* The page as it is now, not as it was when the part was picked: a scroll or resize since then is what the preview shows. */
      url: location.href, viewport: pickViewport(), colorScheme: colorScheme(), scroll: { x: scrollX, y: scrollY },
      id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join(''),
      choices: { look: opts.look, background: opts.background, padding: opts.padding, window: opts.window, size: choices.size },
    };
    if (choices.background === 'image') {
      item.choices.background = 'image';
      item.choices.image = await embedBackground(sourceImage);
    }
    return validatePick(item);
  }

  async function copyPick(item, forAgent) {
    const text = forAgent ? agentMarkdown(item) : JSON.stringify(picksDocument([item]), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      pickStatus(forAgent ? 'Copied for your agent.' : 'Copied pick JSON.');
    } catch {
      pickStatus('Clipboard access is unavailable. Copy the text below.');
      $('pick-text').value = text;
      $('pick-text').hidden = false;
      $('pick-text').focus();
      $('pick-text').select();
    }
  }

  async function reshoot(item) {
    if (exportController) throw new Error('Wait for the current PNG to finish.');
    const { width, height } = pickViewport();
    if (item.viewport.width !== width || item.viewport.height !== height || item.colorScheme !== colorScheme()) {
      throw new Error(`Use a ${item.viewport.width} × ${item.viewport.height} viewport in ${item.colorScheme} mode, or use Copy for agent.`);
    }
    if (location.href !== item.url) {
      if (new URL(item.url).origin !== location.origin) throw new Error('Open the saved page first, or use Copy for agent.');
      sessionStorage.setItem(replayKey, JSON.stringify({ id: item.id, url: item.url }));
      if (new URL(item.url).hash !== location.hash && item.url.split('#')[0] === location.href.split('#')[0]) {
        location.replace(item.url);
        location.reload();
      } else location.assign(item.url);
      return;
    }
    window.scrollTo({ left: item.scroll.x, top: item.scroll.y, behavior: 'instant' });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    let target;
    if (item.selector) {
      const hits = pickElements({ selector: item.selector });
      if (hits.length !== 1) throw new Error(`${item.name}: selector "${item.selector}" matched ${hits.length} elements.`);
      [target] = hits;
    } else {
      target = { x: item.area.x, y: item.area.y, width: item.area.w, height: item.area.h };
    }
    const box = boxOf(target);
    if (box.w < 1 || box.h < 1) throw new Error(`${item.name} is off the page.`);
    const { background, image: png, look, padding, size, window: frame } = item.choices;
    Object.assign(choices, { look, padding, size, window: frame });
    if (background.includes('#')) {
      const hex = (rgb) => '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('');
      const { from, to } = colourBackground(background);
      Object.assign(choices, { background: background.includes(',') ? 'gradient' : 'colour', from: hex(from), to: hex(to) });
    } else choices.background = background;
    if (png) {
      image = fetch(`data:image/png;base64,${png}`).then((response) => response.blob());
      $('image-name').textContent = 'Kept background image';
      await image;
    }
    updateFields();
    select(target);
    const name = item.name.replace(/[^\p{L}\p{N} -]+/gu, '').trim() || 'closeup';
    await deliver('save', `${name}.png`, true);
  }

  on($('kept'), 'toggle', () => {
    if ($('kept').open && !busy) pickJob(async () => showKept(await store()), false);
  });
  on($('kept-list'), 'change', () => { $('pick-name').value = selectedPick().name; });
  on($('keep'), 'click', () => pickJob(async () => {
    const item = await currentPick();
    showKept(await store({ action: 'keep', pick: item }), item.id);
    $('kept').open = true;
    pickStatus(`Kept "${item.name}".`);
  }));
  on($('rename'), 'submit', (event) => {
    event.preventDefault();
    void pickJob(async () => {
      const name = $('pick-name').value.trim();
      showKept(await store({ action: 'rename', id: selectedPick().id, name }));
      pickStatus(`Renamed to "${name}".`);
      $('pick-name').focus({ preventScroll: true });
    });
  });
  on($('delete-pick'), 'click', () => pickJob(async () => {
    const { id, name } = selectedPick();
    showKept(await store({ action: 'delete', id }));
    pickStatus(`Deleted "${name}".`);
    $('kept-summary').focus({ preventScroll: true });
  }));
  for (const [id, forAgent] of [['copy-pick', false], ['copy-agent', true], ['copy-kept', false], ['copy-kept-agent', true]]) {
    on($(id), 'click', () => pickJob(async () => copyPick(id.startsWith('copy-kept') ? selectedPick() : await currentPick(), forAgent)));
  }
  on($('reshoot'), 'click', () => pickJob(() => reshoot(selectedPick())));

  function resumePick() {
    let pending;
    try {
      pending = JSON.parse(sessionStorage.getItem(replayKey));
      if (pending?.url !== location.href) return;
      sessionStorage.removeItem(replayKey);
    } catch { return; }
    const run = () => pickJob(async () => {
      show('empty');
      showKept(await store(), pending.id);
      $('kept').open = true;
      const item = kept.find(({ id }) => id === pending.id);
      if (!item) throw new Error('The kept pick is missing.');
      await reshoot(item);
    });
    if (document.readyState === 'complete') void run();
    else window.addEventListener('load', run, { once: true, signal });
  }

  for (const field of Object.keys(defaults)) on($(field), 'change', () => change(field));
  on($('image'), 'change', (event) => {
    setImage(event.target.files[0]);
    event.target.value = '';
  });
  on($('image-label'), 'dragover', (event) => event.preventDefault());
  on($('image-label'), 'drop', (event) => { event.preventDefault(); setImage(event.dataTransfer.files[0]); });
  const refresh = () => {
    if (mode !== 'editor') return;
    describe();
    schedulePreview();
  };
  on(window, 'resize', refresh);
  window.addEventListener('scroll', refresh, { capture: true, passive: true, signal });
  on($('toggle'), 'click', toggle);
  on($('close'), 'click', toggle);
  on($('start'), 'click', () => show('picking'));
  on($('repick'), 'click', () => show('picking'));
  on($('cancel'), 'click', () => show(pick ? 'editor' : 'empty'));
  on($('parent'), 'click', () => move('ArrowUp'));
  on($('child'), 'click', () => move('ArrowDown'));
  on($('save'), 'click', () => deliver('save'));
  on($('video'), 'click', () => deliver('video'));
  on($('copy'), 'click', () => deliver('copy'));
  on($('editor'), 'keydown', (event) => {
    if (event.key.startsWith('Arrow') && !event.target.matches('select, input')) {
      event.preventDefault();
      move(event.key);
    }
  });
  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.isComposing) return;
    const match = shortcut && Object.entries(shortcut).every(([name, value]) => event[name] === value)
      && ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].every((name) => event[name] === Boolean(shortcut[name]));
    if (match) {
      event.preventDefault();
      event.stopPropagation();
      toggle();
    } else if (event.key === 'Escape' && mode !== 'closed') {
      event.preventDefault();
      event.stopPropagation();
      if (mode === 'picking') show(pick ? 'editor' : 'empty');
      else toggle();
    }
  }, { capture: true, signal });

  updateFields();
  const originalImage = image;
  image.then((blob) => {
    if (blob && image === originalImage && !signal.aborted) $('image-name').textContent = 'Drop or choose another image';
  });
  const unmount = () => {
    controller.abort();
    clearTimeout(previewTimer);
    previewController?.abort();
    exportController?.abort();
    URL.revokeObjectURL(previewUrl);
    host.remove();
    mounts.delete(document);
  };
  mounts.set(document, unmount);
  resumePick();
  return unmount;
}
