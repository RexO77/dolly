import { changePicks, maxPickImage, picksDocument, picksEndpoint, validatePicks } from '../../../engine/picks.mjs';

const key = 'dolly.closeup.picks';

async function remote(change) {
  const response = await fetch(picksEndpoint, {
    ...(change ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) } : {}),
    cache: 'no-store',
  }).catch((error) => {
    if (change) throw error;
    return null;
  });
  if (response?.headers.get('X-Dolly-Picks') !== '1') return null;
  const doc = await response.json();
  if (!response.ok) throw new Error(doc.error);
  return validatePicks(doc);
}

export function pickStore() {
  const host = window.__dollyHost;
  let inVite;
  return async (change) => {
    if (host?.keep) {
      if (!change) return validatePicks(await host.picks());
      return validatePicks(await (change.action === 'keep' ? host.keep(change.pick) : host.editPick(change)));
    }
    if (inVite === undefined) {
      const doc = await remote();
      inVite = Boolean(doc);
      if (doc && !change) return doc;
    }
    if (inVite) {
      const doc = await remote(change);
      if (!doc) throw new Error('The Dolly picks endpoint is unavailable.');
      return doc;
    }
    const stored = localStorage.getItem(key);
    const doc = stored ? validatePicks(JSON.parse(stored)) : picksDocument();
    if (!change) return doc;
    const next = changePicks(doc, change);
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  };
}

export async function embedBackground(image) {
  const blob = await image;
  if (!blob) throw new Error('Choose a background image.');
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    if (Math.ceil(png.size / 3) * 4 > maxPickImage) throw new Error('Choose a smaller background image to keep this pick.');
    const bytes = new Uint8Array(await png.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  } finally {
    bitmap.close();
  }
}
