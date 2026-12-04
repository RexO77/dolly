import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pickElements, selectorFor } from '../engine/pick-selector.mjs';
import { readPicks, updatePicks } from '../engine/picks-file.mjs';
import { agentMarkdown, changePicks, picksDocument, validatePicks } from '../engine/picks.mjs';

const item = {
  id: 'a1',
  name: 'Issue filters',
  url: 'http://localhost:5190/?dolly',
  selector: '[data-testid="issue-filters"]',
  viewport: { width: 1280, height: 800 },
  colorScheme: 'dark',
  scroll: { x: 0, y: 24 },
  choices: { look: 'flat', background: '#111,#222', size: 'square', window: true, padding: 8 },
};

function fixture() {
  const matches = new Map();
  const root = { getElementById: () => null, querySelectorAll: (selector) => matches.get(selector) ?? [] };
  const node = (localName, attrs = {}, parentElement = null, textContent = '') => {
    const el = {
      localName, parentElement, children: [], textContent,
      getRootNode: () => root,
      getAttribute: (name) => attrs[name] ?? null,
    };
    parentElement?.children.push(el);
    return el;
  };
  return { root, matches, node };
}

test('pick selectors prefer test ID, then ID, then label, and require exactly the picked element', () => {
  const { root, matches, node } = fixture();
  const target = node('button', { 'data-testid': 'filters', id: 'menu', 'aria-label': 'Open' });
  const other = node('button', { 'data-testid': 'filters', id: 'menu' });
  matches.set('[data-testid="filters"]', [target]);
  matches.set('[id="menu"]', [target]);
  matches.set('[aria-label="Open"]', [target]);
  assert.equal(selectorFor(target, root), '[data-testid="filters"]');
  matches.set('[data-testid="filters"]', [target, other]);
  assert.equal(selectorFor(target, root), '[id="menu"]');
  matches.set('[id="menu"]', [other]);
  assert.equal(selectorFor(target, root), '[aria-label="Open"]');
});

test('role and name match uniquely or give way to a short path', () => {
  const { root, matches, node } = fixture();
  const group = node('section', { id: 'filters' });
  const first = node('button', {}, group, '   Open\n issues  ');
  const second = node('button', {}, group, 'Open issues');
  const roleQuery = '[role],button,a[href],input,select,textarea,img,h1,h2,h3,h4,h5,h6';
  const role = 'role=["button","Open issues"]';
  matches.set(roleQuery, [first]);
  assert.equal(selectorFor(first, root), role);
  matches.set(roleQuery, [first, second]);
  assert.deepEqual(pickElements({ selector: role, root }), [first, second]);
  matches.set('button:nth-of-type(2)', [first, second]);
  matches.set('[id="filters"] > button:nth-of-type(2)', [second]);
  assert.equal(selectorFor(second, root), '[id="filters"] > button:nth-of-type(2)');
  matches.delete('[id="filters"] > button:nth-of-type(2)');
  assert.equal(selectorFor(second, root), null);
});

test('pick attribute selectors escape quotes and backslashes', () => {
  const { root, matches, node } = fixture();
  const target = node('button', { 'data-testid': 'a"b\\c' });
  const selector = '[data-testid="a\\22 b\\5c c"]';
  matches.set(selector, [target]);
  assert.equal(selectorFor(target, root), selector);
});

test('a picks file validates its version, IDs, subject and saved choices', () => {
  const doc = picksDocument([item]);
  assert.equal(validatePicks(doc), doc);
  assert.throws(() => validatePicks({ ...doc, version: 2 }), /Unsupported picks version/);
  assert.throws(() => validatePicks(picksDocument([item, item])), /Duplicate pick id/);
  const area = { x: 0, y: 20, w: 200, h: 40 };
  assert.doesNotThrow(() => validatePicks(picksDocument([{ ...item, selector: undefined, area }])));
  assert.throws(() => validatePicks(picksDocument([{ ...item, area }])), /Invalid selector.*Issue filters/);
  assert.throws(() => validatePicks(picksDocument([{ ...item, selector: undefined, area: { ...area, y: 800 } }])), /Invalid area/);
  assert.throws(() => validatePicks(picksDocument([{ ...item, choices: { ...item.choices, size: 'constructor' } }])), /Invalid size/);
  assert.throws(() => validatePicks(picksDocument([{ ...item, url: 'https://user:secret@example.com/' }])), /Invalid page URL/);
});

test('agent Markdown names the page and selector and embeds the exact replay input', () => {
  const md = agentMarkdown(item);
  assert.match(md, /Selector .*data-testid="issue-filters"/);
  assert.ok(md.includes(item.url));
  assert.match(md, /dolly closeup --picks - <<'DOLLY_PICK'/);
  assert.deepEqual(JSON.parse(md.split('\n').find((line) => line.startsWith('{'))), picksDocument([item]));
  const area = { ...item, selector: undefined, area: { x: 4, y: 8, w: 40, h: 80 } };
  assert.match(agentMarkdown(area), /Area `4,8,40,80` in viewport pixels/);
  const image = { ...item, choices: { ...item.choices, background: 'image', image: 'iVBORw0KGgoA' } };
  assert.match(agentMarkdown(image), /dolly closeup --picks dolly-pick.json/);
  assert.ok(!agentMarkdown(image).includes(image.choices.image));
});

test('keep, rename and delete persist independent picks and respect the origin', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dolly-picks-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'picks.json');
  const other = { ...item, id: 'b1', url: 'https://example.com' };
  await Promise.all([item, other].map((pick) => updatePicks(file, { action: 'keep', pick })));
  assert.equal(readPicks(file).picks.length, 2);
  assert.throws(() => changePicks(readPicks(file), { action: 'rename', id: 'a1', name: ' ' }), /Invalid name/);
  await assert.rejects(updatePicks(file, { action: 'delete', id: 'b1' }, 'http://localhost:5190'), /missing/);
  await updatePicks(file, { action: 'rename', id: 'a1', name: 'Filters' }, 'http://localhost:5190');
  assert.equal(readPicks(file).picks.find(({ id }) => id === 'a1').name, 'Filters');
  await updatePicks(file, { action: 'delete', id: 'a1' }, 'http://localhost:5190');
  assert.deepEqual(readPicks(file).picks, [other]);
});
