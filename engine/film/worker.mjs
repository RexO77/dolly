/* A film render worker: one film frame per message, from a crop of a master frame, with its motion blur. */
import { parentPort } from 'node:worker_threads';
import { pyramid, renderExposure } from './frame.mjs';

parentPort.on('message', ({ id, src, cw, ch, plane, subframes, OW, OH }) => {
  const levels = pyramid(new Uint8Array(src), cw, ch);
  const out = renderExposure(levels, plane, subframes, OW, OH);
  parentPort.postMessage({ id, out: out.buffer }, [out.buffer]);
});
