import { forgetOpenProfile, openProfilePath, openSite } from '../../engine/open.mjs';
import { openApp } from '../../engine/open-app.mjs';

export const usage = 'open <url> | open --app <name-or-path>';
export const summary = 'Open a site or Chromium desktop app to take close-ups';
export const details = `Sign in yourself, then use the picker in the same window. Dolly keeps
the site's Chrome profile so you can pick up the session next time.
Close the window or press Ctrl-C when you are done.

Quit a desktop app before opening it with Dolly. The app must support
Chromium remote debugging. Quit the app or press Ctrl-C when done.

Saves PNGs and MP4s, and keeps picks.json, in out/closeups/ in a workspace,
or Downloads outside one.`;
export const flags = [
  ['--app NAME_OR_PATH', 'open a Mac app by name or .app path, or pass the executable path on Windows or Linux'],
  ['--fresh', 'open an empty profile for this run and remove it on close'],
  ['--forget', 'remove this host’s saved Chrome profile, including its session cookies, and exit'],
  ['--viewport WxH', 'size the page in CSS pixels, like 1200x800'],
  ['--dark', 'open the page in dark mode'],
  ['--to DIR', 'save close-ups and picks in this folder'],
];
export const examples = [
  'dolly open https://example.com',
  'dolly open https://example.com --forget',
  'dolly open --app "Slack"',
  'dolly open --app "C:\\Apps\\MyApp.exe" --to captures',
];

function parseViewport(value) {
  if (value === undefined) return undefined;
  const match = /^([1-9]\d*)x([1-9]\d*)$/.exec(value);
  const [width, height] = match ? match.slice(1).map(Number) : [];
  if (![width, height].every(Number.isSafeInteger)) throw new Error('--viewport takes WxH like 1200x800');
  return { width, height };
}

export default async function open({ args: [url, extra], flags, ui }) {
  const app = flags.app;
  if (extra || (app !== undefined && url)) throw new Error('open takes one URL or --app NAME_OR_PATH');
  if (app !== undefined && ['fresh', 'forget', 'viewport', 'dark'].some((flag) => flag in flags)) {
    throw new Error('--fresh, --forget, --viewport and --dark apply only when opening a site');
  }
  if (flags.forget) {
    if (flags.fresh) throw new Error('use --fresh or --forget separately');
    const profile = openProfilePath(url);
    ui.line(`Removing the Chrome profile at ${profile}, including its session cookies and other browsing data.`);
    await forgetOpenProfile(url);
    ui.line('Profile cleared. Saved PNGs are still on disk.');
    return;
  }
  const viewport = parseViewport(flags.viewport);
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const options = {
      to: flags.to,
      workspace: flags.workspace,
      out: flags.out,
      signal: abort.signal,
      onSave: (path) => ui.line(`Saved ${path}`),
      onNote: (note) => ui.line(note),
    };
    const session = app === undefined
      ? await openSite({ ...options, url, viewport, fresh: flags.fresh, dark: flags.dark })
      : await openApp({ ...options, app });
    if (!abort.signal.aborted && app !== undefined) {
      ui.line('Use the Dolly toolbar in the app to pick a close-up.');
      ui.line('Quit the app or press Ctrl-C when done.');
    } else if (!abort.signal.aborted) {
      ui.line('Sign in in the Chrome window, then open Dolly and pick a part to save.');
      ui.line(`Chrome keeps session cookies and other browsing data in ${session.profile}`);
      if (flags.fresh) ui.line('This empty profile is removed when the window closes.');
      const site = new URL(url);
      ui.line(`To clear the saved profile, run dolly open ${site.origin} --forget.`);
      ui.line('Close the Chrome window or press Ctrl-C when done.');
    }
    await session.closed;
    if (session.saved.length) ui.summary([['saved', session.saved]]);
    else ui.line('Saved 0 files.');
  } catch (error) {
    if (error !== abort.signal.reason) throw error;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
