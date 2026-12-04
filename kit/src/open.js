/*
 * The toolbar as one self-contained script, for `dolly open` to inject into
 * every page of its window. It mounts once, in the top frame, when the page
 * has a document to hold it.
 */
import { mount } from './core/index.js';

if (window.top === window) {
  const start = () => mount({ proxy: false });
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
}
