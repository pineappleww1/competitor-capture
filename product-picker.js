import { appIcon, h, icon, iconButton } from "./ui.js";

const chevron = () => {
  const slot = h("span", { class: "ico" });
  slot.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  return slot;
};

// products: [{ project, count, last }]. One button however many products there are.
export function productPicker(products, selectedId, choose) {
  if (products.length < 2 && !selectedId) return null;
  const list = products.toSorted((a, b) => b.last.localeCompare(a.last));
  const current = list.find(item => item.project.id === selectedId)?.project;
  const trigger = h("button", { class: `pill picker${current ? " on" : ""}`, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `产品：${current?.name ?? "全部产品"}` },
    current && appIcon(current, 22), h("span", {}, current?.name ?? "全部产品"), chevron());
  trigger.onclick = () => open(trigger, list, selectedId, choose);
  return h("div", { class: "picker-box" }, trigger, current && iconButton("close", "看全部产品", () => choose("")));
}

function open(trigger, list, selectedId, choose) {
  const total = list.reduce((sum, item) => sum + item.count, 0);
  const row = (project, name, count) => h("button", { "aria-current": (project?.id ?? "") === selectedId ? "true" : null, onclick: () => { box.hidePopover(); choose(project?.id ?? ""); } },
    project ? appIcon(project, 28) : h("span", { class: "all-products", "aria-hidden": "true" }), h("span", {}, name), h("small", {}, count));
  const rows = h("div", { class: "rows" });
  const search = h("input", { type: "search", "aria-label": "找产品", placeholder: "找产品", autocomplete: "off" });
  const slot = h("span", { class: "ico" });
  slot.innerHTML = icon("search", 18);
  const fill = () => {
    const word = search.value.trim().toLowerCase();
    const found = list.filter(({ project }) => [project.name, ...(project.sites ?? [])].join(" ").toLowerCase().includes(word));
    rows.replaceChildren(...(word ? [] : [row(null, "全部产品", total)]), ...found.map(({ project, count }) => row(project, project.name, count)),
      ...(found.length ? [] : [h("p", { class: "muted" }, `没有找到「${search.value.trim()}」`)]));
  };
  const box = h("div", { class: "menu product-menu", popover: "auto", role: "dialog", "aria-label": "选产品" }, list.length > 7 && h("label", {}, slot, search), rows);
  search.oninput = fill;
  box.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target === search) { event.preventDefault(); return rows.querySelector("button")?.click(); }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const stops = [...(search.isConnected ? [search] : []), ...rows.querySelectorAll("button")];
    stops[(stops.indexOf(document.activeElement) + step + stops.length) % stops.length].focus();
  });
  box.addEventListener("toggle", event => {
    trigger.setAttribute("aria-expanded", String(event.newState === "open"));
    if (event.newState === "closed") box.remove();
  });
  fill();
  trigger.after(box);
  box.showPopover();
  const at = trigger.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, at.left)) + "px";
  box.style.top = at.bottom + 8 + "px";
  box.style.maxHeight = Math.max(200, Math.min(460, innerHeight - at.bottom - 24)) + "px";
  (search.isConnected ? search : rows.querySelector("button")).focus({ preventScroll: true });
}
