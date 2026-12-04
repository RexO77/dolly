import { clampRect } from '../../../engine/closeup-frame.mjs';

export const viewport = () => ({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight });

export function boxOf(target) {
  const { x, y, width, height } = target instanceof Element ? target.getBoundingClientRect() : target;
  return clampRect({ x, y, w: width, h: height }, viewport());
}

export function related(target, key) {
  if (!(target instanceof Element)) return null;
  const parent = target.parentElement ?? target.getRootNode().host;
  const children = target.shadowRoot?.children ?? target.children;
  const firstChild = Array.from(children).find((child) => child.getBoundingClientRect().width > 0 && child.getBoundingClientRect().height > 0);
  return { ArrowUp: parent, ArrowDown: firstChild, ArrowLeft: target.previousElementSibling, ArrowRight: target.nextElementSibling }[key] ?? null;
}

export function createPicker(host, surface, outline, label, done, signal) {
  let target;
  let start;
  let pointer;
  let drag;
  let sample;

  function show(next) {
    target = next;
    const box = next && boxOf(next);
    outline.hidden = !box || box.w <= 0 || box.h <= 0;
    if (outline.hidden) return;
    Object.assign(outline.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
    label.textContent = `${Math.round(box.w)} × ${Math.round(box.h)}`;
    label.style.top = box.y >= 26 ? '-24px' : 'calc(100% + 4px)';
    label.style.left = Math.min(0, viewport().w - box.x - label.offsetWidth - 4) + 'px';
  }

  function under(x, y) {
    let node = document.elementsFromPoint(x, y).find((element) => element !== host);
    while (node?.shadowRoot) {
      const inner = node.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === node) break;
      node = inner;
    }
    return node;
  }

  function update(x, y) {
    sample = { x, y };
    if (start && (drag || Math.hypot(x - start.x, y - start.y) >= 5)) {
      drag = {
        x: Math.min(x, start.x), y: Math.min(y, start.y),
        width: Math.abs(x - start.x), height: Math.abs(y - start.y),
      };
    }
    show(drag ?? under(x, y));
  }

  function resetPointer() {
    if (pointer != null && surface.hasPointerCapture(pointer)) surface.releasePointerCapture(pointer);
    pointer = start = drag = null;
  }

  surface.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointer != null) return;
    event.preventDefault();
    surface.focus({ preventScroll: true });
    pointer = event.pointerId;
    surface.setPointerCapture(pointer);
    start = { x: event.clientX, y: event.clientY };
    update(event.clientX, event.clientY);
  }, { signal });
  surface.addEventListener('pointermove', (event) => {
    if (pointer == null || pointer === event.pointerId) update(event.clientX, event.clientY);
  }, { signal });
  surface.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointer) return;
    update(event.clientX, event.clientY);
    const picked = target;
    resetPointer();
    if (picked) done(picked);
  }, { signal });
  surface.addEventListener('pointercancel', resetPointer, { signal });
  surface.addEventListener('lostpointercapture', resetPointer, { signal });
  surface.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && target) {
      event.preventDefault();
      done(target);
    } else if (event.key.startsWith('Arrow')) {
      const next = related(target, event.key);
      event.preventDefault();
      if (next) show(next);
    }
  }, { signal });
  window.addEventListener('scroll', () => {
    if (!surface.hidden && sample) update(sample.x, sample.y);
  }, { capture: true, passive: true, signal });

  return {
    start(initial) {
      sample = null;
      surface.hidden = false;
      show(initial ?? document.body);
      surface.focus({ preventScroll: true });
    },
    stop() {
      resetPointer();
      surface.hidden = true;
      show(null);
    },
  };
}
