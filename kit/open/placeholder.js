(() => {
  if (window.top !== window) return;

  function mount() {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:auto 16px 16px auto;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    const button = document.createElement('button');
    button.textContent = 'Take close-up';
    const message = document.createElement('div');
    message.setAttribute('role', 'status');
    message.style.cssText = 'font:13px sans-serif;color:white;background:#222;overflow-wrap:anywhere;max-width:400px';
    root.append(button, message);
    document.documentElement.append(host);

    button.addEventListener('click', () => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;cursor:crosshair;touch-action:none';
      const outline = document.createElement('div');
      outline.style.cssText = 'position:absolute;box-sizing:border-box;border:1px solid white;outline:1px solid black;pointer-events:none';
      overlay.append(outline);
      root.append(overlay);
      button.disabled = true;
      message.textContent = 'Drag an area. Press Escape to cancel.';

      let start;
      const rect = (event) => ({
        x: Math.min(start.x, event.clientX),
        y: Math.min(start.y, event.clientY),
        width: Math.abs(start.x - event.clientX),
        height: Math.abs(start.y - event.clientY),
      });
      const remove = () => {
        overlay.remove();
        window.removeEventListener('keydown', key, true);
      };
      const cancel = () => {
        remove();
        button.disabled = false;
        message.textContent = '';
      };
      const key = (event) => {
        if (event.key === 'Escape') cancel();
      };
      window.addEventListener('keydown', key, true);
      overlay.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        start = { x: event.clientX, y: event.clientY };
        overlay.setPointerCapture(event.pointerId);
      });
      overlay.addEventListener('pointermove', (event) => {
        if (!event.isPrimary || !start) return;
        const { x, y, width, height } = rect(event);
        Object.assign(outline.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
      });
      overlay.addEventListener('pointercancel', cancel);
      overlay.addEventListener('pointerup', async (event) => {
        if (!event.isPrimary || !start) return;
        const target = rect(event);
        if (target.width < 2 || target.height < 2) return cancel();
        remove();
        host.style.visibility = 'hidden';
        try {
          const { png } = await window.__dollyHost.capture(target, { scale: 4 });
          const { path } = await window.__dollyHost.save(png, document.title || location.hostname);
          message.textContent = `Saved ${path}`;
        } catch (error) {
          message.textContent = error.message;
        } finally {
          host.style.visibility = 'visible';
          button.disabled = false;
        }
      });
    });
  }

  document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
