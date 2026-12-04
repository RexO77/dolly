import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { installOpenHost, openHost, openOutputDir, TOOLBAR } from './open.mjs';
import { expand } from './workspace.mjs';

const exec = promisify(execFile);
const loopback = '127.0.0.1';
const startupMs = 12_000;
const quitMs = 3_000;

async function isDirectory(path) {
  return (await stat(path).catch(() => null))?.isDirectory();
}

export async function resolveApp(value, { platform = process.platform, home = homedir() } = {}) {
  if (!value?.trim()) throw new Error('--app needs an app name or executable path');
  let executable = expand(value);
  if (platform === 'darwin') {
    const isBundle = (path) => extname(path).toLowerCase() === '.app';
    if (!value.includes('/') && !(isBundle(executable) && await isDirectory(executable))) {
      const name = isBundle(value) ? value : `${value}.app`;
      for (const dir of [join(home, 'Applications'), '/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities']) {
        const candidate = join(dir, name);
        if (await isDirectory(candidate)) {
          executable = candidate;
          break;
        }
      }
    }
    if (isBundle(executable) && await isDirectory(executable)) {
      const contents = join(executable, 'Contents');
      const { stdout } = await exec('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', join(contents, 'Info.plist')])
        .catch((error) => { throw new Error(`cannot read CFBundleExecutable in ${executable}`, { cause: error }); });
      const name = stdout.trimEnd();
      if (!name || name !== basename(name) || name === '.' || name === '..') {
        throw new Error(`invalid CFBundleExecutable in ${executable}`);
      }
      executable = join(contents, 'MacOS', name);
    }
  }
  if (!(await stat(executable).catch(() => null))?.isFile() ||
      !(await access(executable, constants.X_OK).then(() => true, () => false))) {
    throw new Error(`cannot find an executable for "${value}". Pass ${platform === 'darwin' ? 'the .app path or its installed name' : 'the executable path'}`);
  }
  return realpath(executable);
}

async function appIsRunning(executable) {
  if (process.platform === 'win32') {
    const { stdout } = await exec('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-Process | Where-Object { $_.Path -eq $env:DOLLY_APP_EXECUTABLE } | Select-Object -ExpandProperty Id',
    ], { env: { ...process.env, DOLLY_APP_EXECUTABLE: executable }, windowsHide: true });
    return Boolean(stdout.trim());
  }
  if (process.platform === 'linux') {
    const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
    const paths = await Promise.all(pids.map((pid) => realpath(`/proc/${pid}/exe`).catch(() => null)));
    return paths.includes(executable);
  }
  const { stdout } = await exec('ps', ['-axww', '-o', 'comm=']);
  const candidates = stdout.split('\n').map((path) => path.trimStart())
    .filter((path) => basename(path) === basename(executable));
  const paths = await Promise.all(candidates.map((path) => realpath(path).catch(() => null)));
  return paths.includes(executable);
}

export async function pickAppPort() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, loopback, () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

export function isAppWindow({ type, subtype, url = '' }) {
  return type === 'page' && !subtype &&
    (url === 'about:blank' || !/^(?:about|chrome[\w-]*|(?:edge-)?devtools|edge|javascript):/i.test(url));
}

async function debuggingEndpoint(port, exited, signal) {
  const wait = AbortSignal.any([signal, AbortSignal.timeout(startupMs)]);
  while (!wait.aborted && !exited()) {
    const socket = await fetch(`http://${loopback}:${port}/json/version`, {
      redirect: 'error', signal: AbortSignal.any([wait, AbortSignal.timeout(500)]),
    }).then((response) => response.ok ? response.json() : null).catch(() => null);
    const endpoint = URL.parse(socket?.webSocketDebuggerUrl);
    if (endpoint?.origin === `ws://${loopback}:${port}` && endpoint.pathname.startsWith('/devtools/browser/')) {
      return endpoint.href;
    }
    await delay(100, undefined, { signal: wait }).catch(() => {});
  }
}

async function attachToolbar(page, script, host) {
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send('Target.getTargetInfo').finally(() => cdp.detach());
  if (!isAppWindow(targetInfo)) return false;
  await page.exposeBinding('__dollyOpen', (source, operation, ...args) => {
    if (source.frame !== page.mainFrame() || !isAppWindow({ type: 'page', url: source.frame.url() })) {
      throw new Error('use the Dolly host from an app window');
    }
    return host.call(source, operation, ...args);
  });
  await page.addInitScript({ content: script });
  try {
    await page.evaluate(script);
  } catch (error) {
    // The init script handles a document replaced while Dolly is attaching.
    if (!error.message.includes('Execution context was destroyed')) throw error;
  }
  return true;
}

async function requestAppQuit(child) {
  if (process.platform === 'darwin') {
    // Ask this specific GUI process to quit without sending an Apple Event by name.
    const { stdout } = await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `
      ObjC.import('AppKit');
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${child.pid});
      app.isNil() ? 'no app' : String(app.terminate);
    `], { timeout: quitMs }).catch(() => ({ stdout: '' }));
    if (stdout.trim() === 'no app' && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  } else if (process.platform === 'win32') {
    await exec('taskkill.exe', ['/PID', String(child.pid)], { windowsHide: true, timeout: quitMs }).catch(() => {});
  } else {
    child.kill('SIGTERM');
  }
}

export async function openApp({ app, to, workspace, out, onSave, onNote, signal = new AbortController().signal }) {
  const executable = await resolveApp(app);
  const alreadyRunning = () => new Error(`"${app}" is already running. Quit it first, then run dolly open again`);
  if (await appIsRunning(executable)) throw alreadyRunning();
  const dir = openOutputDir({ to, workspace, out });
  const toolbar = await readFile(TOOLBAR, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('the toolbar is not built. Run `npm run build:kit` in the Dolly repo');
  });
  const script = `(() => {
    if (window.top !== window || window.__dollyHost ||
        !(${isAppWindow})({ type: 'page', url: location.href })) return;
    (${installOpenHost})();
    ${toolbar}
  })();`;
  const port = await pickAppPort();
  signal.throwIfAborted();

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [`--remote-debugging-port=${port}`, `--remote-debugging-address=${loopback}`], {
    env, stdio: 'ignore', detached: true, windowsHide: true,
  });
  let ended = false;
  let launchError;
  const exited = new Promise((resolve) => {
    const end = () => { ended = true; resolve(true); };
    child.once('exit', end);
    child.once('error', (error) => { launchError = error; end(); });
  });
  const waitForExit = () => Promise.race([exited, delay(quitMs, false, { ref: false })]);

  let browser;
  let root;
  let closing;
  const host = openHost({ host: 'dolly-app', dir, onSave, isClosing: () => Boolean(closing) });
  const close = () => closing ??= (async () => {
    try {
      if (!ended) {
        if (root && browser.isConnected()) {
          void root.send('Browser.close').catch(async () => {
            if (!ended && browser.isConnected()) await requestAppQuit(child);
          });
        } else await requestAppQuit(child);
        if (!(await waitForExit())) {
          child.unref();
          onNote?.(`"${app}" is still running. Quit it in the app`);
        }
      }
    } finally {
      signal.removeEventListener('abort', stop);
      await browser?.close();
      await host.finishSaves();
    }
  })();
  const closed = Promise.withResolvers();
  const stop = () => { void close().then(closed.resolve, closed.reject); };

  try {
    const endpoint = await debuggingEndpoint(port, () => ended, signal);
    if (!signal.aborted) {
      if (launchError) throw new Error(`could not launch "${app}": ${launchError.message}`, { cause: launchError });
      if (ended && await appIsRunning(executable)) throw alreadyRunning();
      if (!endpoint || ended) {
        throw new Error(`"${app}" did not open a Chromium debugging port. It may use another engine or disable remote debugging. On macOS, use dolly closeup --screen instead`);
      }
      browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: startupMs });
      const session = await browser.newBrowserCDPSession();
      const { processInfo } = await session.send('SystemInfo.getProcessInfo');
      if (ended || !processInfo.some(({ type, id }) => type === 'browser' && id === child.pid)) {
        throw new Error('the debugging port does not belong to the app Dolly launched');
      }
      root = session;
      const ready = Promise.withResolvers();
      const seen = new WeakSet();
      const watch = (page) => {
        if (seen.has(page)) return;
        seen.add(page);
        void attachToolbar(page, script, host).then((attached) => {
          if (attached) ready.resolve(true);
        }).catch((error) => {
          if (!page.isClosed() && !closing) onNote?.(`Could not attach the Dolly toolbar: ${error.message}`);
        });
      };
      for (const context of browser.contexts()) {
        context.on('page', watch);
        context.pages().forEach(watch);
      }
      const wait = AbortSignal.any([signal, AbortSignal.timeout(startupMs)]);
      const timeout = delay(startupMs, false, { signal: wait, ref: false }).catch(() => false);
      const attached = await Promise.race([ready.promise, exited.then(() => false), timeout]);
      if (!attached && !signal.aborted) throw new Error('no Chromium app window opened for the Dolly toolbar');
      signal.addEventListener('abort', stop, { once: true });
      browser.once('disconnected', stop);
    }
    void exited.then(stop);
    if (signal.aborted || !browser?.isConnected()) stop();
    return { browser, saved: host.saved, closed: closed.promise, close: () => { stop(); return closed.promise; } };
  } catch (error) {
    await close();
    throw error;
  }
}
