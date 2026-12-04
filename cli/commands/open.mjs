import { forgetOpenProfile, openProfilePath, openSite } from '../../engine/open.mjs';

export const usage = 'open <url>';
export const summary = 'Open a site in Chrome to sign in and take close-ups';
export const details = `Sign in yourself, then use the picker in the same window. Dolly keeps
the site's Chrome profile so you can pick up the session next time.
Close the window or press Ctrl-C when you are done.

Saves PNGs and keeps picks.json in out/closeups/ in a workspace, or
Downloads outside one.`;
export const flags = [
  ['--fresh', 'open an empty profile for this run and remove it on close'],
  ['--forget', 'remove this host’s saved Chrome profile, including its session cookies, and exit'],
  ['--viewport WxH', 'size the page in CSS pixels, like 1200x800'],
  ['--dark', 'open the page in dark mode'],
  ['--to DIR', 'save PNGs and picks in this folder'],
];
export const examples = ['dolly open https://example.com', 'dolly open https://example.com --forget'];

function parseViewport(value) {
  if (value === undefined) return undefined;
  const match = /^([1-9]\d*)x([1-9]\d*)$/.exec(value);
  const [width, height] = match ? match.slice(1).map(Number) : [];
  if (![width, height].every(Number.isSafeInteger)) throw new Error('--viewport takes WxH like 1200x800');
  return { width, height };
}

export default async function open({ args: [url, extra], flags, ui }) {
  if (extra) throw new Error('open takes one URL');
  const profile = openProfilePath(url);
  if (flags.forget) {
    if (flags.fresh) throw new Error('use --fresh or --forget separately');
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
    const session = await openSite({
      url,
      viewport,
      fresh: flags.fresh,
      dark: flags.dark,
      to: flags.to,
      workspace: flags.workspace,
      out: flags.out,
      signal: abort.signal,
      onSave: (path) => ui.line(`Saved ${path}`),
      onNote: (note) => ui.line(note),
    });
    if (!abort.signal.aborted) {
      ui.line('Sign in in the Chrome window, then use Take close-up to pick an area.');
      ui.line(`Chrome keeps session cookies and other browsing data in ${session.profile}`);
      if (flags.fresh) ui.line('This empty profile is removed when the window closes.');
      const site = new URL(url);
      ui.line(`To clear the saved profile, run dolly open ${site.origin} --forget.`);
      ui.line('Close the Chrome window or press Ctrl-C when done.');
    }
    await session.closed;
    if (session.saved.length) ui.summary([['saved', session.saved]]);
    else ui.line('Saved 0 PNGs.');
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
