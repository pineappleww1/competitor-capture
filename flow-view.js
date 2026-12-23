import { editStep, insertStep, moveStep, removeFlow, removeStep, restoreFlow, restoreStep, startRecording, updateFlow } from "./db.js";
import { clickMarks, stepName, stepResult, validRegion } from "./recording-state.js";
import { downloadArchive, exportFlow, sourceUrl } from "./archive.js";
import { askForm } from "./dialogs.js";
import { appIcon, attempt, autosave, copyText, flowMeta, flowText, h, iconButton, iconSlot, openMenu, pictureSize, ring, shot, toast } from "./ui.js";

const PLAY_MS = 1800;
let shown = "";      // what the page was built from
let strip;
let viewer = null;   // { dialog, key, compare, playing, timer }
let ctx, place, marks;

// ---- The whole recording -----------------------------------------------------------

export function flowPage(container, nextPlace, context) {
  const sameFlow = place?.flow.id === nextPlace.flow.id && container.querySelector(".flow");
  [place, ctx] = [nextPlace, context];
  marks = clickMarks(place.flow.steps);
  const { project, module, flow } = place;
  const key = JSON.stringify([flow.id, flow.name, flow.completedAt, ctx.lib.recording?.flowId === flow.id, project.id, project.name, module.name,
    flow.steps.map(step => [step.id, step.action, step.title, step.result, step.note])]);
  if (!sameFlow || key !== shown) {
    const left = sameFlow ? strip.scrollLeft : 0;
    container.querySelector(".worth textarea")?.flush?.();
    container.replaceChildren(build());
    strip.scrollLeft = left;
    shown = key;
  }
  const index = flow.steps.findIndex(step => step.id === ctx.route.step);
  if (index >= 0) view(index); else closeViewer();
}

export function closeFlow() {
  document.querySelector(".worth textarea")?.flush?.();
  closeViewer();
  place = null;
  shown = "";
}

function build() {
  const { project, flow } = place;
  const recording = ctx.lib.recording?.flowId === flow.id;
  const status = recording ? "正在录 · " : flow.completedAt ? "" : "没录完 · ";
  strip = h("div", { class: "strip", tabindex: "-1" }, flow.steps.map(stripStep));
  const next = h("button", { class: "strip-next", "aria-label": "往右看", title: "往右看", onclick: () => strip.scrollBy({ left: strip.clientWidth * .75, behavior: "smooth" }) }, iconSlot("right"));
  const edge = () => { next.hidden = strip.scrollLeft + strip.clientWidth > strip.scrollWidth - 30; };
  strip.addEventListener("scroll", edge, { passive: true });
  new ResizeObserver(edge).observe(strip);
  Promise.all(flow.steps.map(step => pictureSize(step.id))).then(edge);
  const note = autosave(h("textarea", { class: "field", id: "worth", rows: "3", maxlength: "3000", value: flow.note ?? "" }),
    async value => { await updateFlow(flow.id, { note: value }); await ctx.refresh(); });
  return h("main", { class: "flow" },
    h("div", { class: "flow-head" },
      iconButton("left", "返回", () => ctx.back({ tab: "home" }), "tile"), appIcon(project, 44),
      h("div", {}, h("h1", {}, flow.name), h("p", { class: "muted" }, status + flowMeta(project, flow))),
      h("div", { class: "acts" },
        flow.steps.length > 1 && h("button", { class: "pill", onclick: play }, iconSlot("play", 16), "播放"),
        h("button", { class: "pill go", disabled: !flow.steps.length, onclick: () => copyText(flowText(place.project, { ...place.flow, note: note.value.trim() }), `已复制 ${place.flow.steps.length} 个步骤`) }, "复制给 AI"),
        iconButton("more", "更多", event => openMenu(event.currentTarget, menu(recording)), "tile"))),
    flow.steps.length ? h("div", { class: "strip-box" }, strip, next) : h("p", { class: "none" }, "还没有画面"),
    h("div", { class: "worth" }, h("label", { class: "label", for: "worth" }, "哪里值得学"), note));
}

function stripStep(step, index) {
  return h("button", { onclick: () => ctx.go({ flowId: place.flow.id, step: step.id }) },
    frame(step, 1100, marks[index] && ring(marks[index])),
    h("span", { class: "cap" }, h("span", {}, index + 1), h("span", {}, h("strong", {}, stepName(step)),
      stepResult(step) && h("small", {}, stepResult(step)), step.note && h("small", {}, step.note))));
}

// The box takes the picture's own proportions, so anything drawn on top sits where it was on the page.
function frame(step, width, ...marksOnTop) {
  const box = h("span", { class: "frame" }, shot(step, width), marksOnTop);
  void pictureSize(step.id).then(([w, high]) => { if (w && high) (box.closest(".strip > button, figure") ?? box).style.setProperty("--ratio", (w / high).toFixed(4)); });
  return box;
}

const menu = recording => {
  const { project, module, flow } = place;
  return [
    !flow.completedAt && !recording && { label: "接着录", run: resume },
    { label: "导出文件", disabled: !flow.steps.length, run: () => attempt(async () => {
      toast("正在整理…");
      await downloadArchive(await exportFlow(project, module, flow));
      toast("已导出");
    }) },
    { label: "改名和归类", run: rename },
    { label: "加一张图", run: () => addImage(flow.steps.at(-1)?.id) },
    { label: "删除录制", danger: true, run: () => attempt(async () => {
      const removed = await removeFlow(flow.id);
      const { refresh } = ctx;
      closeFlow();
      ctx.go({}, true);
      await refresh();
      toast(`已删除「${flow.name}」`, { label: "撤销", run: async () => { await restoreFlow(removed); await refresh(); toast("已放回"); } });
    }) }
  ];
};

function rename() {
  const { project, module, flow } = place;
  askForm({ title: "改名和归类", fields: [
    { name: "name", label: "名字", value: flow.name },
    { name: "product", label: "产品", value: project.name, options: ctx.lib.projects.map(item => item.name) },
    { name: "module", label: "模块", value: module.name, options: project.modules.map(item => item.name) },
    { name: "goal", label: "想验证什么（选填）", value: flow.goal ?? "", max: 300, rows: 2 }
  ], save: async values => {
    // An untouched automatic module name stays automatic.
    if (values.module.trim() === module.name && values.product.trim() === project.name) delete values.module;
    await updateFlow(flow.id, values);
    await ctx.refresh();
  } });
}

function resume() {
  const { project, module, flow } = place;
  const url = sourceUrl(flow.steps.findLast(step => sourceUrl(step.url))?.url ?? "");
  // Opening the panel has to happen inside the click itself.
  const panel = chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).catch(() => {});
  void attempt(async () => {
    await startRecording({ projectId: project.id, moduleId: module.id, flowId: flow.id });
    await panel;
    if (url) await chrome.tabs.create({ url });
    await ctx.refresh();
  });
}

function addImage(afterId) {
  const input = document.getElementById("step-file");
  const flowId = place.flow.id;
  input.value = "";
  input.onchange = () => {
    const [file] = input.files;
    if (file) void attempt(async () => {
      if (file.size > 20 * 1024 * 1024) throw new Error("图片要小于 20 MB。");
      const id = await insertStep(flowId, afterId, file.name.replace(/\.[^.]+$/, ""), await toPng(file));
      const opened = Boolean(viewer);
      await ctx.refresh();
      if (opened) ctx.go({ flowId, step: id }, true);
      toast("已加上");
    });
  };
  input.click();
}
async function toPng(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("这张图打不开，换一张试试。"); }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
}

// ---- Step by step --------------------------------------------------------------------

function play() {
  ctx.go({ flowId: place.flow.id, step: place.flow.steps[0].id });
  setPlaying(true);
}

function setPlaying(on) {
  if (!viewer) return;
  clearInterval(viewer.timer);
  viewer.playing = on;
  if (on) viewer.timer = setInterval(() => { if (!move(1)) setPlaying(false); }, PLAY_MS);
  const button = viewer.dialog.querySelector("[data-play]");
  if (button) button.textContent = on ? "暂停" : "播放";
}

const position = () => place.flow.steps.findIndex(step => step.id === ctx.route.step);
function move(offset) {
  const step = place.flow.steps[position() + offset];
  if (!step) return false;
  ctx.go({ flowId: place.flow.id, step: step.id }, true);
  return true;
}
const walk = offset => { setPlaying(false); move(offset); };
const leave = () => ctx.back({ flowId: place.flow.id });

function openViewer() {
  const dialog = h("dialog", { class: "viewer", "aria-label": "逐步看", tabindex: "-1" });
  dialog.addEventListener("cancel", event => { event.preventDefault(); leave(); });
  dialog.addEventListener("keydown", event => {
    if (event.target.matches("input,textarea,[role=menuitem]") || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") walk(1);
    else if (event.key === "ArrowLeft") walk(-1);
    else if (event.key === " " && event.target === dialog) setPlaying(!viewer.playing);
    else return;
    event.preventDefault();
  });
  document.body.append(dialog);
  viewer = { dialog, key: "", compare: false, playing: false };
  dialog.showModal();
  dialog.focus();
}

function closeViewer() {
  if (!viewer) return;
  const { dialog } = viewer;
  clearInterval(viewer.timer);
  viewer = null;
  dialog.querySelectorAll("input,textarea").forEach(field => field.flush?.());
  dialog.close();
  dialog.remove();
}

function view(index) {
  if (!viewer) openViewer();
  const { dialog } = viewer;
  const { flow } = place;
  const step = flow.steps[index];
  const key = JSON.stringify([step.id, viewer.compare, flow.steps.map(item => item.id)]);
  if (key === viewer.key) return;
  dialog.querySelectorAll("input,textarea").forEach(field => field.flush?.());
  viewer.key = key;
  const previous = flow.steps[index - 1];
  const inFocus = dialog.contains(document.activeElement) ? document.activeElement.dataset.keep : "";
  const railTop = dialog.querySelector(".rail")?.scrollTop ?? 0;
  const url = sourceUrl(step.url);

  const title = autosave(h("input", { class: "field name", "aria-label": "这一步的名字", maxlength: "120", value: stepName(step) }), async value => {
    // Leaving it empty brings the page title back.
    await editStep(flow.id, step.id, { action: value });
    await ctx.refresh();
  });
  const note = autosave(h("textarea", { class: "field", "aria-label": "笔记", placeholder: "写点笔记", rows: "6", maxlength: "3000", value: step.note ?? "" }), async value => {
    await editStep(flow.id, step.id, { note: value });
    await ctx.refresh();
  });
  const changed = viewer.compare && previous && validRegion(step.focus);
  const box = changed && h("span", { class: "changed", style: `left:${changed.x * 100}%;top:${changed.y * 100}%;width:${changed.w * 100}%;height:${changed.h * 100}%` });
  const pair = viewer.compare && previous
    ? [h("figure", {}, frame(previous, 0, marks[index - 1] && ring(marks[index - 1])), h("figcaption", {}, "上一张")),
      h("figure", {}, frame(step, 0, box), h("figcaption", {}, "这一张"))]
    : [h("figure", {}, frame(step, 0, marks[index] && ring(marks[index], true)))];
  const rail = h("div", { class: "rail" }, flow.steps.map((item, at) => h("button", { "aria-label": `第 ${at + 1} 步，${stepName(item)}`, "aria-current": at === index ? "step" : null,
    onclick: () => { setPlaying(false); ctx.go({ flowId: flow.id, step: item.id }, true); } }, shot(item, 280))));

  const content = [
    h("header", {},
      iconButton("close", "关闭", leave),
      h("div", {}, flow.name, h("span", { class: "muted" }, `${index + 1} / ${flow.steps.length}`)),
      previous && h("button", { class: "pill", "data-keep": "compare", "aria-pressed": String(viewer.compare), onclick: () => { setPlaying(false); viewer.compare = !viewer.compare; view(position()); } }, "对照上一张"),
      iconButton("more", "更多", event => { setPlaying(false); openMenu(event.currentTarget, stepMenu(step, index)); })),
    h("div", { class: "body" }, rail,
      h("div", { class: "stage" }, h("div", { class: "pair" }, pair),
        h("div", { class: "controls" },
          h("button", { class: "pill", "data-keep": "back", disabled: index === 0, onclick: () => walk(-1) }, "上一步"),
          flow.steps.length > 1 && h("button", { class: "pill", "data-keep": "play", "data-play": "", onclick: () => {
            if (!viewer.playing && position() === flow.steps.length - 1) ctx.go({ flowId: flow.id, step: flow.steps[0].id }, true);
            setPlaying(!viewer.playing);
          } }, viewer.playing ? "暂停" : "播放"),
          h("button", { class: "pill", "data-keep": "next", disabled: index === flow.steps.length - 1, onclick: () => walk(1) }, "下一步"))),
      h("div", { class: "side" }, title, stepResult(step) && h("small", {}, stepResult(step)), note,
        url && h("a", { href: url, target: "_blank", rel: "noreferrer", title: url }, "打开当时的网页")))
  ];
  // A visible toast lives in this dialog too; keep it across steps.
  const toastBox = dialog.querySelector(".toast");
  dialog.replaceChildren(...content, ...(toastBox ? [toastBox] : []));
  rail.scrollTop = railTop;
  rail.children[index].scrollIntoView({ block: "nearest", inline: "nearest" });
  (inFocus && dialog.querySelector(`[data-keep="${inFocus}"]:enabled`) || dialog).focus({ preventScroll: true });
}

const stepMenu = (step, index) => {
  const { flow } = place;
  const shift = offset => attempt(async () => { await moveStep(flow.id, step.id, offset); await ctx.refresh(); });
  return [
    { label: "往前移", disabled: index === 0, run: () => shift(-1) },
    { label: "往后移", disabled: index === flow.steps.length - 1, run: () => shift(1) },
    { label: "在后面加一张图", run: () => addImage(step.id) },
    { label: "删除这一步", danger: true, run: () => attempt(async () => {
      viewer.dialog.querySelectorAll("input,textarea").forEach(field => field.flush?.());
      const removed = await removeStep(flow.id, step.id);
      const next = flow.steps[index + 1] ?? flow.steps[index - 1];
      ctx.go({ flowId: flow.id, step: next?.id }, true);
      await ctx.refresh();
      toast("已删除这一步", { label: "撤销", run: async () => {
        await restoreStep(removed);
        await ctx.refresh();
        if (viewer) ctx.go({ flowId: flow.id, step: step.id }, true);
      } });
    }) }
  ];
};
