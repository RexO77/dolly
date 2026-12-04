import { existsSync } from 'node:fs';
import { loadClip, matchClips } from '../../engine/config.mjs';
import { eachClip, renderOne } from '../steps.mjs';

export const usage = 'render <project> [clip...]';
export const summary = 'Render clips and their posters into out/';
export const details = `Every frame of the take goes through the clip's camera and into a web-ready
MP4, with a WebP poster from its last frame (or meta.poster). Without clip
names, every recorded clip renders.

A draft (--draft) is the same clip at half the size with a quick encode, a
few times faster, to check a cut. It goes to out/<clip>-draft.mp4 beside the
final, never replaces it, and is never delivered.`;
export const flags = [['--draft', 'render a quick, small draft to <clip>-draft.mp4 instead of the final']];
export const examples = ['dolly render shop shop-first', 'dolly render shop shop-first --draft', 'dolly render shop'];

export default async function render({ args: [name, ...patterns], flags, project, ui }) {
  const p = await project(name);
  const handle = p.alias ?? p.name;
  const clips = matchClips(p, patterns, { recorded: true });
  const recorded = [];
  for (const clipName of clips) {
    const clip = await loadClip(p, clipName);
    if (existsSync(clip.paths.master)) recorded.push(clip);
    else if (patterns.length) ui.info(`${clipName}: not recorded yet, skipped (\`dolly record ${handle} ${clipName}\`)`, null, { indent: 0 });
  }
  if (!recorded.length) {
    if (!patterns.length) ui.line(ui.code(`${p.name} has no recorded clips yet: \`dolly record\` makes one`));
    return;
  }
  const made = await eachClip(ui, recorded, (clip) => renderOne(ui, p, clip, { draft: Boolean(flags.draft) }));
  if (!made.length) return;
  const which = made.length === recorded.length && recorded.length === 1 ? ` ${recorded[0].name}` : '';
  ui.summary([
    ['made', made.flat()],
    ['took', ui.took()],
    ['next', flags.draft ? `dolly check ${handle}${which}` : `dolly deliver ${handle}${which}`],
  ]);
}
