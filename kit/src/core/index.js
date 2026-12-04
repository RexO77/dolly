import { CLOSEUP } from '../../../engine/closeup-frame.mjs';
import { boxOf, createPicker, related, viewport } from './picker.js';
import { createRenderer } from './render.js';
import { view } from './view.js';

const key = 'dolly.closeup';
const defaults = {
  look: 'flat', background: CLOSEUP.background, size: 'landscape',
  padding: null, window: false, from: '#2a2733', to: '#0f0e12',
};
const mounts = new WeakMap();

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

  async function deliver(kind) {
    if (!ready || exportController) return;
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
        savedTo = await save(blob, `dolly-${look}.png`);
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
  return unmount;
}
