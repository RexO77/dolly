import { colourBackground, filmView, renderFilmStill, renderFlat } from '../../../engine/closeup-frame.mjs';

function pixels(bitmap, width = bitmap.width, height = bitmap.height, cover = false, matte = []) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  for (const colour of matte) {
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, width, height);
  }
  const scale = cover ? Math.max(width / bitmap.width, height / bitmap.height) : 1;
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h);
  const { data } = ctx.getImageData(0, 0, width, height);
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    rgb[j] = data[i];
    rgb[j + 1] = data[i + 1];
    rgb[j + 2] = data[i + 2];
  }
  bitmap.close();
  return rgb;
}

async function png(frame, width, height) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  const image = ctx.createImageData(width, height);
  for (let i = 0, j = 0; i < frame.length; i += 3, j += 4) {
    image.data[j] = frame[i];
    image.data[j + 1] = frame[i + 1];
    image.data[j + 2] = frame[i + 2];
    image.data[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

self.onmessage = async ({ data: { bitmap, crop, density, plan, size, ratio, opts, image, matte } }) => {
  try {
    const width = Math.max(1, Math.round(opts.width * ratio));
    const height = Math.max(1, Math.round(opts.height * ratio));
    const img = { w: bitmap.width, h: bitmap.height, density, x: Math.round(crop.x * density), y: Math.round(crop.y * density), data: pixels(bitmap, bitmap.width, bitmap.height, false, matte) };
    let frame;
    if (opts.look === 'film') {
      frame = renderFilmStill(img, size, filmView(plan.shot, width, height), width, height);
    } else {
      const background = image
        ? { image: pixels(await createImageBitmap(image), width, height, true) }
        : colourBackground(opts.background);
      frame = renderFlat(img, plan, { ...opts, width, height, background }, ratio);
    }
    self.postMessage({ blob: await png(frame, width, height) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
