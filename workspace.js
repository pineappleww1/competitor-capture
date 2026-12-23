import { changes, directoryContents, findFlow, readState, removeDirectoryItem, renameProject } from "./db.js";
import { RECORDER_KEY, stepName } from "./recording-state.js";
import { backupLibrary, downloadArchive, restoreLibrary } from "./archive.js";
import { exportProject } from "./project-export.js";
import { addSample, sampleImage } from "./sample.js";
import { hostOf } from "./site.js";
import { askDelete, askForm } from "./dialogs.js";
import { closeComponent, componentsPage, componentProjects, openComponent } from "./components.js";
import { closeFlow, flowPage } from "./flow-view.js";
import { appIcon, attempt, cover, flowMeta, flowTime, h, icon, iconButton, iconSlot, openMenu, shot, toast, workspaceUrl } from "./ui.js";

const $ = id => document.getElementById(id);
const TABS = [["home", "录制"], ["shots", "画面"], ["comps", "组件"]];
let lib;
let route = readRoute();
let query = "";
let stale = false;

$("search-icon").innerHTML = icon("search", 18);
$("more").innerHTML = icon("more");
$("record").append(iconSlot("record", 18), "开始录制");

function readRoute() {
  const params = new URLSearchParams(location.search);
  const tab = params.get("tab");
  return { tab: TABS.some(([id]) => id === tab) ? tab : "home", product: params.get("product") ?? "", flowId: params.get("flowId") ?? "",
    step: params.get("step") ?? "", comp: params.get("comp") ?? "" };
}

// The address always says what is on screen, so back, forward, reload and links work.
export function go(next, replace = false) {
  const previous = route;
  route = { tab: "home", product: "", flowId: "", step: "", comp: "", ...next };
  const { tab, ...rest } = route;
  history[replace ? "replaceState" : "pushState"]({ from: replace ? history.state?.from : true, scroll: 0 }, "", workspaceUrl({ ...rest, tab: tab === "home" ? "" : tab }));
  show(previous);
}
export const back = fallback => history.state?.from ? history.back() : go(fallback, true);
window.addEventListener("popstate", () => { const previous = route; route = readRoute(); show(previous); });

function show(previous) {
  if (previous.tab !== route.tab) query = $("search").value = "";
  const samePage = previous.tab === route.tab && previous.flowId === route.flowId;
  const top = samePage ? scrollY : (places.get(pageKey(route)) ?? 0);
  if (!samePage) places.set(pageKey(previous), leftAt);
  render();
  if (!samePage) scrollTo(0, top);
}
const places = new Map();
const pageKey = value => value.flowId ? "flow" : value.tab + value.product;
let leftAt = 0;
addEventListener("scroll", () => { leftAt = scrollY; }, { passive: true });

export async function refresh() {
  lib = await readState();
  render();
}
const context = () => ({ lib, route, query, go, back, refresh });

function render() {
  if (!lib) return;
  stale = false;
  const flows = allFlows();
  const place = route.flowId && findFlow(lib, route.flowId);
  if (route.flowId && !place.flow) {
    toast("这条录制已经不在了");
    return go({}, true);
  }
  $("top").hidden = Boolean(place);
  document.title = place ? `${place.flow.name} · 竞品影档` : "竞品影档";
  if (!place) closeFlow();
  if (place || route.tab !== "comps") closeComponent();
  if (place) return flowPage($("view"), place, context());
  const hasComponents = componentProjects(lib).length > 0;
  $("tabs").replaceChildren(...TABS.map(([tab, label]) => h("button", { class: "tab", "aria-current": route.tab === tab ? "page" : null, onclick: () => go({ tab }) }, label)));
  $("search-box").firstElementChild.hidden = !flows.length && !hasComponents;
  $("search").placeholder = route.tab === "comps" ? "搜组件" : "搜产品、录制、步骤";
  if (!flows.length && !hasComponents) return $("view").replaceChildren(welcome());
  if (route.tab === "comps") {
    componentsPage($("view"), context(), productChips(componentProjects(lib)));
    if (route.comp) openComponent(route.comp, context()); else closeComponent();
    return;
  }
  const owners = lib.projects.filter(project => project.modules.length || !componentProjects(lib).includes(project));
  if (route.product && !owners.some(project => project.id === route.product)) return go({ tab: route.tab }, true);
  $("view").replaceChildren(h("main", { class: "page" }, pageHead(), productChips(owners), h("div", { id: "results" })));
  results();
}

const allFlows = () => lib.projects.flatMap(project => project.modules.flatMap(module => module.flows.map(flow => ({ project, module, flow }))))
  .sort((a, b) => flowTime(b.flow).localeCompare(flowTime(a.flow)));
const matches = (...words) => !query || words.join(" ").toLowerCase().includes(query);

// ---- Home and pictures ------------------------------------------------------------

function pageHead() {
  const project = lib.projects.find(item => item.id === route.product);
  if (!project) return h("div", { class: "page-head" }, h("h1", {}, route.tab === "shots" ? "所有画面" : "我的录制"));
  return h("div", { class: "page-head" }, appIcon(project, 40), h("h1", {}, project.name),
    h("button", { class: "pill", onclick: event => attempt(async () => {
      toast("正在整理，图片多时要等一会儿");
      await downloadArchive(await exportProject(lib.projects.find(item => item.id === project.id)));
      toast("已导出，解压后把整个文件夹交给 AI");
    }, event.currentTarget) }, "导出给 AI"),
    iconButton("more", "更多", event => openMenu(event.currentTarget, [
      { label: "改名", run: () => askForm({ title: "给产品改名", fields: [{ name: "name", label: "产品名", value: project.name }],
        save: async ({ name }) => { await renameProject(project.id, name); await refresh(); } }) },
      { label: "删除产品", danger: true, run: () => deleteProject(project) }
    ]), "tile"));
}

function deleteProject(project) {
  const { flows, steps, modules } = directoryContents(lib, { projectId: project.id });
  const samples = (lib.uiSamples ?? []).filter(item => item.projectId === project.id).length;
  const what = [`${flows.length} 条录制`, `${steps.length} 张图`, samples && `${samples} 个组件`].filter(Boolean).join("、");
  askDelete({ title: `删除「${project.name}」？`, text: `会删掉里面的 ${what}，删掉后找不回来。`, run: async () => {
    await removeDirectoryItem({ projectId: project.id }, { modules: modules.length, flows: flows.length, steps: steps.length });
    go({ tab: route.tab }, true);
    await refresh();
    toast(`已删除「${project.name}」`);
  } });
}

function productChips(projects) {
  if (projects.length < 2 && !route.product) return null;
  const chip = (project, label, on) => h("button", { class: "chip", "aria-pressed": String(on),
    onclick: () => go({ tab: route.tab, product: project?.id ?? "" }, true) }, project && appIcon(project, 20), label);
  return h("div", { class: "chips" }, chip(null, "全部", !route.product), projects.map(project => chip(project, project.name, project.id === route.product)));
}

function results() {
  const box = $("results");
  if (!box) return;
  const flows = allFlows().filter(item => !route.product || item.project.id === route.product);
  if (route.tab === "shots") {
    const steps = flows.flatMap(item => item.flow.steps.map(step => ({ ...item, step })))
      .filter(({ project, flow, step }) => step.imageStatus !== "missing" && matches(stepName(step), step.result, step.note, flow.name, project.name));
    return fill(box, steps, stepCard, "270px");
  }
  fill(box, flows.filter(({ project, module, flow }) => matches(flow.name, project.name, module.name, flow.note, ...flow.steps.flatMap(step => [stepName(step), step.result, step.note]))), flowCard);
}

// Long walls are built as they are scrolled to.
let more;
function fill(box, items, make, column) {
  more?.disconnect();
  if (!items.length) return box.replaceChildren(h("p", { class: "none" }, query ? `没有找到「${$("search").value.trim()}」` : "这里还没有录制"));
  const grid = h("div", { class: "grid", style: column && `--col:${column}` });
  const end = h("div", {});
  let count = 0;
  const add = () => { grid.append(...items.slice(count, count + 60).map(make)); count += 60; if (count >= items.length) more.disconnect(); };
  more = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { add(); more.unobserve(end); if (count < items.length) more.observe(end); } }, { rootMargin: "900px" });
  box.replaceChildren(grid, end);
  more.observe(end);
  add();
}

function flowCard({ project, flow }) {
  const steps = flow.steps.filter(step => step.imageStatus !== "missing");
  const front = cover(flow);
  let at = -1, panel;
  const leave = () => { panel?.remove(); panel = null; at = -1; };
  // Moving across the cover flips through the recording without opening it.
  const move = event => {
    if (steps.length < 2 || event.pointerType === "touch") return;
    const bounds = front.getBoundingClientRect();
    if (event.clientY > bounds.bottom) return leave();
    const next = Math.max(0, Math.min(steps.length - 1, Math.floor((event.clientX - bounds.left) / bounds.width * steps.length)));
    if (next === at) return;
    at = next;
    if (!panel) front.append(panel = h("span", { class: "preview" }, steps.map((step, index) => { const img = shot(step, 640); img.hidden = index > 0; return img; }),
      h("span", { class: "now" }, h("b", {}), h("span", { class: "bars" }, steps.map(() => h("i", {}))))));
    [...panel.children].slice(0, -1).forEach((img, index) => { img.hidden = index !== at; });
    panel.querySelector("b").textContent = stepName(steps[at]);
    panel.querySelectorAll("i").forEach((bar, index) => bar.classList.toggle("on", index <= at));
  };
  const status = lib.recording?.flowId === flow.id ? "正在录" : flow.completedAt ? "" : "没录完";
  return h("button", { class: "card", onclick: () => go({ flowId: flow.id }), onpointermove: move, onpointerleave: leave }, front,
    h("span", { class: "about" }, appIcon(project), h("span", {}, h("strong", {}, flow.name),
      h("small", {}, status && h("em", {}, `${status} · `), flowMeta(project, flow)))));
}

const stepCard = ({ project, flow, step }) => h("button", { class: "pic", onclick: () => go({ flowId: flow.id, step: step.id }), title: `${project.name} · ${flow.name}` },
  h("span", { class: "frame" }, shot(step, 560)), h("span", { class: "cap" }, appIcon(project, 20), h("span", {}, stepName(step))));

function welcome() {
  const box = h("span", { class: "cover" }, h("img", { src: sampleImage(4), alt: "" }), h("img", { src: sampleImage(5), alt: "" }));
  return h("main", { class: "welcome" },
    h("div", {}, h("h1", {}, "看到好设计，", h("br"), "录下来"), h("p", {}, "你照常点网页，每点一下存一张图。"),
      h("button", { class: "pill go big", onclick: openRecord }, "录第一条")),
    h("button", { onclick: event => attempt(async () => { const flowId = await addSample(); lib = await readState(); go({ flowId }); }, event.currentTarget) },
      box, "先看一条示例：在 Excalidraw 画图并分享"));
}

// ---- Header ---------------------------------------------------------------------

function openRecord() {
  const hosts = [...new Set(allFlows().map(({ flow }) => hostOf(flow.steps.findLast(step => step.url)?.url)).filter(Boolean))].slice(0, 12);
  askForm({ title: "想录哪个网页？", action: "打开", fields: [{ name: "url", label: "网址", max: 2000, options: hosts, placeholder: "例如 excalidraw.com" }],
    save: async ({ url }) => {
      const text = url.trim();
      const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
      const host = /\s/.test(text) ? "" : hostOf(address);
      if (!host.includes(".") && !host.startsWith("localhost")) throw new Error("这个网址不对，再检查一下。");
      // Must be called before anything is awaited, or Chrome no longer counts it as the user's click.
      const panel = chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).catch(() => {});
      await chrome.tabs.create({ url: address });
      await panel;
    } });
}
$("record").onclick = openRecord;

$("more").onclick = event => openMenu(event.currentTarget, [
  { label: "备份资料库", run: () => attempt(async () => {
    toast("正在备份，图片多时要等一会儿");
    await downloadArchive(await backupLibrary());
    toast("备份已存好");
  }) },
  { label: "恢复备份", run: () => $("backup-file").click() }
]);
$("backup-file").onchange = () => {
  const [file] = $("backup-file").files;
  $("backup-file").value = "";
  if (file) void attempt(async () => {
    toast("正在恢复…");
    const { added } = await restoreLibrary(file);
    await refresh();
    toast(added ? `恢复好了，多了 ${added} 张图` : "恢复好了，里面的图这里都已经有了");
  });
};

$("search").oninput = () => {
  query = $("search").value.trim().toLowerCase();
  if (route.tab === "comps") componentsPage($("view"), context(), productChips(componentProjects(lib)));
  else results();
};

// ---- Live updates -----------------------------------------------------------------

// Another window saved something. Never rebuild under someone who is typing.
const typing = () => $("view").contains(document.activeElement) && document.activeElement.matches("input,textarea")
  || Boolean(document.querySelector("dialog[open] :is(input,textarea):focus"));
let timer;
function changed() {
  stale = true;
  clearTimeout(timer);
  timer = setTimeout(() => { if (stale && !typing()) void refresh().catch(error => toast(error.message)); }, 250);
}
changes.onmessage = changed;
document.addEventListener("focusout", () => { if (stale) changed(); });
chrome.storage.onChanged.addListener((updates, area) => { if (area === "session" && RECORDER_KEY in updates) changed(); });

void refresh().catch(error => toast(error.message));
