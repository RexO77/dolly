import { listClips, listProjects } from '../../engine/config.mjs';
import { isUp } from '../../engine/server.mjs';
import { INSTALL, PACKAGES, checkMachine, printChecks, system } from '../checks.mjs';
import { displayPath } from '../util.mjs';

export const usage = 'doctor [project]';
export const summary = 'Check this machine has what Dolly needs';
export const details = `Checks Node, ffmpeg (with its H.264 encoder) and ffprobe, what makes WebP
posters, and Google Chrome, then the workspace and whether each project's
product is running. Dolly uses the ffmpeg on your PATH when it has libx264,
else the one bundled with it; DOLLY_FFMPEG and DOLLY_FFPROBE name others.`;

export default async function doctor({ args: [name], workspace, project, ui }) {
  const os = system();
  ui.header('This machine');
  const machine = await checkMachine(ui);
  printChecks(ui, machine);
  const failed = machine.filter((r) => r.ok === false);
  const missing = new Set(failed.map((r) => r.pkg).filter(Boolean));

  ui.line();
  ui.header('Workspace');
  const rows = [];
  let ws = null;
  let projects = [];
  try {
    ws = workspace();
    rows.push({ label: 'folder', ok: true, detail: displayPath(ws.root) });
  } catch (error) {
    rows.push({ label: 'folder', ok: null, detail: error.message });
  }
  if (ws) {
    projects = name ? [await project(name)] : await Promise.all(listProjects(ws).map((p) => project(p.name)));
    if (!projects.length) rows.push({ label: 'projects', ok: null, detail: 'none yet: `dolly init <name> --from <repo>` adds one' });
    for (const p of projects) {
      const scenarios = listClips(p).length;
      const about = `${p.base} ${ui.sym.dot} ${scenarios} scenario${scenarios === 1 ? '' : 's'}`;
      if (await isUp(p.base)) rows.push({ label: p.name, ok: true, detail: `${about} ${ui.sym.dot} running` });
      else rows.push({ label: p.name, ok: null, detail: `${about} ${ui.sym.dot} ${p.start ? 'not running: Dolly starts it when it needs it' : 'not running, and it has no start command, so start it yourself'}` });
    }
  }
  printChecks(ui, rows);

  ui.line();
  if (failed.length) {
    const labels = failed.map((r) => r.label);
    ui.fail(`${failed.length} check${failed.length > 1 ? 's' : ''} failed (${labels.join(', ')}). Run each fix above, then \`dolly doctor\` again.`, null, { indent: 0 });
    if (missing.size > 1 && INSTALL[os]) ui.line(`  ${ui.dim('both packages in one go:')} ${INSTALL[os]} ${[...missing].map((t) => PACKAGES[t][os]).join(' ')}`);
    process.exitCode = 1;
    return;
  }
  ui.ok('All set. This machine has everything Dolly needs to record, render and deliver.', null, { indent: 0 });
  ui.summary([['next', !ws ? 'dolly setup, in your product\'s repo' : projects.length ? `dolly list${name ? ` ${name}` : ''}` : 'dolly init <name> --from <repo>']]);
}
