/**
 * The machine checks `dolly doctor` and `dolly setup` share: Node, ffmpeg,
 * ffprobe, WebP and Google Chrome. Each check is a result,
 * {label, ok, detail, fix}, with `ok` null for one that was not checked, and
 * `fix` the exact command for this system.
 */
import { readFileSync } from 'node:fs';
import { launchHeadless } from '../engine/browser.mjs';
import { tools } from '../engine/ffmpeg.mjs';

/** The machine, as far as the fix commands care: macos, debian, fedora, arch, windows, or linux. */
export function system() {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  try {
    const release = readFileSync('/etc/os-release', 'utf8');
    const ids = (release.match(/^ID(?:_LIKE)?=.*$/gm) ?? []).join(' ');
    if (/debian|ubuntu/.test(ids)) return 'debian';
    if (/fedora|rhel|centos/.test(ids)) return 'fedora';
    if (/arch/.test(ids)) return 'arch';
  } catch {
    /* no os-release: a Linux this does not know */
  }
  return 'linux';
}

/* The package manager per system, and the package each tool comes in. */
export const INSTALL = { macos: 'brew install', debian: 'sudo apt-get install', fedora: 'sudo dnf install', arch: 'sudo pacman -S', windows: 'choco install' };
export const PACKAGES = {
  ffmpeg: { macos: 'ffmpeg', debian: 'ffmpeg', fedora: 'ffmpeg', arch: 'ffmpeg', windows: 'ffmpeg' },
  webp: { macos: 'webp', debian: 'webp', fedora: 'libwebp-tools', arch: 'libwebp', windows: 'webp' },
};
const ELSEWHERE = {
  ffmpeg: 'install ffmpeg built with libx264 (https://ffmpeg.org/download.html) and put it on your PATH',
  webp: 'install cwebp from libwebp (https://developers.google.com/speed/webp/download) and put it on your PATH',
};
const ALTERNATIVE = {
  windows: { ffmpeg: 'winget install Gyan.FFmpeg', webp: 'scoop install libwebp' },
  fedora: { ffmpeg: "enable RPM Fusion first: Fedora's own ffmpeg-free has no libx264" },
};
const CHROME = {
  macos: 'brew install --cask google-chrome, or download it from https://www.google.com/chrome/',
  debian: 'wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt-get install ./google-chrome-stable_current_amd64.deb',
  fedora: 'sudo dnf install https://dl.google.com/linux/direct/google-chrome-stable_current_x86_64.rpm',
  windows: 'winget install Google.Chrome, or download it from https://www.google.com/chrome/',
  arch: 'install google-chrome from the AUR, or download it from https://www.google.com/chrome/',
  linux: 'download Google Chrome from https://www.google.com/chrome/',
};
const NODE = {
  macos: 'brew install node, or download it from https://nodejs.org/en/download',
  windows: 'winget install OpenJS.NodeJS.LTS, or download it from https://nodejs.org/en/download',
};

/** The command that installs `tool` ('ffmpeg' or 'webp') on `os`. */
export function installFix(os, tool) {
  if (!INSTALL[os]) return ELSEWHERE[tool];
  const alternative = ALTERNATIVE[os]?.[tool];
  return `${INSTALL[os]} ${PACKAGES[tool][os]}${alternative ? ` (or: ${alternative})` : ''}`;
}

/** The lowest Node version package.json's `engines` allows (">=22" is 22.0). */
function nodeFloor() {
  const { engines } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const [, major = '0', minor = '0'] = /(\d+)(?:\.(\d+))?/.exec(engines?.node ?? '') ?? [];
  return { range: engines?.node ?? 'any', major: Number(major), minor: Number(minor) };
}

export function checkNode(os = system()) {
  const floor = nodeFloor();
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > floor.major || (major === floor.major && minor >= floor.minor)) return { label: 'Node', ok: true, detail: `${process.version} (Dolly needs ${floor.range})` };
  return { label: 'Node', ok: false, detail: `${process.version}, but Dolly needs ${floor.range}`, fix: `install Node ${floor.major} or newer: ${NODE[os] ?? `https://nodejs.org/en/download (or nvm install ${floor.major})`}` };
}

const WHERE = { system: 'on your PATH', bundled: 'bundled with Dolly', DOLLY_FFMPEG: 'from DOLLY_FFMPEG', DOLLY_FFPROBE: 'from DOLLY_FFPROBE' };

/**
 * ffmpeg (with libx264), ffprobe, and what makes WebP. `found` is
 * resolveTools()'s answer. Each failing result also names the `pkg` that
 * fixes it, so a report can offer them in one command.
 */
export function checkMedia(os = system(), found = tools()) {
  const { ffmpeg, ffprobe, webp, why } = found;
  const results = [];
  if (ffmpeg) {
    const because = ffmpeg.source === 'bundled' && ffmpeg.because ? `: ${ffmpeg.because}` : '';
    results.push({ label: 'ffmpeg', ok: true, detail: `${ffmpeg.version ?? 'a version it does not say'}, ${WHERE[ffmpeg.source]}, with libx264${because}` });
  } else {
    const fix = process.env.DOLLY_FFMPEG ? 'point DOLLY_FFMPEG at an ffmpeg built with libx264, or unset it' : `${installFix(os, 'ffmpeg')}, and make sure that ffmpeg comes first on your PATH`;
    results.push({ label: 'ffmpeg', ok: false, detail: why.ffmpeg, fix, pkg: 'ffmpeg' });
  }
  if (ffprobe) results.push({ label: 'ffprobe', ok: true, detail: `${ffprobe.version ?? 'a version it does not say'}, ${WHERE[ffprobe.source]}` });
  else results.push({ label: 'ffprobe', ok: false, detail: why.ffprobe, fix: installFix(os, 'ffmpeg'), pkg: 'ffmpeg' });
  if (webp) results.push({ label: 'WebP', ok: true, detail: webp.tool === 'cwebp' ? 'cwebp, on your PATH' : `ffmpeg's libwebp, ${WHERE[webp.source]}` });
  else results.push({ label: 'WebP', ok: false, detail: why.webp, fix: installFix(os, 'webp'), pkg: 'webp' });
  return results;
}

/** Whether Google Chrome starts. Dolly never downloads a browser, so the fix is always where to get it. */
export async function checkChrome(os = system(), ui = null) {
  const starting = ui?.step('starting Chrome');
  try {
    const browser = await launchHeadless({ timeout: 30_000 });
    const version = browser.version();
    await browser.close();
    return { label: 'Chrome', ok: true, detail: `${version}${process.env.DOLLY_CHROME ? ` (DOLLY_CHROME=${process.env.DOLLY_CHROME})` : ''}` };
  } catch (error) {
    const detail = error.cause?.message.split('\n')[0] ?? error.message;
    if (process.env.DOLLY_CHROME) return { label: 'Chrome', ok: false, detail: `DOLLY_CHROME=${process.env.DOLLY_CHROME} did not start (${detail})`, fix: 'point DOLLY_CHROME at a Google Chrome binary, or unset it to use the installed Chrome' };
    return { label: 'Chrome', ok: false, detail: 'Google Chrome is not installed where Dolly looks', fix: `${CHROME[os]}; or set DOLLY_CHROME to the path of a Chrome binary` };
  } finally {
    starting?.clear();
  }
}

/** Every machine check, in the order doctor and setup print them. */
export async function checkMachine(ui) {
  const os = system();
  return [checkNode(os), ...checkMedia(os), await checkChrome(os, ui)];
}

/** Print results as rows: a mark, the label, the detail, and the fix under each failure. */
export function printChecks(ui, results) {
  const row = (symbol, label, detail) => ui.line(`  ${symbol} ${label.padEnd(9)} ${detail}`);
  for (const r of results) {
    if (r.ok === null) row(ui.dim(ui.sym.dot), r.label, ui.dim(r.detail));
    else if (r.ok) row(ui.wash(ui.sym.ok), r.label, ui.dim(r.detail));
    else {
      row(ui.red(ui.sym.fail), r.label, r.detail);
      ui.line(`  ${' '.repeat(12)}${ui.dim('fix:')} ${r.fix}`);
    }
  }
}
