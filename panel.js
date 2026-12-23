import { changes, locate, findFlow, readState, removeFlow, removeSample, removeStep, restoreFlow, restoreSample, restoreStep, updateFlow } from "./db.js";
import { RECORDER_KEY, readRecorder, stepName } from "./recording-state.js";
import { hostOf, productName, projectForHost, readSite } from "./site.js";
import { mainValues, sampleName } from "./component-model.js";
import { appIcon, attempt, autosave, cover, flowMeta, flowTime, h, icon, iconButton, iconSlot, openWorkspace, shortcutKeys, shot, toast } from "./ui.js";

const $ = id => document.getElementById(id);
const view = $("view");
const EVERY_SITE = { origins: ["<all_urls>"] };
let lib, tab, recorder, everywhere, options, iconClick;
let screen = "main";      // main | settings | pick | done
let doneId = "";
let picking = null;       // { since, sampleId }
let site = null;          // { key, name, icon, host }
let shown = "";           // what the current DOM was built from
let movedAt = 0;
let turn = 0;
let busy = false;

$("settings").innerHTML = icon("settings");
$("library").innerHTML = icon("library");

const send = async message => {
  const reply = await chrome.runtime.sendMessage({ icon: site?.icon, ...message, tabId: tab?.id, windowId: tab?.windowId });
  if (!reply || reply.error) throw new Error(reply?.error || "没成功，请再试一次。");
  return reply;
};

async function refresh() {
  const mine = ++turn;
  const [state, session, [active], all, local, { iconClick: click }] = await Promise.all([
    readState(), readRecorder(), chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.permissions.contains(EVERY_SITE), chrome.storage.local.get({ captureMinimumWait: 0, maskContacts: true }),
    chrome.storage.session.get("iconClick")
  ]);
  if (mine !== turn) return;
  [lib, recorder, tab, everywhere, options, iconClick] = [state, session, active, all, local, click];
  const host = hostOf(tab?.url);
  const known = projectForHost(lib, host);
  if (!host) site = null;
  else if (site?.host !== host || known && known.name !== site.name) {
    site = { host, name: known?.name ?? productName({ host, title: tab.title }), icon: known?.icon };
    if (!known) void nameSite(tab.id, host);
  }
  render();
}
// A BroadcastChannel does not hear its own messages, so edits made here refresh explicitly.
const reload = () => refresh().catch(error => toast(error.message));

async function nameSite(tabId, host) {
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: readSite });
    if (site?.host !== host || !result?.result) return;
    site = { host, name: productName({ ...result.result, host }), icon: result.result.icon };
    if (screen === "main") render();
  } catch { /* The address is enough. */ }
}

// Rebuild only when something visible changed; typing and scrolling survive background updates.
function render() {
  $("settings").setAttribute("aria-pressed", String(screen === "settings"));
  const { flow } = locate(lib, lib.recording);
  const live = flow && !flow.completedAt;
  if (live && screen === "done") screen = "main";
  if (screen === "settings") return build(["settings", everywhere, options], settingsView);
  if (screen === "pick") return pickView();
  if (screen === "done") {
    const place = findFlow(lib, doneId);
    if (place.flow) return build(["done", doneId], () => doneView(place));
    screen = "main";
  }
  if (live) return liveView(flow);
  build(["idle", tab?.id, tab?.url, site, blocked(), recent().map(item => [item.flow.id, item.flow.name, item.project.name, item.project.icon?.length, item.flow.steps.length])], idleView);
}
function build(key, make) {
  key = JSON.stringify(key);
  if (key === shown) return;
  shown = key;
  view.replaceChildren(...[make()].flat().filter(Boolean));
}

const recent = () => lib.projects.flatMap(project => project.modules.flatMap(module => module.flows.map(flow => ({ project, flow }))))
  .filter(item => item.flow.steps.length).sort((a, b) => flowTime(b.flow).localeCompare(flowTime(a.flow))).slice(0, 3);
const reachable = () => Boolean(site);
const blocked = () => !tab?.url && iconClick?.tabId === tab?.id && iconClick.at > movedAt;

// ---- Before recording ---------------------------------------------------------

function idleView() {
  const latest = recent();
  const list = latest.length ? [h("div", { class: "recent-title" }, "最近录的"), ...latest.map(({ project, flow }) =>
    h("button", { class: "recent", onclick: () => openWorkspace({ flowId: flow.id }) },
      h("span", { class: "thumb" }, shot(flow.steps.at(-1), 240)),
      h("span", {}, h("strong", {}, flow.name), h("small", {}, flowMeta(project, flow)))))] : [];
  if (!reachable()) return [accessHint(), ...list];
  return [
    h("div", { class: "site" }, appIcon(site, 42), h("div", {}, h("strong", {}, site.name), h("small", {}, site.host))),
    h("button", { class: "pill go wide start", onclick: event => start(event.currentTarget) }, iconSlot("record", 18), "开始录制"),
    h("button", { class: "pill big wide", onclick: event => pick(event.currentTarget) }, "取一个组件"),
    ...list
  ];
}

function accessHint(continuing = false) {
  if (tab?.url || blocked()) {
    return h("div", { class: "hint" }, h("strong", {}, blocked() ? "这个网页不让截图，换一个试试" : "打开你想录的网页"));
  }
  return h("div", { class: "hint" },
    h("strong", {}, "点一下浏览器右上角的", h("img", { class: "badge", src: "icons/48.png", alt: "竞品影档图标" }), continuing ? "，接着录这个网页" : "，就能录这个网页"),
    h("button", { class: "pill", onclick: askEverySite }, "以后都不用点"));
}

async function askEverySite() {
  try {
    if (await chrome.permissions.request(EVERY_SITE)) await reload();
  } catch (error) { toast(error.message); }
}

const start = button => attempt(async () => {
  await send({ type: "record" });
  screen = "main";
  await refresh();
}, button);

// ---- Recording ------------------------------------------------------------------

let rows = new Map();
function liveView(flow) {
  build(["live", flow.id], () => {
    rows = new Map();
    return [
      h("div", { class: "live-head" }, h("span", { class: "dot" }), h("span", { role: "status", id: "count" }),
        h("button", { class: "pill bare", onclick: drop }, "放弃")),
      h("div", { id: "notice", class: "notice", hidden: true }),
      h("ol", { class: "steps", id: "steps" }),
      h("div", { class: "row" },
        h("button", { class: "pill big", id: "extra", onclick: event => extra(event.currentTarget) }, "补一张"),
        h("button", { class: "pill big go", id: "finish", onclick: finish }, "完成"))
    ];
  });
  $("count").textContent = `正在录 · ${flow.steps.length} 步`;
  $("finish").disabled = busy || !flow.steps.length;
  $("extra").disabled = busy || !reachable();
  showNotice();
  const list = $("steps");
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const alive = new Set(flow.steps.map(step => step.id));
  for (const [id, row] of rows) if (!alive.has(id)) { row.remove(); rows.delete(id); }
  list.querySelector(".empty")?.remove();
  let added = false;
  flow.steps.forEach((step, index) => {
    let row = rows.get(step.id);
    if (!row) {
      row = h("li", { class: "rise" }, h("span", { class: "thumb" }, shot(step, 240)),
        h("span", { class: "words" }, h("small", {}), h("span", {}, stepName(step))),
        iconButton("close", "删掉这一步", () => dropStep(flow.id, step.id)));
      rows.set(step.id, row);
      added = true;
    }
    row.querySelector("small").textContent = index + 1;
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null);
  });
  // Show the click at once; its picture follows when the page has settled.
  const waiting = recorder?.recording.sessionId === lib.recording?.sessionId
    ? Object.values(recorder.tracks ?? {}).find(track => track.pending && !track.error)?.pending : null;
  const shownWait = list.querySelector(".waiting");
  if (shownWait?.dataset.id !== waiting?.id) {
    shownWait?.remove();
    if (waiting) {
      list.append(h("li", { class: "waiting rise", "data-id": waiting.id }, h("span", { class: "thumb" }),
        h("span", { class: "words" }, h("small", {}, "正在截图…"), h("span", {}, stepName({ kind: "auto", action: waiting.actions?.[0] ?? "" })))));
      added = true;
    }
  } else if (shownWait) list.append(shownWait);
  if (!flow.steps.length && !waiting) list.append(h("li", { class: "empty" }, "在网页上点一下，这里就多一步"));
  if (added && atEnd) list.scrollTop = list.scrollHeight;
}

function showNotice() {
  const box = $("notice");
  const session = recorder?.recording.sessionId === lib.recording?.sessionId ? recorder : null;
  const track = session?.tracks?.[tab?.id];
  let content = null;
  if (track && !track.error) content = null;
  else if (!reachable()) content = [accessHint(true)];
  else if (track?.error) content = [h("span", {}, track.error)];
  else content = [h("span", {}, Object.keys(session?.tracks ?? {}).length ? "正在录的是另一个标签页" : "这个网页还没在录"),
    h("button", { class: "pill", onclick: event => attempt(async () => { await send({ type: "start-auto" }); await refresh(); }, event.currentTarget) }, "录这个网页")];
  const key = JSON.stringify([track?.error, reachable(), tab?.url, blocked(), Object.keys(session?.tracks ?? {})]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.hidden = !content;
  box.replaceChildren(...(content ?? []));
}

const extra = button => attempt(() => send({ type: "capture" }), button);

const dropStep = (flowId, stepId) => attempt(async () => {
  const removed = await removeStep(flowId, stepId);
  await refresh();
  toast("已删掉这一步", { label: "撤销", run: async () => { await restoreStep(removed); await refresh(); } });
});

const drop = () => attempt(async () => {
  const removed = await removeFlow(lib.recording.flowId);
  await refresh();
  toast("已放弃这次录制", { label: "撤销", run: async () => {
    await restoreFlow(removed);
    await refresh();
    toast("已放回资料库");
  } });
});

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function finish() {
  if (busy) return;
  busy = true;
  const button = $("finish");
  button.disabled = true;
  const scope = { ...lib.recording };
  try {
    // The last click may still be waiting for its page to settle. Give it a while before moving on without it.
    const until = Date.now() + 10000;
    let reply = await send({ type: "finish", scope });
    while (reply.pending) {
      button.textContent = "正在存最后一张…";
      await wait(400);
      reply = await send({ type: "finish", scope, force: Date.now() > until });
    }
    doneId = scope.flowId;
    screen = "done";
  } catch (error) {
    toast(error.message);
    button.textContent = "完成";
  } finally {
    busy = false;
    await reload();
  }
}

// ---- After recording ------------------------------------------------------------

function doneView({ project, flow }) {
  const name = h("input", { class: "field", id: "done-name", maxlength: "80", value: flow.name, autocomplete: "off" });
  const product = h("input", { class: "field", id: "done-product", maxlength: "80", value: project.name, list: "products", autocomplete: "off" });
  autosave(name, value => value.trim() ? updateFlow(flow.id, { name: value }).then(refresh) : Promise.resolve());
  // Saved on leaving the field only: half a product name must not become a product.
  product.onchange = () => product.value.trim()
    ? attempt(() => updateFlow(flow.id, { product: product.value }).then(refresh))
    : product.value = findFlow(lib, flow.id).project.name;
  return [
    h("div", { class: "rise" }, cover(flow, 480)),
    h("div", { class: "done-title" }, `录好了，共 ${flow.steps.length} 步`),
    h("div", {}, h("label", { class: "label", for: "done-name" }, "名字"), name),
    h("div", {}, h("label", { class: "label", for: "done-product" }, "存到"), product,
      h("datalist", { id: "products" }, lib.projects.map(item => h("option", { value: item.name })))),
    h("div", { class: "bottom" },
      h("button", { class: "pill big go wide", onclick: () => openWorkspace({ flowId: flow.id }) }, "看这条录制"),
      h("button", { class: "pill big wide", onclick: () => { screen = "main"; render(); } }, "再录一条"))
  ];
}

// ---- Picking a component ----------------------------------------------------------

const pick = button => attempt(async () => {
  await send({ type: "arm-picker" });
  picking = { since: new Date().toISOString(), sampleId: "" };
  screen = "pick";
  render();
}, button);

function pickView() {
  const sample = (lib.uiSamples ?? []).findLast(item => picking.sampleId ? item.id === picking.sampleId : item.at >= picking.since);
  if (sample) picking.sampleId = sample.id;
  build(["pick", sample?.id], () => sample ? pickedView(sample) : [
    h("div", { class: "hint" }, h("strong", {}, "点一下网页上你想要的按钮或输入框")),
    h("div", { class: "bottom" },
      h("button", { class: "pill big wide", onclick: event => wholePage(event.currentTarget) }, "取整页的颜色和字号"),
      h("button", { class: "pill big wide", onclick: leavePick }, "返回"))
  ]);
}

const pickedView = sample => [
  h("div", { class: "sample-tile rise" }, shot(sample, 0, sampleName(sample))),
  h("div", { class: "done-title" }, sampleName(sample)),
  h("dl", { class: "values" }, mainValues(sample).map(row => h("div", {}, h("dt", {}, row.name),
    h("dd", {}, row.color && h("span", { class: "swatch", style: `background:${row.value}` }), row.value)))),
  h("div", { class: "bottom" },
    h("button", { class: "pill big go wide", onclick: () => openWorkspace({ tab: "comps", comp: sample.id }) }, "去组件库看"),
    h("div", { class: "row" },
      h("button", { class: "pill big", onclick: () => dropSample(sample.id) }, "不要它"),
      h("button", { class: "pill big", onclick: event => pick(event.currentTarget) }, "再取一个")))
];

const dropSample = id => attempt(async () => {
  const removed = await removeSample(id);
  screen = "main";
  await refresh();
  toast("已从组件库删掉", { label: "撤销", run: () => restoreSample(removed).then(refresh) });
});

const wholePage = button => attempt(async () => {
  await send({ type: "disarm-picker" });
  const { id } = await send({ type: "ui-inventory" });
  screen = "main";
  await refresh();
  toast("整页的颜色和字号已收进组件库", { label: "看看", run: () => openWorkspace({ tab: "comps", comp: id }) });
}, button);

const leavePick = () => {
  screen = "main";
  render();
  void send({ type: "disarm-picker" }).catch(() => {});
};

// ---- Settings -------------------------------------------------------------------

function settingsView() {
  const option = (label, on, run) => h("button", { class: "option", role: "switch", "aria-checked": String(on), onclick: run }, h("span", {}, label), h("span", { class: "switch" }));
  const keys = h("span", {});
  void shortcutKeys().then(value => keys.replaceChildren(value ? h("kbd", {}, value) : "没设置"));
  return [
    option("遮住文字记录里的手机号和邮箱", options.maskContacts, () => chrome.storage.local.set({ maskContacts: !options.maskContacts })),
    option("换到别的网站也接着录", everywhere, () => everywhere
      ? attempt(async () => { await chrome.permissions.remove(EVERY_SITE); await refresh(); }) : askEverySite()),
    h("div", {}, h("div", { class: "label" }, "网页打开慢时，多等一会儿再截图"),
      h("div", { class: "segments" }, [[0, "自动"], [3000, "3 秒"], [6000, "6 秒"]].map(([value, label]) =>
        h("button", { "aria-pressed": String(options.captureMinimumWait === value), onclick: () => chrome.storage.local.set({ captureMinimumWait: value }) }, label)))),
    h("div", { class: "option" }, h("span", {}, "补一张的快捷键"), keys,
      h("button", { class: "pill", onclick: () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, "改")),
    h("div", { class: "bottom" }, h("button", { class: "pill big wide", onclick: () => { screen = "main"; render(); } }, "好了"))
  ];
}

$("settings").onclick = () => {
  if (!lib) return;
  if (screen === "pick") void send({ type: "disarm-picker" }).catch(() => {});
  screen = screen === "settings" ? "main" : "settings";
  render();
};
$("library").onclick = () => attempt(() => openWorkspace({}));

changes.onmessage = reload;
chrome.storage.onChanged.addListener((updates, area) => {
  if (area === "session" && (RECORDER_KEY in updates || "iconClick" in updates)
    || area === "local" && ("captureMinimumWait" in updates || "maskContacts" in updates)) void reload();
});
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "picker-left" && screen === "pick" && !picking?.sampleId) { screen = "main"; render(); }
  return false;
});
chrome.permissions.onAdded.addListener(reload);
chrome.permissions.onRemoved.addListener(reload);
chrome.tabs.onActivated.addListener(() => {
  if (screen === "pick" && !picking.sampleId) screen = "main";
  void reload();
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (tabId !== tab?.id) return;
  if (change.status === "loading") {
    movedAt = Date.now();
    if (screen === "pick" && !picking.sampleId) screen = "main";
  }
  if (change.status || change.url) void reload();
});
void reload();
