import { projection, invert } from './camera.mjs';

/**
 * The part of the master, in device pixels, that any of `views` can see,
 * with a margin: {x, y, w, h}. The whole frame when a view looks past the
 * plane's horizon.
 */
export function visibleCrop(views, take, OW, OH) {
  const { width, height, dpr } = take.viewport;
  const W = width * dpr;
  const H = height * dpr;
  let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { cam } of views) {
    const inv = invert(projection(cam, OW, OH).H);
    for (let i = 0; i <= 16; i += 1) {
      const f = i / 16;
      for (const [x, y] of [[f * OW, 0], [f * OW, OH], [0, f * OH], [OW, f * OH]]) {
        const w = inv[6] * x + inv[7] * y + inv[8];
        if (w <= 0) return { x: 0, y: 0, w: W, h: H };
        const u = (inv[0] * x + inv[1] * y + inv[2]) / w;
        const v = (inv[3] * x + inv[4] * y + inv[5]) / w;
        u0 = Math.min(u0, u);
        v0 = Math.min(v0, v);
        u1 = Math.max(u1, u);
        v1 = Math.max(v1, v);
      }
    }
  }
  const margin = 8;
  const x = Math.max(0, Math.floor((u0 - margin) * dpr));
  const y = Math.max(0, Math.floor((v0 - margin) * dpr));
  const x1 = Math.min(W, Math.ceil((u1 + margin) * dpr));
  const y1 = Math.min(H, Math.ceil((v1 + margin) * dpr));
  if (x1 <= x || y1 <= y) return { x: 0, y: 0, w: 2, h: 2 };
  return { x, y, w: x1 - x, h: y1 - y };
}
