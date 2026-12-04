import { CLOSEUP } from '../../../engine/closeup-frame.mjs';
import { maxPickName } from '../../../engine/picks.mjs';
import css from './toolbar.css?inline';
import sans from '@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2?url';
import mono from '@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2?url';

const icon = (path) => `<svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const mark = icon('<path d="M2.5 7V3.5H6m8 0h3.5V7m0 6v3.5H14m-8 0H2.5V13"/><circle cx="10" cy="10" r="3.2"/>');
const close = icon('<path d="m6 6 8 8m0-8-8 8"/>');
const up = icon('<path d="M10 14V6m-3 3 3-3 3 3"/>');
const down = icon('<path d="M10 6v8m-3-3 3 3 3-3"/>');
const focus = icon('<path d="M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4m7-5v4m-2-2h4"/>');

let fonts;
function loadFonts() {
  fonts ??= Promise.all([
    new FontFace('Dolly Hanken', `url("${sans}")`, { weight: '100 900' }).load(),
    new FontFace('Dolly Mono', `url("${mono}")`).load(),
  ]).then((faces) => faces.forEach((face) => document.fonts.add(face))).catch(() => { fonts = null; });
}

/** The stylesheet and controls stay inside the toolbar's shadow root. */
export function view(shadow) {
  loadFonts();
  shadow.innerHTML = `
    <style>${css}</style>
    <div class="picker" id="picker" hidden tabindex="-1" aria-label="Pick a close-up. Arrow keys move between elements. Enter picks the element. Escape cancels."></div>
    <div id="outline" hidden aria-hidden="true"><span id="measure"></span></div>
    <div class="dock">
      <button id="toggle" class="toggle" type="button" aria-label="Open Dolly" aria-expanded="false" aria-controls="panel">${mark}</button>
      <aside id="panel" aria-label="Dolly close-up" hidden>
        <header>
          <span class="brand">${mark} Dolly</span>
          <button id="close" class="icon" type="button" aria-label="Close Dolly">${close}</button>
        </header>
        <div class="body">
          <div id="empty">
            <button id="start" class="primary" type="button">${focus} Pick a part</button>
            <p>Click an element or drag an area.</p>
          </div>
          <div id="picking" hidden>
            <p>Click an element or drag an area.</p>
            <p>Use arrow keys to move and Enter to pick.</p>
            <button id="cancel" type="button">Cancel</button>
          </div>
          <div id="editor" hidden>
            <div class="selection">
              <span id="subject"></span>
              <div class="navigation" role="group" aria-label="Move selection">
                <button id="parent" class="icon" type="button" aria-label="Select parent" title="Select parent (↑)">${up}</button>
                <button id="child" class="icon" type="button" aria-label="Select child" title="Select child (↓)">${down}</button>
              </div>
              <button id="repick" type="button">Pick again</button>
            </div>
            <div id="stage" class="stage" aria-busy="false">
              <img id="preview" alt="Close-up preview" hidden>
              <p id="preview-state" role="status"></p>
            </div>
            <div class="settings">
              <label for="look">Look</label>
              <select id="look"><option value="flat">Flat</option><option value="film">Film</option></select>
              <label for="size">Size</label>
              <select id="size">
                <option value="landscape">Landscape · 3840 × 2160</option>
                <option value="square">Square · 2160 × 2160</option>
                <option value="portrait">Portrait · 2160 × 2700</option>
              </select>
              <div id="flat" class="settings flat">
                <label for="background">Background</label>
                <select id="background">
                  <option value="dusk">Dusk</option><option value="ink">Ink</option>
                  <option value="paper">Paper</option><option value="wash">Wash</option>
                  <option value="colour">Colour</option><option value="gradient">Two colours</option>
                  <option value="image">Image</option>
                </select>
                <div id="colours" class="colours" hidden>
                  <input id="from" type="color" aria-label="First background colour">
                  <input id="to" type="color" aria-label="Second background colour">
                </div>
                <label id="image-label" for="image" class="image" hidden>
                  <span id="image-name">Drop or choose an image</span>
                  <input id="image" type="file" accept="image/*" aria-label="Choose a background image">
                </label>
                <label for="padding">Padding</label>
                <div class="padding"><input id="padding" type="number" min="0" max="${CLOSEUP.maxPadding}" step="1" placeholder="auto"><span>px</span></div>
                <label class="window"><input id="window" type="checkbox"> Window frame</label>
              </div>
            </div>
            <footer>
              <button id="save" class="primary" type="button" disabled>Save PNG</button>
              <button id="video" type="button" disabled hidden>Save video</button>
              <button id="copy" type="button" disabled>Copy PNG</button>
            </footer>
            <div class="pick-actions">
              <button id="keep" type="button">Keep</button>
              <button id="copy-pick" type="button">Copy pick</button>
              <button id="copy-agent" type="button">Copy for agent</button>
            </div>
            <p id="status" role="status"></p>
            <ul id="issues" hidden></ul>
          </div>
          <details id="kept">
            <summary id="kept-summary">Kept picks</summary>
            <p id="kept-empty" hidden>No kept picks yet.</p>
            <div id="kept-controls" hidden>
              <select id="kept-list" aria-label="Kept pick"></select>
              <form id="rename" class="pick-actions">
                <input id="pick-name" aria-label="Pick name" type="text" maxlength="${maxPickName}" required>
                <button type="submit">Rename</button>
              </form>
              <div class="pick-actions">
                <button id="reshoot" type="button">Re-shoot</button>
                <button id="delete-pick" type="button">Delete</button>
              </div>
              <div class="pick-actions">
                <button id="copy-kept" type="button">Copy pick</button>
                <button id="copy-kept-agent" type="button">Copy for agent</button>
              </div>
            </div>
          </details>
          <p id="pick-status" role="status"></p>
          <textarea id="pick-text" aria-label="Pick text" readonly hidden></textarea>
        </div>
      </aside>
    </div>`;
  return (id) => shadow.getElementById(id);
}
