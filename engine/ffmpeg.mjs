/**
 * The ffmpeg and ffprobe calls every stage shares. Frames move as raw rgb24
 * through pipes, so nothing is re-encoded between stages.
 *
 * Every call goes through one resolver, tools(): DOLLY_FFMPEG (and
 * DOLLY_FFPROBE) when set, else the ffmpeg on your PATH when it encodes
 * H.264 with libx264, else the one bundled with Dolly (ffmpeg-static and
 * @ffprobe-installer, optional dependencies). WebP goes through whichever of
 * those has libwebp, and only then through cwebp.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const EXE = process.platform === 'win32' ? '.exe' : '';

/**
 * The binaries bundled with Dolly, each null when it did not install (an
 * install that skipped optional dependencies or their install scripts).
 * Found by their packages' folders: the wrappers' code is never loaded.
 */
export function bundledPaths() {
  const folder = (name, from = require) => {
    try {
      return dirname(from.resolve(`${name}/package.json`));
    } catch {
      return null;
    }
  };
  const ffmpegDir = folder('ffmpeg-static');
  const probeDir = folder('@ffprobe-installer/ffprobe');
  const platformDir = probeDir && folder(`@ffprobe-installer/${process.platform}-${process.arch}`, createRequire(join(probeDir, 'package.json')));
  const at = (dir, name) => (dir && existsSync(join(dir, `${name}${EXE}`)) ? join(dir, `${name}${EXE}`) : null);
  return { ffmpeg: at(ffmpegDir, 'ffmpeg'), ffprobe: at(platformDir, 'ffprobe') };
}

/**
 * What a binary is: whether it runs, its version, and (with `encoders`)
 * whether it has libx264 and libwebp. Never throws: one that does not run
 * says why.
 */
export function inspectBinary(path, { encoders = false } = {}) {
  const r = spawnSync(path, encoders ? ['-encoders'] : ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 });
  if (r.error) return { ok: false, why: r.error.code === 'ENOENT' ? 'not found' : r.error.message.split('\n')[0] };
  if (r.status !== 0) return { ok: false, why: `${r.stderr || r.stdout}`.trim().split('\n').pop() || `it exited with ${r.status}` };
  const version = /\b(?:ffmpeg|ffprobe) version (\S+)/.exec(`${r.stderr}\n${r.stdout}`)?.[1] ?? /^\s*(\d+\.\d+\.\d+)/m.exec(r.stdout)?.[1] ?? null;
  const has = (encoder) => new RegExp(`^\\s*V\\S*\\s+${encoder}\\s`, 'm').test(r.stdout);
  return { ok: true, version, ...(encoders ? { h264: has('libx264'), webp: has('libwebp') } : {}) };
}

/**
 * Choose the binaries. Pure given its inputs, so it can be tested with
 * fakes: `env` for DOLLY_FFMPEG and DOLLY_FFPROBE, `bundled` for the
 * bundled paths, `inspect` in place of inspectBinary. Returns
 *   ffmpeg   {path, source, version, because?}: the first that encodes H.264
 *            (`because` says why the bundled one was chosen), or null
 *   ffprobe  {path, source, version}, or null
 *   webp     {path, tool: 'ffmpeg' | 'cwebp', source}, or null
 *   why      for each one that is null, why, in words
 * `source` is 'DOLLY_FFMPEG', 'DOLLY_FFPROBE', 'system' or 'bundled'.
 */
export function resolveTools({ env = process.env, bundled = bundledPaths(), inspect = inspectBinary } = {}) {
  const why = {};
  const candidates = env.DOLLY_FFMPEG
    ? [{ path: env.DOLLY_FFMPEG, source: 'DOLLY_FFMPEG' }]
    : [{ path: 'ffmpeg', source: 'system' }, ...(bundled.ffmpeg ? [{ path: bundled.ffmpeg, source: 'bundled' }] : [])];
  const seen = candidates.map((c) => ({ ...c, ...inspect(c.path, { encoders: true }) }));
  const chosen = (c) => ({ path: c.path, source: c.source, version: c.version, ...(c.because ? { because: c.because } : {}) });

  const video = seen.find((c) => c.ok && c.h264);
  if (video?.source === 'bundled') {
    const [system] = seen;
    video.because = system.ok ? 'the ffmpeg on your PATH has no libx264' : system.why === 'not found' ? 'there is no ffmpeg on your PATH' : `the ffmpeg on your PATH did not run (${system.why})`;
  }
  if (!video) {
    const [first] = seen;
    const label = first.source === 'DOLLY_FFMPEG' ? `DOLLY_FFMPEG (${first.path})` : 'the ffmpeg on your PATH';
    why.ffmpeg = `${label} ${first.ok ? 'was built without libx264, so it cannot encode H.264' : `did not run (${first.why})`}`;
    if (first.source === 'system') why.ffmpeg += bundled.ffmpeg ? ', and the bundled ffmpeg has no libx264 either' : ', and the bundled ffmpeg is not installed';
  }

  /* ffprobe only reads, so any that runs will do: one named, one beside DOLLY_FFMPEG, the system's, the bundled one. */
  const probes = [
    ...(env.DOLLY_FFPROBE ? [{ path: env.DOLLY_FFPROBE, source: 'DOLLY_FFPROBE' }] : []),
    ...(env.DOLLY_FFMPEG && !env.DOLLY_FFPROBE && env.DOLLY_FFMPEG.includes('/') ? [{ path: join(dirname(env.DOLLY_FFMPEG), `ffprobe${EXE}`), source: 'DOLLY_FFMPEG' }] : []),
    { path: 'ffprobe', source: 'system' },
    ...(bundled.ffprobe ? [{ path: bundled.ffprobe, source: 'bundled' }] : []),
  ];
  let ffprobe = null;
  for (const c of probes) {
    const found = inspect(c.path);
    if (found.ok) {
      ffprobe = chosen({ ...c, ...found });
      break;
    }
  }
  if (!ffprobe) why.ffprobe = `no ffprobe runs here: there is none on your PATH, and the bundled one ${bundled.ffprobe ? 'did not run' : 'is not installed'}`;

  /* WebP: the video ffmpeg when it has libwebp, then any other ffmpeg that does (the bundled one even beside DOLLY_FFMPEG), then cwebp. */
  if (env.DOLLY_FFMPEG && bundled.ffmpeg && !seen.some((c) => c.ok && c.webp)) seen.push({ path: bundled.ffmpeg, source: 'bundled', ...inspect(bundled.ffmpeg, { encoders: true }) });
  const withWebp = [video, ...seen].find((c) => c?.ok && c.webp);
  let webp = withWebp ? { path: withWebp.path, tool: 'ffmpeg', source: withWebp.source } : null;
  if (!webp && inspect('cwebp').ok) webp = { path: 'cwebp', tool: 'cwebp', source: 'system' };
  if (!webp) why.webp = 'no ffmpeg here has libwebp, and cwebp is not on your PATH';

  return { ffmpeg: video ? chosen(video) : null, ffprobe, webp, why };
}

let resolved = null;

/** The binaries this process runs, resolved once. */
export function tools() {
  return (resolved ??= resolveTools());
}

/** The path to run for `name` ('ffmpeg', 'ffprobe' or 'webp'), or an error that says what is wrong and where to look. */
function bin(name) {
  const found = tools();
  if (found[name]) return found[name].path;
  throw new Error(`${found.why[name]}. Run \`dolly doctor\`: it prints the command that fixes it`);
}

/** Run a tool to completion and return its stdout; its error output becomes the error's message. */
function run(name, args, options = {}) {
  const path = bin(name);
  try {
    return execFileSync(path, args, { maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    throw new Error(`${name === 'webp' ? tools().webp.tool : name} failed: ${detail}`, { cause: error });
  }
}

/** Start a long-running tool. */
async function start(name, args, options) {
  const child = spawn(bin(name), args, options);
  await once(child, 'spawn');
  return child;
}

/** Fail early, before any work, when a tool a stage needs ('ffmpeg', 'ffprobe' or 'webp') is missing. */
export function requireTools(...names) {
  for (const name of names) bin(name);
}

/** Run ffmpeg quietly, overwriting its output. */
export function ffmpeg(args, options = {}) {
  return run('ffmpeg', ['-v', 'error', '-y', ...args], options);
}

/** How many frames a video's first stream holds, from its container. */
export function frameCount(path) {
  return Number(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', path]).toString());
}

/** Width, height, fps and duration of a video's first stream. */
export function probe(path) {
  const out = run('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate:format=duration',
    '-of', 'json', path,
  ]).toString();
  const { streams, format } = JSON.parse(out);
  if (!streams?.length) throw new Error(`${path} has no video in it`);
  const [num, den] = streams[0].r_frame_rate.split('/').map(Number);
  return { width: streams[0].width, height: streams[0].height, fps: num / den, duration: Number(format.duration) };
}

/**
 * Decode a video to raw frames (rgb24, or gray). `filter` is a
 * -filter_complex graph whose output is labelled [v]; `scale` resizes to
 * `width` x `height` instead; `end` stops the stream at that many seconds.
 * Calls `onFrame(frame, index)` once per frame, in order, awaiting each.
 * Every frame is its own buffer, so it can be kept or handed to a worker.
 */
export async function decodeFrames(path, { width, height, filter, start: from, end, scale = false, pixFmt = 'rgb24' }, onFrame) {
  const args = ['-v', 'error', ...(from ? ['-ss', from.toFixed(3)] : []), '-i', path];
  if (filter) args.push('-filter_complex', filter, '-map', '[v]');
  else if (scale) args.push('-vf', `scale=${width}:${height}`);
  if (end !== undefined) args.push('-t', end.toFixed(3));
  args.push('-f', 'rawvideo', '-pix_fmt', pixFmt, '-');
  const size = width * height * (pixFmt === 'gray' ? 1 : 3);
  const decoder = await start('ffmpeg', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(decoder, 'close');
  let frame = new Uint8Array(size);
  let filled = 0;
  let index = 0;
  for await (const chunk of decoder.stdout) {
    for (let offset = 0; offset < chunk.length;) {
      const take = Math.min(size - filled, chunk.length - offset);
      frame.set(chunk.subarray(offset, offset + take), filled);
      filled += take;
      offset += take;
      if (filled === size) {
        await onFrame(frame, index);
        index += 1;
        frame = new Uint8Array(size);
        filled = 0;
      }
    }
  }
  const [code] = await exited;
  if (code !== 0) throw new Error(`ffmpeg could not decode ${path}`);
  return index;
}

/** An H.264 encoder fed raw rgb24 frames: web-ready (yuv420p, faststart, no audio). */
export async function encoder(out, { width, height, fps, crf, preset, filter }) {
  const child = await start('ffmpeg', [
    '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-',
    ...(filter ? ['-vf', filter] : []),
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  const exited = once(child, 'close');
  /* On macOS ffmpeg can read a pipe's buffered byte count as a file size and
     log a "Truncating packet" it then recovers from; render() checks the
     frame count, so that one line is dropped and the rest passes through. */
  let log = '';
  child.stderr.on('data', (d) => {
    log += d;
  });
  let failed = null;
  child.stdin.on('error', (error) => {
    failed = error;
  });
  return {
    async write(frame) {
      if (failed) throw new Error(`ffmpeg stopped taking frames for ${out}: ${failed.message}`);
      if (!child.stdin.write(frame)) await once(child.stdin, 'drain');
    },
    async close() {
      child.stdin.end();
      const [code] = await exited;
      const rest = log.split('\n').filter((line) => line && !/^Truncating packet of size \d+ to \d+$/.test(line));
      if (rest.length) process.stderr.write(`${rest.join('\n')}\n`);
      if (code !== 0) throw new Error(`ffmpeg could not encode ${out}`);
    },
  };
}

/**
 * The arguments that encode one picture to WebP with ffmpeg's libwebp.
 * Handed bgra, libwebp converts to YUV itself, as cwebp does, so a poster
 * comes out byte for byte the one `cwebp -q` makes with the same libwebp.
 */
const webpArgs = (quality, out) => ['-frames:v', '1', '-c:v', 'libwebp', '-pix_fmt', 'bgra', '-quality', String(quality), out];

/** A PNG file to WebP at `quality`. */
export function pngToWebp(png, out, quality = 85) {
  if (tools().webp?.tool === 'cwebp') run('webp', ['-quiet', '-q', String(quality), png, '-o', out]);
  else run('webp', ['-v', 'error', '-y', '-i', png, ...webpArgs(quality, out)]);
}

/** A raw rgb24 frame to WebP at `quality`: straight through ffmpeg's libwebp, or through a PNG and cwebp. */
export function writeWebp(frame, width, height, out, quality = 85) {
  const raw = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-i', '-'];
  if (tools().webp?.tool !== 'cwebp') {
    run('webp', ['-v', 'error', '-y', ...raw, ...webpArgs(quality, out)], { input: frame });
    return;
  }
  const png = `${out}.tmp.png`;
  ffmpeg([...raw, '-frames:v', '1', png], { input: frame });
  try {
    pngToWebp(png, out, quality);
  } finally {
    rmSync(png, { force: true });
  }
}
