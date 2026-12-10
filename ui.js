import { idsOf, locate } from "./db.js";

const paths = {
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  compare: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M12 5v14"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 5h6l2 2h10v12H3z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  flow: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M6 7v5c0 4 3 7 7 7h3M9 5h10"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  external: '<path d="M13 4h7v7m0-7-10 10m8-1v7H4V6h7"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 17v3h16v-3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  edit: '<path d="m4 16-.8 4.8L8 20 20 8l-4-4zM13 7l4 4"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  screen: '<path d="M3 4h18v13H3zM8 21h8m-4-4v4"/>',
  record: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  archive: '<path d="M3 4h18v4H3zm2 4v12h14V8m-10 4h6"/>',
  expand: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  key: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h1m4 0h2m4 0h1M6 13h1m4 0h2m4 0h1M8 16h8"/>'
};

export const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;

export function decorate() {
  for (const slot of document.querySelectorAll("[data-icon]")) {
    slot.innerHTML = icon(slot.dataset.icon, Number(slot.dataset.size) || 18);
  }
}

export function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value != null) node.textContent = value;
  return node;
}

export function button(label, symbol, className = "button", handler) {
  const node = element("button", className);
  node.type = "button";
  if (symbol) node.innerHTML = icon(symbol);
  if (label) node.append(element("span", "", label));
  if (handler) node.addEventListener("click", handler);
  return node;
}

export function showStatus(node, message, kind = "info") {
  node.textContent = message;
  node.dataset.kind = kind;
  node.hidden = !message;
}

export function errorText(error) {
  return error?.message || "操作未完成，请重试。";
}

export function workspaceUrl(ids = {}, finish = false) {
  const url = new URL(chrome.runtime.getURL("workspace.html"));
  for (const [key, value] of Object.entries(ids ?? {})) {
    if (value && key.endsWith("Id") && key !== "sessionId") url.searchParams.set(key, value);
  }
  if (finish) url.searchParams.set("finish", "1");
  return url.href;
}

export function defaultSelection(state) {
  const { project, module, flow } = locate(state, state.recording);
  if (flow) return idsOf(project, module, flow);
  for (const entry of state.projects) {
    const available = entry.modules.find(item => item.flows.length);
    if (available) return idsOf(entry, available, available.flows[0]);
  }
  const first = state.projects[0];
  return idsOf(first, first?.modules[0], first?.modules[0]?.flows[0]);
}

export async function getShortcut() {
  const commands = await chrome.commands.getAll();
  const command = commands.find(item => item.name === "capture-step");
  return command?.shortcut || "";
}

export function setShortcut(node, shortcut) {
  node.replaceChildren();
  if (!shortcut) {
    node.append(element("span", "muted", "快捷键未分配，可在浏览器扩展快捷键页面设置。"));
    return;
  }
  const keys = shortcut.includes("+")
    ? shortcut.split("+").map(key => key.trim())
    : shortcut.match(/[⌃⇧⌥⌘]|[^⌃⇧⌥⌘]+/g) ?? [shortcut];
  keys.forEach(key => node.append(element("kbd", "", key)));
}

export function dialogFocus(dialog, field) {
  dialog.showModal();
  field?.focus();
}
