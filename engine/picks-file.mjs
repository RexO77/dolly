import { mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readJson, writeJson } from './files.mjs';
import { changePicks, picksDocument, validatePicks } from './picks.mjs';

export function readPicks(file) {
  try {
    return validatePicks(readJson(file));
  } catch (error) {
    if (error.code === 'ENOENT') return picksDocument();
    throw error;
  }
}

/** Serialize updates across Dolly windows sharing an output directory. */
export async function updatePicks(file, change, origin) {
  await mkdir(dirname(file), { recursive: true });
  const lock = file + '.lock';
  let handle;
  for (let attempt = 0; ; attempt += 1) {
    try {
      handle = await open(lock, 'wx', 0o600);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (attempt === 40) throw new Error('The picks file is locked. Close other Dolly windows and check for a leftover lock beside the picks file.', { cause: error });
      await setTimeout(50);
    }
  }
  try {
    const before = readPicks(file);
    const owns = (pick) => origin === undefined || URL.parse(pick?.url)?.origin === origin;
    if (change?.action === 'keep' && !owns(change.pick)) throw new Error('Keep picks from this site only.');
    const owned = picksDocument(before.picks.filter(owns));
    const after = changePicks(owned, change);
    const all = validatePicks(picksDocument([...before.picks.filter((pick) => !owns(pick)), ...after.picks]));
    const temp = await mkdtemp(join(dirname(file), '.dolly-picks-'));
    try {
      const draft = join(temp, 'picks.json');
      writeJson(draft, all);
      await rename(draft, file);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
    return after;
  } finally {
    await handle.close();
    await rm(lock);
  }
}
