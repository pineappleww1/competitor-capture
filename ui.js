import { readImage } from "./db.js";
import { stepName, stepResult } from "./recording-state.js";

const paths = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5 21 21"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></g>',
  record: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="5.2" fill="currentColor" stroke="none"/>',
  play: '<path d="M7 4.2v15.6a1 1 0 0 0 1.5.9l12.3-7.8a1 1 0 0 0 0-1.8L8.5 3.3A1 1 0 0 0 7 4.2z" fill="currentColor" stroke="none"/>',
  settings: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>',
  library: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>'
};

export const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;

// h("button", { class: "pill", onclick }, "文字", child)
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "style") node.style.cssText = value;
    else if (key.startsWith("on") || key === "value" || key === "disabled" || key === "hidden") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  if (tag === "button" && !props?.type) node.type = "button";
  node.append(...children.flat().filter(child => child != null && child !== false));
  return node;
}

export function iconSlot(name, size) {
  const slot = h("span", { class: "ico" });
  slot.innerHTML = icon(name, size);
  return slot;
}

export const iconButton = (name, label, onclick, className = "") =>
  h("button", { class: `round ${className}`, "aria-label": label, title: label, onclick }, iconSlot(name));

export const errorText = error => error?.message || "没成功，请再试一次。";

// ---- Pictures ---------------------------------------------------------------

const pictures = new Map();
let decoding = 0;
const waiting = [];
async function slot(work) {
  if (decoding >= 4) await new Promise(resolve => waiting.push(resolve));
  decoding++;
  try { return await work(); }
  finally { decoding--; waiting.shift()?.(); }
}

// A wall of full-size PNG files would exhaust memory; cards decode a small copy instead.
export function picture(id, width = 0) {
  const key = `${id}@${width}`;
  const cached = pictures.get(key);
  if (cached) {
    pictures.delete(key);
    pictures.set(key, cached);
    return cached;
  }
  const loading = slot(async () => {
    const blob = await readImage(id);
    if (!blob) return "";
    if (!width || (await sizeOf(blob))[0] <= width) return URL.createObjectURL(blob);
    const bitmap = await createImageBitmap(blob, { resizeWidth: width, resizeQuality: "high" });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
    return URL.createObjectURL(await canvas.convertToBlob({ type: "image/webp", quality: .9 }));
  }).catch(() => "");
  pictures.set(key, loading);
  void loading.then(url => { if (!url) pictures.delete(key); });
  if (pictures.size > 500) {
    const [oldest, url] = pictures.entries().next().value;
    pictures.delete(oldest);
    void url.then(value => { if (value) URL.revokeObjectURL(value); });
  }
  return loading;
}

// Stored pictures are PNG; width and height sit at a fixed place in the header.
async function sizeOf(blob) {
  const view = new DataView(await blob.slice(16, 24).arrayBuffer());
  return view.byteLength === 8 ? [view.getUint32(0), view.getUint32(4)] : [0, 0];
}
const sizes = new Map();
export function pictureSize(id) {
  if (!sizes.has(id)) sizes.set(id, readImage(id).then(blob => blob ? sizeOf(blob) : [0, 0], () => [0, 0]));
  return sizes.get(id);
}

const loaders = new WeakMap();
const nearby = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    nearby.unobserve(entry.target);
    loaders.get(entry.target)?.();
  }
}, { rootMargin: "500px", scrollMargin: "500px" });

export function shot(step, width = 0, alt = "") {
  if (step.imageStatus === "missing") return h("span", { class: "no-shot" }, "这一步没截到图");
  const img = h("img", { alt, draggable: "false" });
  loaders.set(img, async () => {
    const url = await picture(step.id, width);
    if (url) img.src = url;
    else img.replaceWith(h("span", { class: "no-shot" }, "图片打不开"));
  });
  nearby.observe(img);
  return img;
}

export function ring(mark, live = false) {
  const pct = value => (value * 100).toFixed(3) + "%";
  return h("span", { class: live ? "ring live" : "ring", style: `left:${pct(mark.x)};top:${pct(mark.y)};width:${pct(mark.w)};height:${pct(mark.h)}` });
}

// First and last picture joined by a curve: where it started and where it got to.
export function cover(flow, width = 640) {
  const steps = flow.steps.filter(step => step.imageStatus !== "missing");
  const box = h("span", { class: steps.length > 1 ? "cover" : "cover single" });
  if (!steps.length) box.append(h("span", { class: "no-shot" }, "还没有画面"));
  else {
    box.append(shot(steps[0], width));
    if (steps.length > 1) {
      box.insertAdjacentHTML("beforeend", '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M68 21C78 21 82 24 82 36" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>');
      box.append(shot(steps.at(-1), width));
    }
  }
  return box;
}

const TONES = ["#0d6051", "#3b5b92", "#8a4b2a", "#6a4a86", "#2f6f7e", "#7a5a12", "#93405a"];
export function appIcon(project, size = 34) {
  if (project?.icon) return h("img", { class: "app", src: project.icon, alt: "", width: size, height: size });
  const name = project?.name || "?";
  const tone = TONES[[...name].reduce((sum, char) => sum + char.codePointAt(0), 0) % TONES.length];
  return h("span", { class: "app letter", "aria-hidden": "true", style: `width:${size}px;height:${size}px;background:${tone};font-size:${Math.round(size * .5)}px` }, [...name][0].toUpperCase());
}

// Long walls are built as they are scrolled to.
export function wall(items, make, column = "340px", gap = "") {
  const grid = h("div", { class: "grid", style: `--col:${column};${gap && `gap:${gap}`}` });
  const end = h("div", {});
  let count = 0;
  const add = () => { grid.append(...items.slice(count, count + 60).map(make)); count += 60; };
  add();
  const more = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    add();
    // Observing again reports at once when the end is still in reach.
    more.unobserve(end);
    if (count < items.length) more.observe(end);
  }, { rootMargin: "900px" });
  if (count < items.length) more.observe(end);
  return [grid, end];
}

// ---- Words ------------------------------------------------------------------

export function dayName(value) {
  const date = new Date(value), now = new Date();
  const day = time => new Date(time.getFullYear(), time.getMonth(), time.getDate()).getTime();
  const gap = Math.round((day(now) - day(date)) / 86400000);
  if (gap === 0) return "今天";
  if (gap === 1) return "昨天";
  return (date.getFullYear() === now.getFullYear() ? "" : `${date.getFullYear()} 年 `) + `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}
export const flowTime = flow => flow.steps.at(-1)?.at ?? flow.completedAt ?? "";
export const flowMeta = (project, flow) =>
  [project.name, `${flow.steps.length} 步`, flowTime(flow) && dayName(flowTime(flow))].filter(Boolean).join(" · ");

export function flowText(project, flow) {
  const lines = [`${project.name}：${flow.name}`];
  if (flow.goal) lines.push(`想验证：${flow.goal}`);
  flow.steps.forEach((step, index) => {
    lines.push(`${index + 1}. ${stepName(step)}${stepResult(step) ? ` → ${stepResult(step)}` : ""}${step.url ? `（${step.url}）` : ""}`);
    if (step.note) lines.push(`   笔记：${step.note}`);
  });
  if (flow.note) lines.push(`值得学：${flow.note}`);
  return lines.join("\n");
}

// ---- Feedback ---------------------------------------------------------------

let toastTimer;
export function toast(message, action) {
  document.querySelector(".toast")?.remove();
  clearTimeout(toastTimer);
  const box = h("div", { class: "toast", role: "status" }, h("span", {}, message));
  const close = () => box.remove();
  if (action) box.append(h("button", { onclick: async () => {
    close();
    try { await action.run(); } catch (error) { toast(errorText(error)); }
  } }, action.label));
  // Everything outside an open modal dialog is inert, including an "撤销" button.
  ([...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body).append(box);
  toastTimer = setTimeout(close, action ? 8000 : 3200);
}

export async function attempt(work, control) {
  if (control) control.disabled = true;
  try { return await work(); }
  catch (error) { toast(errorText(error)); }
  finally { if (control) control.disabled = false; }
}

export async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch { toast("没复制成功，浏览器没有允许"); }
}

export function openMenu(trigger, items) {
  const menu = h("div", { class: "menu", popover: "auto", role: "menu" }, items.filter(Boolean).map(item =>
    h("button", { role: "menuitem", class: item.danger ? "danger" : "", disabled: item.disabled ?? false,
      onclick: () => { menu.hidePopover(); item.run(); } }, item.label)));
  trigger.after(menu);
  menu.addEventListener("toggle", event => {
    trigger.setAttribute("aria-expanded", String(event.newState === "open"));
    if (event.newState === "closed") menu.remove();
  });
  menu.addEventListener("keydown", event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const list = [...menu.querySelectorAll("button:enabled")];
    list[(list.indexOf(document.activeElement) + step + list.length) % list.length].focus();
  });
  menu.showPopover();
  const at = trigger.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, at.right - menu.offsetWidth)) + "px";
  menu.style.top = Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, at.bottom + 8)) + "px";
  menu.querySelector("button:enabled")?.focus({ preventScroll: true });
}

// Saves while typing and when the field is left. Call field.flush() before taking it off the page.
window.addEventListener("pagehide", () => document.querySelectorAll("input, textarea").forEach(field => field.flush?.()));
export function autosave(field, save) {
  let timer, saved = field.value;
  const flush = () => {
    clearTimeout(timer);
    if (field.value === saved) return;
    const value = field.value;
    saved = value;
    void save(value).catch(error => { saved = null; toast(errorText(error)); });
  };
  field.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(flush, 600); });
  field.addEventListener("blur", flush);
  field.flush = flush;
  return field;
}

export function workspaceUrl(route = {}) {
  const url = new URL(chrome.runtime.getURL("workspace.html"));
  for (const [key, value] of Object.entries(route)) if (value != null && value !== "") url.searchParams.set(key, value);
  return url.href;
}

export async function openWorkspace(route) {
  const url = workspaceUrl(route);
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] }).catch(() => []);
  const open = contexts.find(item => item.documentUrl?.startsWith(workspaceUrl()));
  if (open) {
    await chrome.tabs.update(open.tabId, { url, active: true });
    await chrome.windows.update(open.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
}

export async function shortcutKeys() {
  const command = (await chrome.commands.getAll()).find(item => item.name === "capture-step");
  return command?.shortcut || "";
}
