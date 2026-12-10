import { validRegion } from "./recording-state.js";

async function pixels(image, canvas) {
  const bitmap = await createImageBitmap(image);
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { data: context.getImageData(0, 0, canvas.width, canvas.height).data, size: `${bitmap.width}x${bitmap.height}` };
  } finally {
    bitmap.close();
  }
}

async function compareImages(previous, current) {
  if (!previous) return {};
  const width = 150;
  const height = 96;
  const cell = 6;
  const columns = width / cell;
  const canvas = new OffscreenCanvas(width, height);
  const before = await pixels(previous, canvas);
  const after = await pixels(current, canvas);
  if (before.size !== after.size) return { resized: true };

  const counts = new Uint16Array(columns * height / cell);
  let changes = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const delta = Math.abs(after.data[i] - before.data[i])
        + Math.abs(after.data[i + 1] - before.data[i + 1])
        + Math.abs(after.data[i + 2] - before.data[i + 2]);
      if (delta > 56) {
        counts[Math.floor(y / cell) * columns + Math.floor(x / cell)]++;
        changes++;
      }
    }
  }
  if (changes < 6) return { changed: false };
  if (changes > width * height * 0.33) return { changed: true };

  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < 3) continue;
    const x = i % columns * cell;
    const y = Math.floor(i / columns) * cell;
    left = Math.min(left, Math.max(0, x - cell));
    top = Math.min(top, Math.max(0, y - cell));
    right = Math.max(right, Math.min(width, x + cell * 2));
    bottom = Math.max(bottom, Math.min(height, y + cell * 2));
  }
  const coverage = (right - left) * (bottom - top) / (width * height);
  const focus = right > left && bottom > top && coverage < .58
    ? validRegion({ x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height })
    : null;
  return { changed: true, focus };
}

export async function describeState(batch, after, previous, image, incomplete) {
  const before = batch.before;
  const oldLayers = new Set(before.layers.map(value => `${value.kind}:${value.label}`));
  const newLayer = (after.openMenuKey && after.layers.find(value => value.key === after.openMenuKey))
    || after.layers.find(value => !oldLayers.has(`${value.kind}:${value.label}`));
  const dismissed = before.layers.find(value => value.kind !== "已选"
    && !after.layers.some(layer => value.kind === layer.kind && value.label === layer.label));
  const difference = await compareImages(previous, image).catch(() => ({}));
  let result;
  if (newLayer) {
    result = newLayer.label ? `${newLayer.kind} · ${newLayer.label}` : `显示${newLayer.kind}`;
  } else if (after.heading && after.heading !== before.heading) {
    result = `显示 · ${after.heading}`;
  } else if (after.url !== before.url || after.title !== before.title) {
    result = `跳转 · ${after.heading || after.title || new URL(after.url).pathname}`;
  } else if (dismissed) {
    result = dismissed.label ? `${dismissed.kind}消失 · ${dismissed.label}` : `${dismissed.kind}消失`;
  } else if (difference.resized) {
    result = "浏览器视口发生变化";
  } else if (difference.changed === true) {
    result = difference.focus ? "界面局部变化" : "可见界面发生变化";
  } else {
    result = difference.changed === false ? "相较上一张，未检测到明显画面变化" : "点击后的页面状态";
  }
  return {
    action: batch.actions.join(" → ").slice(0, 120),
    result: `${result.slice(0, 148)}${incomplete ? " · 截图时页面仍在变化" : ""}`,
    focus: validRegion(newLayer?.box) ?? difference.focus ?? null
  };
}
