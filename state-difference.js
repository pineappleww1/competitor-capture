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
  if (!previous || !current) return {};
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

function changedValues(before, after, key, valueKey) {
  const old = new Map();
  for (const item of before[key] ?? []) {
    const values = old.get(item.label) ?? [];
    values.push(item[valueKey]);
    old.set(item.label, values);
  }
  const changes = [];
  for (const item of after[key] ?? []) {
    const values = old.get(item.label);
    if (!values?.length) continue;
    const from = values.shift(), to = item[valueKey];
    if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({label:item.label, from, to});
  }
  return changes;
}

export function snapshotChanges(before, after) {
  if (!before || !after) return {};
  const messages = (after.messages ?? []).filter(msg => !before.messages?.includes(msg));
  const filters = changedValues(before, after, "filters", "selected");
  const fields = changedValues(before, after, "fields", "value").filter(field => !filters.some(f => f.label === field.label));
  const tables = [];
  for (const [index, table] of (after.tables ?? []).entries()) {
    const prior = before.tables?.[index];
    if (!prior) continue;
    const summary = t => ({total:t.total, visibleRows:t.visibleRows ?? t.rows.length, first:t.rows[0] ?? []});
    const from = summary(prior), to = summary(table);
    if (JSON.stringify(from) !== JSON.stringify(to)) tables.push({index,from,to});
  }
  const tab = snap => (snap.tabs ?? []).filter(t=>t.selected).map(t=>t.label).join(" / ");
  const from = tab(before), to = tab(after);
  return {messages,fields,tables,filters,...(from !== to && {tab:{from,to}})};
}

export function differentPage(from, to) {
  if (from === to) return false;
  try {
    const route = url => url.origin + url.pathname + (/^#!?\//.test(url.hash) ? url.hash.split("?")[0] : "");
    return route(new URL(from)) !== route(new URL(to));
  } catch { return true; }
}

// Values on two different pages are not a change made by the step: keep only what the step itself showed.
export function crossPageChanges(changes) {
  if (!changes) return changes;
  const { fields, filters, tables, tab, focusedField, ...rest } = changes;
  return { ...rest, crossPage: true };
}

// Values typed or chosen since the last picture, read at the moment of the click. The click itself may
// close the form (Save), so they never appear in the picture taken afterwards.
function enteredValues(previous, before, seen = []) {
  if (!previous || !before) return [];
  return changedValues(previous, before, "fields", "value")
    .filter(f => f.to && !seen.some(s => s.label === f.label && s.to === f.to));
}

export async function describeState(batch, after, previous, image, incomplete) {
  const before = batch.before;
  const navigated = differentPage(before.url, after.url);
  const changes = navigated ? {crossPage:true} : snapshotChanges(batch.previousSnapshot ?? before.snapshot, after.snapshot);
  const entered = enteredValues(batch.previousSnapshot, before.snapshot, changes.fields);
  if (entered.length) changes.entered = entered;
  const focused = after.snapshot?.focusedField;
  if (!navigated && focused && focused !== before.snapshot?.focusedField) changes.focusedField = focused;
  if (after.observedMessages?.length) {
    changes.transientMessages = after.observedMessages.filter(msg => !after.snapshot?.messages?.includes(msg));
    changes.messages = [...new Set([...(changes.messages ?? []),...after.observedMessages])];
  }
  const oldLayers = new Set(before.layers.map(value => `${value.kind}:${value.label}`));
  const newLayer = (after.openMenuKey && after.layers.find(value => value.key === after.openMenuKey))
    || after.layers.find(value => !oldLayers.has(`${value.kind}:${value.label}`));
  const dismissed = before.layers.find(value => value.kind !== "已选"
    && !after.layers.some(layer => value.kind === layer.kind && value.label === layer.label));
  if (newLayer || dismissed) changes.layer = {opened:newLayer?.label, closed:dismissed?.label, kind:(newLayer || dismissed).kind};
  if (after.url !== before.url) changes.navigation = {from:before.url,to:after.url};
  let difference = {};
  let result;
  if (changes.messages?.length) {
    result = "提示 · " + changes.messages.join("、");
  } else if (navigated) {
    result = `跳转 · ${after.heading || after.title || new URL(after.url).pathname}`;
  } else if (newLayer) {
    const field = batch.actions.at(-1)?.replace(/^点击\s*/, "").replace(/（下拉）$/, "");
    const menus = after.snapshot?.menus ?? [];
    const panel = newLayer.kind === "菜单" && (menus.find(m => m.field === field) || (menus.length === 1 && menus[0]));
    if (panel?.options?.length) {
      const text = panel.options.join("；");
      result = text.length <= 130 ? "菜单 · " + text :
        `菜单 · ${panel.field || "已展开"}（记录 ${panel.options.length} 项，详见文字快照）`;
    } else result = newLayer.label ? `${newLayer.kind} · ${newLayer.label}` : `显示${newLayer.kind}`;
  } else if (dismissed) {
    result = dismissed.label ? `${dismissed.kind}消失 · ${dismissed.label}` : `${dismissed.kind}消失`;
  } else if (changes.tab?.to) {
    result = "切换标签 · " + changes.tab.to;
  } else if (after.heading && after.heading !== before.heading) {
    result = `显示 · ${after.heading}`;
  } else if (after.url !== before.url || after.title !== before.title) {
    result = `跳转 · ${after.heading || after.title || new URL(after.url).pathname}`;
  } else if (changes.fields?.length) {
    const fields = changes.fields;
    result = "填写 · " + fields.slice(0,3).map(f=>`${f.label || "字段"}=${f.to || "空"}`).join("、") + (fields.length>3 ? ` 等 ${fields.length} 项` : "");
  } else if (changes.tables?.length) {
    const {from,to} = changes.tables[0];
    result = "列表更新 · " + (from.total !== to.total ? `${from.total}→${to.total}` : from.visibleRows !== to.visibleRows ? `可见行 ${from.visibleRows}→${to.visibleRows}` : "首行内容变化");
  } else if (changes.filters?.length) {
    result = "筛选 · " + changes.filters.map(f=>`${f.label}：${f.from.join("、") || "空"}→${f.to.join("、") || "空"}`).join("；");
  } else if (changes.focusedField) {
    result = "聚焦 · " + focused;
  } else {
    difference = await compareImages(previous, image).catch(() => ({}));
    if (difference.resized) result = "浏览器视口发生变化";
    else if (difference.changed === true) result = difference.focus ? "界面局部变化" : "可见界面发生变化";
    else result = difference.changed === false ? "相较上一张，未检测到明显画面变化" : "点击后的页面状态";
  }
  return {
    changes,
    action: batch.actions.join(" → ").slice(0, 120),
    result: `${result.slice(0, 148)}${incomplete ? " · 截图时页面仍在变化" : ""}`,
    focus: validRegion(newLayer?.box) ?? difference.focus ?? null
  };
}
