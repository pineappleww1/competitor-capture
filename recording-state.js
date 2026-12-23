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

// What people read: 点击「分享」. The stored action keeps its original wording for exports.
export function stepName(step) {
  if (step.kind === "baseline" && step.action === "自动录制起点") return "开始的画面";
  const name = step.action || step.title || "没有名字的一步";
  const click = /^点击 (?!.* → )(.+)$/.exec(name);
  return click ? `点击「${click[1]}」` : name;
}

// What visibly happened, without the recorder's own remarks about timing.
export function stepResult(step) {
  const text = (step.result ?? "").replace(/ · (?:未等稳定（后续操作打断）|可能含下一次按下后的变化|展开早期画面|早期画面|截图时页面仍在变化)/g, "");
  return ["点击后的页面状态", "相较上一张，未检测到明显画面变化", "开始记录时的页面状态", "界面局部变化", "可见界面发生变化", "浏览器视口发生变化"].includes(text) ? "" : text;
}

// Where the next click landed, drawn on the picture that was on screen at that moment.
export function clickMarks(steps) {
  const marks = steps.map(() => null);
  const at = new Map(steps.map((step, index) => [step.eventId, index]));
  steps.forEach((step, index) => {
    const shown = step.click?.on ? at.get(step.click.on) : undefined;
    if (shown !== undefined && shown < index && steps[shown].imageStatus !== "missing") marks[shown] ??= validRegion(step.click);
  });
  return marks;
}
