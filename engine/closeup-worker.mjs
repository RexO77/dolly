import { parentPort, workerData } from 'node:worker_threads';
import { renderFlat } from './closeup-frame.mjs';
import { pyramid, renderExposure } from './film/frame.mjs';

const { img, plan, plane, opts } = workerData;
const levels = plane ? pyramid(img.data, img.w, img.h) : null;

parentPort.on('message', ({ id, scale, views }) => {
  const out = levels
    ? renderExposure(levels, plane, views, opts.width, opts.height)
    : renderFlat(img, { ...plan, scale }, opts);
  parentPort.postMessage({ id, out: out.buffer }, [out.buffer]);
});
