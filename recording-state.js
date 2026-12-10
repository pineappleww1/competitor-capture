export const RECORDER_KEY = "clickRecorder";

export async function readRecorder() {
  return (await chrome.storage.session.get(RECORDER_KEY))[RECORDER_KEY] ?? null;
}

export const stepKind = step => ({ auto: "自动截图", baseline: "起始状态", imported: "补充截图" })[step.kind] ?? "手动截图";

export function validRegion(region) {
  if (!region || !["x", "y", "w", "h"].every(key => Number.isFinite(region[key]))) return null;
  const { x, y, w, h } = region;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) return null;
  return { x, y, w, h };
}

export function regionStyle(region) {
  const box = validRegion(region);
  if (!box) return "";
  const pct = value => (value * 100).toFixed(3) + "%";
  return `left:${pct(box.x)};top:${pct(box.y)};width:${pct(box.w)};height:${pct(box.h)}`;
}

export function cropBounds(region, width, height) {
  const rect = validRegion(region);
  if (!rect || !width || !height) return null;
  const padding = 24;
  const left = Math.max(0, Math.floor(rect.x * width) - padding);
  const top = Math.max(0, Math.floor(rect.y * height) - padding);
  const right = Math.min(width, Math.ceil((rect.x + rect.w) * width) + padding);
  const bottom = Math.min(height, Math.ceil((rect.y + rect.h) * height) + padding);
  return { left, top, width: right - left, height: bottom - top };
}
