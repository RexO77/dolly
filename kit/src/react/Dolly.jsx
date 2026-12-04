import { useEffect } from 'react';
import { mount } from '../core/index.js';

function production() {
  try { return process.env.NODE_ENV === 'production'; }
  catch { return globalThis.location?.hostname !== 'localhost'; }
}

/** Mount Dolly in development. Pass force to show it in a production build. */
export function Dolly({ force = false, shortcut, proxy } = {}) {
  useEffect(() => {
    if (force || !production()) return mount({ shortcut, proxy });
  }, [force, shortcut, proxy]);
  return null;
}
