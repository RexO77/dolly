import { CLOSEUP, colourBackground } from './closeup-frame.mjs';

export const picksVersion = 1;
export const maxPickName = 60;
export const maxPickImage = 8 * 1024 * 1024;
export const picksEndpoint = '/__dolly/picks';
export const picksDocument = (picks = []) => ({ version: picksVersion, picks });
const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const integer = (n, min, max) => Number.isInteger(n) && between(n, min, max);
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;

export function validatePick(pick) {
  const fail = (field) => { throw new Error(`Invalid ${field} for pick "${text(pick?.name, maxPickName) ? pick.name : 'unnamed'}".`); };
  if (!text(pick?.name, maxPickName) || /[\r\n]/.test(pick.name)) fail('name');
  if (!text(pick.id, 80) || !/^[\w-]+$/.test(pick.id)) fail('id');
  const url = text(pick.url, 8192) && URL.parse(pick.url);
  if (!url || !['http:', 'https:', 'file:'].includes(url.protocol) || url.username || url.password) fail('page URL');
  const { selector, area, viewport, scroll, colorScheme, choices } = pick;
  if (selector !== undefined) {
    if (area !== undefined || !text(selector, 4096)) fail('selector');
  } else if (!area || ![area.x, area.y, area.w, area.h].every(Number.isFinite)
      || area.x < 0 || area.y < 0 || area.w < 1 || area.h < 1) fail('area');
  if (!integer(viewport?.width, 1, CLOSEUP.maxCapture) || !integer(viewport?.height, 1, CLOSEUP.maxCapture)) fail('viewport');
  if (area && (area.x + area.w > viewport.width || area.y + area.h > viewport.height)) fail('area');
  if (!Number.isFinite(scroll?.x) || !Number.isFinite(scroll?.y)) fail('scroll position');
  if (!['light', 'dark'].includes(colorScheme)) fail('colour scheme');
  if (!['flat', 'film'].includes(choices?.look)) fail('look');
  if (typeof choices.size !== 'string' || !Object.hasOwn(CLOSEUP.sizes, choices.size)) fail('size');
  if (choices.padding !== null && !integer(choices.padding, 0, 256)) fail('padding');
  if (typeof choices.window !== 'boolean') fail('window frame');
  if (choices.background === 'image') {
    if (!text(choices.image, maxPickImage) || !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(choices.image)) fail('background image');
  } else if (typeof choices.background !== 'string' || !colourBackground(choices.background) || choices.image !== undefined) fail('background');
  return pick;
}

export function validatePicks(doc) {
  if (doc?.version !== picksVersion) throw new Error(`Unsupported picks version "${doc?.version}". Expected ${picksVersion}.`);
  if (!Array.isArray(doc.picks)) throw new Error('Expected a picks array.');
  const ids = new Set();
  for (const pick of doc.picks) {
    validatePick(pick);
    if (ids.has(pick.id)) throw new Error(`Duplicate pick id "${pick.id}".`);
    ids.add(pick.id);
  }
  return doc;
}

export function changePicks(doc, change) {
  if (change?.action === 'keep') {
    const pick = validatePick(change.pick);
    return picksDocument([...doc.picks.filter(({ id }) => id !== pick.id), pick]);
  }
  const before = doc.picks.find(({ id }) => id === change?.id);
  if (!before) throw new Error('This pick is missing. Reopen Kept picks to refresh the list.');
  if (change.action === 'delete') return picksDocument(doc.picks.filter((pick) => pick !== before));
  if (change.action === 'rename') {
    const renamed = validatePick({ ...before, name: change.name });
    return picksDocument(doc.picks.map((pick) => pick === before ? renamed : pick));
  }
  throw new Error('Unknown pick action.');
}

// Code spans with a longer delimiter keep selector punctuation and names readable.
function codeSpan(value) {
  const line = value.replace(/[\r\n]/g, ' ');
  const fence = '`'.repeat(1 + Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length)));
  const padded = /^[` ]|[` ]$/.test(line) ? ' ' + line + ' ' : line;
  return fence + padded + fence;
}

export function agentMarkdown(pick) {
  const subject = pick.selector ? `Selector ${codeSpan(pick.selector)}`
    : `Area ${codeSpan(['x', 'y', 'w', 'h'].map((key) => pick.area[key]).join(','))} in viewport pixels`;
  const image = pick.choices.background === 'image';
  const instruction = image ? 'Save the Copy pick JSON as `dolly-pick.json`, then run:' : '';
  const shell = image ? 'dolly closeup --picks dolly-pick.json'
    : "dolly closeup --picks - <<'DOLLY_PICK'\n" + JSON.stringify(picksDocument([pick])) + '\nDOLLY_PICK';
  return [
    `Close-up ${codeSpan(pick.name)}`, '',
    `- ${subject}`, `- Page ${codeSpan(pick.url)}`, '',
    ...(instruction ? [instruction, ''] : []),
    '```sh', shell, '```', '',
  ].join('\n');
}
