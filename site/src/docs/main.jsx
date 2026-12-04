/**
 * The docs' pages arrive prerendered; this wakes them up: the theme
 * switch, Copy on every code block, the "On this page" list that follows
 * the reading, the phone menu, search, and the live visuals beside the text.
 */
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/hanken-grotesk/wght.css';
import '@fontsource/dm-mono/latin-400.css';
import '@fontsource/dm-mono/latin-500.css';
import '../../../studio/src/styles/tokens.css';
import '../styles.css';
import './docs.css';
import { sound } from '../../../studio/src/ui/sound.js';
import { initSound } from '../hooks.js';
import { Search } from './Search.jsx';
import { Visual } from './visuals.jsx';
import { RailToc } from './RailToc.jsx';

initSound();

/* ── Theme: Night unless the visitor picked Light ── */
const themeButton = document.querySelector('[data-theme-toggle]');
const showTheme = () => {
  const light = document.documentElement.dataset.theme === 'light';
  themeButton?.setAttribute('aria-pressed', String(light));
  themeButton?.setAttribute('aria-label', light ? 'Light theme: switch to Night' : 'Night theme: switch to Light');
};
showTheme();
themeButton?.addEventListener('click', () => {
  const root = document.documentElement;
  const next = root.dataset.theme === 'light' ? 'dark' : 'light';
  root.classList.add('no-motion');
  root.dataset.theme = next;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('no-motion')));
  try {
    localStorage.setItem('dolly.theme', next);
  } catch {
    /* A private window: the choice lasts until the tab closes. */
  }
  sound.select();
  showTheme();
});

/* ── Copy on every code block ── */
document.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-copy]');
  if (!button) return;
  const text = button.parentElement.querySelector('pre').innerText.replace(/\n$/, '');
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return;
  }
  sound.select();
  button.classList.add('done');
  button.setAttribute('aria-label', 'Copied');
  setTimeout(() => {
    button.classList.remove('done');
    button.setAttribute('aria-label', 'Copy the code');
  }, 1500);
});

/* ── Copy the page's complete Markdown for an AI session ── */
const copyAI = document.querySelector('[data-copy-ai]');
const copyOpen = document.querySelector('[data-copy-ai-open]');
let copyReset;
let copying = false;
/* The write starts inside the click, with the Markdown still on its way, so a slow fetch cannot outlast the click's permission to write. */
const writeMarkdown = (markdown) => {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': markdown.then((text) => new Blob([text], { type: 'text/plain' })) })]);
  }
  return markdown.then((text) => navigator.clipboard.writeText(text));
};
copyAI?.addEventListener('click', async () => {
  if (copying) return;
  copying = true;
  clearTimeout(copyReset);
  const label = copyAI.querySelector('[data-copy-ai-label]');
  /* aria-disabled, not disabled: a disabled button drops keyboard focus to the page. */
  copyAI.setAttribute('aria-disabled', 'true');
  label.textContent = 'Copying…';
  const markdown = fetch(copyAI.dataset.copyAi).then((response) => {
    if (!response.ok) throw new Error(`Markdown request failed: ${response.status}`);
    return response.text();
  });
  try {
    await writeMarkdown(markdown);
    sound.select();
    copyAI.classList.add('done');
    if (copyOpen) copyOpen.hidden = true;
    label.textContent = 'Copied Markdown';
  } catch {
    label.textContent = 'Copy failed';
    if (copyOpen) copyOpen.hidden = false;
  } finally {
    copying = false;
    copyAI.removeAttribute('aria-disabled');
    copyReset = setTimeout(() => {
      copyAI.classList.remove('done');
      label.textContent = 'Copy for AI';
    }, 2200);
  }
});

/* ── The dotted path follows the reading position ── */
const toc = document.querySelector('.toc');
const tocItems = [...toc.querySelectorAll('li')].map((row) => {
  const link = row.querySelector('a');
  return { id: decodeURIComponent(link.hash.slice(1)), label: link.textContent, depth: row.classList.contains('d3') ? 1 : 0 };
});
if (tocItems.length) createRoot(toc).render(<RailToc items={tocItems} />);

/* ── The phone menu ── */
const menu = document.querySelector('[data-menu]');
const setMenu = (open) => {
  document.body.toggleAttribute('data-menu-open', open);
  menu?.setAttribute('aria-expanded', String(open));
};
menu?.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
document.getElementById('docs-nav')?.addEventListener('click', (e) => e.target.closest('a') && setMenu(false));
document.addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false));

/* ── Search and the visuals ── */
createRoot(document.getElementById('search-root')).render(<Search />);
for (const el of document.querySelectorAll('[data-visual]')) createRoot(el).render(<Visual name={el.dataset.visual} />);

/* The visuals change the page's height as they mount, which moves a linked heading away from the top: go back to it, unless the reader has scrolled since. */
let moved = false;
for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown']) addEventListener(type, () => (moved = true), { once: true, passive: true });
const toHash = () => {
  if (moved || !location.hash) return;
  document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
};
addEventListener('load', () => {
  toHash();
  setTimeout(toHash, 600);
});

/* The search key, as this machine writes it. */
if (!/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) for (const k of document.querySelectorAll('.mod-k')) k.textContent = 'Ctrl K';
