import {
  addDirectoryItem, changes, changeStepPosition, directoryContents, removeDirectoryItem, insertStep, createRecordingFlow, editStep, finishFlow, idsOf, locate, pauseRecording, readImage, readState, startRecording
} from "./db.js";
import { RECORDER_KEY, cropBounds, readRecorder, regionStyle, stepKind } from "./recording-state.js";
import { backupLibrary, downloadArchive, exportFlow, restoreLibrary, sequence, sourceUrl } from "./archive.js";
import {
  button, decorate, defaultSelection, dialogFocus, element, errorText, getShortcut, icon, setShortcut, showStatus, workspaceUrl
} from "./ui.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const status = $("workspace-status");
const createDialog = $("create-dialog");
const noteDialog = $("note-dialog");
const imageDialog = $("image-dialog");
const ACTIVE_TIP = "已选定流程。回到竞品网页，打开扩展开启自动记录，或使用快捷键补拍。";
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const formatDate = value => dateFormat.format(new Date(value));

let ids = {
  projectId: params.get("projectId") ?? "",
  moduleId: params.get("moduleId") ?? "",
  flowId: params.get("flowId") ?? ""
};
let state;
let stepId = "";
const previewUrls = new Map();
let autoRecording;
let displayedStep;
let activeEditor;
let insertion;
let directoryEdit;
const directoryMenu = $("directory-actions");
let menuTrigger;
let busy = false;
let refreshRequest = 0;
let initialized = false;
let directoryKey;

decorate();

for (const dismiss of document.querySelectorAll("[data-dismiss]")) {
  dismiss.onclick = () => dismiss.closest("dialog").close();
}
for (const dialog of [createDialog, noteDialog, $("directory-dialog")]) {
  dialog.addEventListener("cancel", event => {
    if (dialog.querySelector("button[type=submit]").disabled) event.preventDefault();
  });
}

function selectFlow(next) {
  showStatus(status, "");
  if (ids.flowId !== next.flowId) stepId = "";
  revealDirectory(next);
  ids = next;
  history.replaceState(null, "", workspaceUrl(ids));
  render();
}

function setBusy(next) {
  busy = next;
  $("backup-button").disabled = next;
  $("import-button").disabled = next;
  for (const control of $("flow-actions").querySelectorAll("button")) {
    control.disabled = next || control.dataset.empty === "true";
  }
}

async function run(work, progress) {
  if (busy) return;
  setBusy(true);
  showStatus(status, progress || "");
  try {
    await work();
  } catch (error) {
    showStatus(status, errorText(error), "error");
  } finally {
    setBusy(false);
  }
}

function openDirectoryForm(scope, removing = false) {
  const { project, module, flow } = locate(state, scope);
  const level = removing ? (flow ? "流程" : module ? "模块" : "项目") : (module ? "流程" : project ? "模块" : "项目");
  const path = [project, module, flow].filter(Boolean).map(item => item.name).join(" / ");
  const name = $("directory-name");
  name.value = "";
  name.disabled = name.hidden = $("directory-label").hidden = removing;
  $("directory-label").textContent = level + "名称";
  $("directory-title").textContent = (removing ? "删除" : "新增") + level;
  $("directory-description").hidden = !path;
  $("directory-description").textContent = path;
  const submitButton = $("directory-submit");
  submitButton.classList.toggle("destructive", removing);
  submitButton.textContent = removing ? "确认删除" : "创建";
  directoryEdit = { scope };
  if (removing) {
    const { modules, flows, steps } = directoryContents(state, scope);
    directoryEdit.expected = { modules: modules.length, flows: flows.length, steps: steps.length };
    const affected = [...(!module ? [modules.length + " 个模块"] : []), ...(!flow ? [flows.length + " 条流程"] : []), steps.length + " 张截图"];
    const recording = flows.some(item => item.id === state.recording?.flowId) ? "当前录制也将结束。" : "";
    $("directory-description").textContent = `将从本机资料库删除「${path}」，涉及${affected.join("、")}。${recording}`;
  }
  showStatus($("directory-status"), "");
  dialogFocus($("directory-dialog"), removing ? $("directory-cancel") : name);
}

function showDirectoryMenu(trigger, scope) {
  if (busy) return;
  const wasOpen = directoryMenu.matches(":popover-open") && menuTrigger === trigger;
  directoryMenu.hidePopover();
  if (wasOpen) return;
  menuTrigger = trigger;
  const { module, flow } = locate(state, scope);
  directoryMenu.replaceChildren();
  function action(label, handler, danger = false) {
    directoryMenu.append(button(label, null, danger ? "directory-action danger" : "directory-action", () => {
      directoryMenu.hidePopover();
      handler();
    }));
  }
  if (!scope.projectId) {
    action("新增项目", () => openDirectoryForm(scope));
    action("新建流程并录制", () => openCreate());
  } else {
    if (flow) {
      action("添加截图", () => {
        selectFlow(scope);
        chooseScreenshot(scope, flow);
      });
      action("新增同级流程", () => openDirectoryForm({ ...scope, flowId: "" }));
    } else {
      action(module ? "新增流程" : "新增模块", () => openDirectoryForm(scope));
    }
    action(flow ? "删除流程" : module ? "删除模块" : "删除项目", () => openDirectoryForm(scope, true), true);
  }
  trigger.setAttribute("aria-expanded", "true");
  directoryMenu.showPopover();
  const rect = trigger.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = directoryMenu;
  directoryMenu.style.left = Math.max(4, Math.min(innerWidth - width - 4, rect.right - width)) + "px";
  directoryMenu.style.top = (rect.bottom + height + 6 <= innerHeight ? rect.bottom + 2 : Math.max(4, rect.top - height - 2)) + "px";
  directoryMenu.firstElementChild.focus({ preventScroll: true });
}

directoryMenu.addEventListener("beforetoggle", event => {
  if (event.newState === "closed") menuTrigger?.setAttribute("aria-expanded", "false");
});
directoryMenu.onkeydown = event => {
  if (event.key === "Escape") menuTrigger?.focus({ preventScroll: true });
};
function directoryButton(scope, label) {
  const trigger = button("", "more", "tree-more", () => showDirectoryMenu(trigger, scope));
  trigger.title = label + "的操作";
  trigger.setAttribute("aria-label", trigger.title);
  trigger.setAttribute("aria-controls", directoryMenu.id);
  trigger.setAttribute("aria-expanded", "false");
  return trigger;
}

const FOLD_PREFIX = "directory-fold:";
const projectBranch = id => "project-" + id;
const moduleBranch = id => "module-" + id;

function syncBranch(toggle, children) {
  children.hidden = localStorage.getItem(FOLD_PREFIX + children.id) === "closed";
  toggle.setAttribute("aria-expanded", String(!children.hidden));
}

function revealDirectory(scope) {
  for (const id of [projectBranch(scope.projectId), moduleBranch(scope.moduleId)]) {
    if (localStorage.getItem(FOLD_PREFIX + id) === null) continue;
    localStorage.removeItem(FOLD_PREFIX + id);
    const children = $(id);
    if (children) syncBranch(children.previousElementSibling.querySelector(".tree-toggle"), children);
  }
}

function branchRow(item, scope, children, isProject) {
  children.id = isProject ? projectBranch(item.id) : moduleBranch(item.id);
  const heading = element(isProject ? "h3" : "h4", isProject ? "tree-project" : "tree-module");
  const toggle = button("", "right", "tree-toggle", () => {
    if (children.hidden) localStorage.removeItem(FOLD_PREFIX + children.id);
    else localStorage.setItem(FOLD_PREFIX + children.id, "closed");
    syncBranch(toggle, children);
  });
  toggle.insertAdjacentHTML("beforeend", icon(isProject ? "folder" : "layers", isProject ? 17 : 15));
  toggle.append(element("span", "", item.name));
  toggle.setAttribute("aria-controls", children.id);
  toggle.disabled = !(isProject ? item.modules : item.flows).length;
  syncBranch(toggle, children);
  heading.append(toggle);
  const row = element("div", isProject ? "directory-row" : "directory-row module-row");
  row.append(heading, directoryButton(scope, item.name));
  return row;
}

window.addEventListener("storage", event => {
  if (event.key !== null && !event.key.startsWith(FOLD_PREFIX)) return;
  for (const toggle of $("tree").querySelectorAll(".tree-toggle")) {
    syncBranch(toggle, $(toggle.getAttribute("aria-controls")));
  }
});

function renderTree() {
  const tree = $("tree");
  const key = JSON.stringify([state.recording?.flowId, state.projects.map(project => [
    project.id, project.name, project.modules.map(module => [
      module.id, module.name, module.flows.map(flow => [flow.id, flow.name])
    ])
  ])]);
  if (key === directoryKey) {
    for (const control of tree.querySelectorAll(".tree-flow")) {
      if (control.dataset.flowId === ids.flowId) control.setAttribute("aria-current", "page");
      else control.removeAttribute("aria-current");
    }
    return;
  }
  directoryKey = key;
  if (directoryMenu.matches(":popover-open")) directoryMenu.hidePopover();
  const groups = document.createDocumentFragment();
  if (!state.projects.length) {
    tree.replaceChildren(element("p", "tree-empty", "创建流程后，项目和模块会出现在这里。"));
    return;
  }
  for (const project of state.projects) {
    const group = element("section", "project-group");
    const modules = element("div", "tree-modules");
    group.append(branchRow(project, idsOf(project), modules, true), modules);
    for (const module of project.modules) {
      const list = element("ul", "tree-flows");
      modules.append(branchRow(module, idsOf(project, module), list, false), list);
      for (const flow of module.flows) {
        const row = element("li", "directory-row flow-row");
        const control = button(flow.name, "flow", "tree-flow", () => {
          selectFlow(idsOf(project, module, flow));
        });
        control.dataset.flowId = flow.id;
        control.title = flow.name;
        if (ids.flowId === flow.id) control.setAttribute("aria-current", "page");
        if (state.recording?.flowId === flow.id) control.append(element("i", "record-dot", ""));
        row.append(control, directoryButton(idsOf(project, module, flow), flow.name));
        list.append(row);
      }
    }
    groups.append(group);
  }
  tree.replaceChildren(groups);
}

function renderRecording() {
  const summary = $("recording-summary");
  const { project, module, flow } = locate(state, state.recording);
  summary.hidden = !flow;
  summary.replaceChildren();
  if (!flow) return;
  const control = button("", "record", "recording-link", () => selectFlow(idsOf(project, module, flow)));
  const words = element("span", "recording-words");
  words.append(element("span", "muted", "当前录制"), element("strong", "", flow.name));
  control.append(words);
  summary.append(control);
}

function chooseScreenshot(scope, flow) {
  insertion = { scope, afterId: flow.steps.some(item => item.id === stepId) ? stepId : null };
  $("step-file").click();
}

function renderFlow(project, module, flow) {
  const inProgress = flow.id === state.recording?.flowId;
  const auto = inProgress && autoRecording?.recording.sessionId === state.recording.sessionId;
  $("breadcrumbs").replaceChildren(
    element("span", "", project.name), element("span", "crumb-slash", "/"), element("span", "", module.name)
  );
  $("flow-name").textContent = flow.name;
  const stateText = flow.completedAt ? "已归档" : auto ? "自动记录中" : inProgress ? "录制中" : "草稿";
  const chip = element("span", `state-chip${inProgress ? " recording-chip" : ""}`, stateText);
  if (inProgress) chip.prepend(element("i", "record-dot"));
  $("flow-meta").replaceChildren(chip, element("span", "", `${flow.steps.length} 个步骤`));
  if (flow.completedAt) $("flow-meta").append(element("span", "", formatDate(flow.completedAt)));

  const scope = idsOf(project, module, flow);
  const actions = $("flow-actions");
  if (flow.completedAt) {
    actions.replaceChildren(button("导出流程", "download", "button primary", () => archive(scope, false)));
  } else {
    const toggle = button(inProgress ? "暂停录制" : "开始录制", inProgress ? "pause" : "record", "button", () => run(async () => {
      if (inProgress) {
        await pauseRecording(scope);
      } else {
        await startRecording(scope);
        showStatus(status, ACTIVE_TIP, "success");
      }
      await refresh();
    }));
    const complete = button("完成并归档", "archive", "button primary", () => archive(scope, true));
    complete.dataset.empty = String(!flow.steps.length);
    actions.replaceChildren(toggle, complete);
  }
  const add = button("添加截图", "plus", "button", () => chooseScreenshot(scope, flow));
  add.title = "选择图片，插入到当前步骤之后";
  actions.append(add);
  if (flow.completedAt) actions.firstChild.dataset.empty = String(!flow.steps.length);
  setBusy(busy);
  $("empty-flow").hidden = !!flow.steps.length;
  $("flow-review").hidden = !flow.steps.length;
  $("empty-help").textContent = inProgress
    ? "回到竞品页面，打开扩展开启自动记录，也可以随时手动截图。"
    : "开始录制后，切回竞品网页截取当前状态。";
  if (!flow.steps.length) clearPreview();
  else renderReview(flow);
}

function revealStep(list, index) {
  const row = list.children[index].getBoundingClientRect();
  const viewport = list.getBoundingClientRect();
  if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
  else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
}

function jump(index, focusClass) {
  const { flow } = locate(state, ids);
  const step = flow?.steps[index];
  if (!step || step.id === stepId) return;
  stepId = step.id;
  const list = $("step-list");
  list.querySelector('[aria-current="step"]')?.removeAttribute("aria-current");
  list.children[index].querySelector("button").setAttribute("aria-current", "step");
  revealStep(list, index);
  showStep(flow, step, index);
  if (focusClass) document.querySelector(focusClass)?.focus({ preventScroll: true });
}

function renderReview(flow) {
  const index = Math.max(0, flow.steps.findIndex(step => step.id === stepId));
  const step = flow.steps[index];
  stepId = step.id;
  $("step-count").textContent = String(flow.steps.length);
  const list = $("step-list");
  const rows = document.createDocumentFragment();

  flow.steps.forEach((item, position) => {
    const row = element("li", "step-row");
    const name = item.action || item.title;
    const control = button("", null, "step-button", () => jump(position));
    control.title = name;
    const summary = element("span", "step-summary");
    summary.append(element("span", "step-title", name));
    if (item.kind === "auto" && item.result) summary.append(element("span", "step-outcome", item.result));
    control.append(element("span", "step-number", sequence(position)), summary);
    if (position === index) control.setAttribute("aria-current", "step");
    row.append(control);
    rows.append(row);
  });
  list.replaceChildren(rows);
  if (displayedStep?.id !== step.id || displayedStep.index !== index) revealStep(list, index);
  if (displayedStep?.key !== previewKey(flow, step, index)) {
    showStep(flow, step, index);
  }
}

function previewKey(flow, step, index) {
  return JSON.stringify([step.id, step.action, step.result, step.note, flow.steps[index - 1]?.id, index, flow.steps.length]);
}

function clearPreview() {
  for (const url of previewUrls.values()) URL.revokeObjectURL(url);
  previewUrls.clear();
  displayedStep = null;
}

function showStep(flow, step, index) {
  const previousHeight = $("step-view").querySelector(".shot-images")?.getBoundingClientRect().height || 0;
  clearPreview();
  const preview = { id: step.id, index, key: previewKey(flow, step, index) };
  displayedStep = preview;
  const name = step.action || step.title;
  const meta = element("div", "step-head");
  const heading = element("div", "step-heading");
  const title = element("h2", "", name);
  const caption = element("p", "step-meta", `步骤 ${sequence(index)} · ${stepKind(step)} · ${formatDate(step.at)}`);
  heading.append(title, caption);

  const stepActions = element("div", "step-actions");
  const annotate = button("编辑步骤", "edit", "button", () => {
    activeEditor = { ids: { ...ids }, stepId: step.id };
    $("action-name").value = step.action || step.title;
    $("step-result").value = step.result || "";
    $("step-note").value = step.note;
    showStatus($("note-status"), "");
    dialogFocus(noteDialog, $("action-name"));
  });
  const scope = { ...ids };
  const move = operation => run(async () => {
    stepId = await changeStepPosition(scope, step.id, operation) || "";
    await refresh();
  });
  const up = button("上移", null, "button", () => move(-1));
  const down = button("下移", null, "button", () => move(1));
  up.disabled = index === 0;
  down.disabled = index === flow.steps.length - 1;
  const remove = button("删除", null, "button", () => {
    if (confirm(`删除步骤 ${sequence(index)}「${name}」及其截图？`)) void move("remove");
  });
  stepActions.append(annotate, up, down, remove);

  const previous = button("", "left", "icon-button step-prev", () => jump(index - 1, index === 1 ? ".step-next" : ".step-prev"));
  const next = button("", "right", "icon-button step-next", () => jump(index + 1, index + 2 === flow.steps.length ? ".step-prev" : ".step-next"));
  previous.disabled = index === 0;
  next.disabled = index === flow.steps.length - 1;
  previous.setAttribute("aria-label", "上一步");
  next.setAttribute("aria-label", "下一步");
  stepActions.append(previous, next);
  meta.append(heading, stepActions);

  const previousStep = flow.steps[index - 1];
  const images = element("div", "shot-images");
  if (previousHeight) images.style.minHeight = previousHeight + "px";
  const compare = button("对照上一张", "compare", "button");
  const region = regionStyle(step.focus);
  const zoom = button("放大变化", "expand", "button");
  zoom.disabled = true;
  const imageTools = element("div", "shot-tools");
  const statusLine = element("div", "shot-description");
  if (step.result) statusLine.append(element("span", "outcome-label", "页面反馈"), element("span", "outcome-value", step.result));
  if (previousStep) imageTools.append(compare);
  if (region) imageTools.append(zoom);
  statusLine.append(imageTools);
  let comparison = false;
  let currentImage;

  function panel(item, label, marked) {
    const container = element("div", "shot-panel");
    if (label) container.append(element("p", "shot-label", label));
    const figure = button("", null, "screenshot");
    figure.disabled = true;
    figure.setAttribute("aria-label", `查看${label || "当前状态"}原图`);
    const frame = element("span", "shot-frame");
    const img = element("img", "");
    img.dataset.loading = "";
    img.alt = item.action || item.title;
    frame.append(img);
    if (marked && region) {
      const outline = element("span", "change-outline");
      outline.style.cssText = region;
      outline.setAttribute("aria-hidden", "true");
      frame.append(outline);
    }
    const expand = element("span", "image-expand");
    expand.innerHTML = icon("expand", 17);
    figure.append(frame, expand);
    figure.onclick = () => {
      $("image-title").textContent = item.action || item.title;
      imageDialog.classList.remove("focus-dialog");
      const fullImage = element("img");
      fullImage.src = img.src;
      fullImage.alt = img.alt;
      $("full-image-slot").replaceChildren(fullImage);
      dialogFocus(imageDialog, imageDialog.querySelector("button"));
    };
    container.append(figure);

    if (marked) {
      currentImage = img;
      zoom.disabled = true;
    }
    function releaseSpace() {
      delete img.dataset.loading;
      if (!images.querySelector("img[data-loading]")) images.style.minHeight = "";
    }
    img.onload = () => {
      releaseSpace();
      figure.disabled = false;
      if (marked && currentImage === img) zoom.disabled = false;
    };
    const failed = () => {
      img.replaceWith(element("p", "status", "这一步的原图无法显示。"));
      releaseSpace();
    };
    img.onerror = failed;
    const cached = previewUrls.get(item.id);
    if (cached) img.src = cached;
    else void readImage(item.id).then(image => {
      if (displayedStep !== preview || !img.isConnected) return;
      if (!image) return failed();
      const url = previewUrls.get(item.id) || URL.createObjectURL(image);
      previewUrls.set(item.id, url);
      img.src = url;
    }).catch(failed);
    return container;
  }

  function renderImages() {
    images.classList.toggle("comparing", comparison);
    const current = panel(step, step.kind === "auto" ? "点击后" : "当前状态", true);
    images.replaceChildren(...(comparison
      ? [panel(previousStep, "上一张已保存", false), current]
      : [current]));
  }

  compare.setAttribute("aria-pressed", "false");
  compare.onclick = () => {
    images.style.minHeight = images.getBoundingClientRect().height + "px";
    comparison = !comparison;
    compare.setAttribute("aria-pressed", String(comparison));
    compare.querySelector("span").textContent = comparison ? "返回单张" : "对照上一张";
    renderImages();
  };
  zoom.onclick = () => {
    const bounds = cropBounds(step.focus, currentImage.naturalWidth, currentImage.naturalHeight);
    const detail = element("canvas", "focus-detail");
    detail.width = bounds.width;
    detail.height = bounds.height;
    detail.style.width = `min(100%, ${Math.max(320, detail.width * 1.5)}px)`;
    detail.setAttribute("role", "img");
    detail.setAttribute("aria-label", step.result || "变化区域放大截图");
    detail.getContext("2d").drawImage(currentImage, bounds.left, bounds.top, detail.width, detail.height, 0, 0, detail.width, detail.height);
    $("image-title").textContent = step.result || "变化区域";
    $("full-image-slot").replaceChildren(detail);
    imageDialog.classList.add("focus-dialog");
    dialogFocus(imageDialog, imageDialog.querySelector("button"));
  };

  const foot = element("footer", "step-footer");
  const note = element("p", step.note ? "step-note" : "step-note muted", step.note || "可补充这一步的操作和观察。");
  foot.append(note);
  const source = sourceUrl(step.url);
  if (source) {
    const link = element("a", "source-link");
    link.href = source;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.innerHTML = icon("external", 15);
    link.append(element("span", "", "来源网页"));
    foot.append(link);
  }

  statusLine.hidden = !step.result && !imageTools.childElementCount;
  $("step-view").replaceChildren(meta, statusLine, images, foot);
  renderImages();
}

function render() {
  if (!state) return;
  renderTree();
  renderRecording();
  const { project, module, flow } = locate(state, ids);
  $("empty-workspace").hidden = !!flow;
  $("flow-view").hidden = !flow;
  if (flow) {
    if (flow.steps.length && status.textContent === ACTIVE_TIP) showStatus(status, "");
    renderFlow(project, module, flow);
  }
  else clearPreview();
}

async function refresh() {
  const request = ++refreshRequest;
  const [fresh, recorder] = await Promise.all([readState(), readRecorder()]);
  if (request !== refreshRequest) return;
  const prior = state && locate(state, ids).flow;
  const incoming = locate(fresh, ids).flow;
  if (incoming && prior && fresh.recording?.flowId === incoming.id && incoming.steps.length > prior.steps.length
      && (!stepId || stepId === prior.steps.at(-1)?.id)) stepId = incoming.steps.at(-1).id;
  state = fresh;
  autoRecording = recorder;
  if (!locate(state, ids).flow) ids = defaultSelection(state);
  render();
}

function openCreate(fromEmpty = false) {
  if (!state) return;
  const { project } = locate(state, ids);
  $("project-name").value = fromEmpty ? "" : project?.name ?? "";
  $("module-name").value = "";
  $("custom-names").open = false;
  $("new-flow-name").value = "";
  $("project-options").replaceChildren(...state.projects.map(item => {
    const option = element("option");
    option.value = item.name;
    return option;
  }));
  closeModuleOptions();
  showStatus($("create-status"), "");
  dialogFocus(createDialog, $("project-name"));
}

const moduleInput = $("module-name");
const moduleList = $("module-options");

function closeModuleOptions() {
  moduleList.hidden = true;
  moduleInput.setAttribute("aria-expanded", "false");
  moduleInput.removeAttribute("aria-activedescendant");
}

function showModuleOptions() {
  const modules = state?.projects.find(project => project.name === $("project-name").value.trim())?.modules ?? [];
  const query = moduleInput.value.trim().toLowerCase();
  const matches = modules.filter(module => module.name.toLowerCase().includes(query));
  moduleList.replaceChildren(...matches.map((module, index) => {
    const option = element("li", "", module.name);
    option.id = `module-option-${index}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    return option;
  }));
  moduleInput.removeAttribute("aria-activedescendant");
  moduleList.hidden = !matches.length;
  moduleInput.setAttribute("aria-expanded", String(!!matches.length));
}

function chooseModule(option) {
  moduleInput.value = option.textContent;
  closeModuleOptions();
}

moduleInput.onfocus = moduleInput.onclick = moduleInput.oninput = showModuleOptions;
moduleInput.onblur = closeModuleOptions;
moduleList.onmousedown = event => event.preventDefault();
moduleList.onclick = event => {
  const option = event.target.closest('[role="option"]');
  if (option) chooseModule(option);
};
moduleInput.onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (moduleList.hidden && ["ArrowDown", "ArrowUp"].includes(event.key)) showModuleOptions();
  if (moduleList.hidden) return;
  const active = moduleList.querySelector('[aria-selected="true"]');
  if (event.key === "Escape") {
    event.preventDefault();
    closeModuleOptions();
  } else if (event.key === "Enter" && active) {
    event.preventDefault();
    chooseModule(active);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next = event.key === "ArrowDown"
      ? active?.nextElementSibling || moduleList.firstElementChild
      : active?.previousElementSibling || moduleList.lastElementChild;
    active?.setAttribute("aria-selected", "false");
    next.setAttribute("aria-selected", "true");
    moduleInput.setAttribute("aria-activedescendant", next.id);
    next.scrollIntoView({ block: "nearest" });
  }
};
$("project-name").oninput = () => {
  moduleInput.value = "";
  closeModuleOptions();
};
$("start-setup").onclick = () => openCreate(true);
$("new-flow").onclick = event => showDirectoryMenu(event.currentTarget, {});
$("new-flow").setAttribute("aria-controls", directoryMenu.id);
$("new-flow").setAttribute("aria-expanded", "false");

function submit(form, statusNode, save) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const dialog = form.closest("dialog");
    const controls = form.querySelectorAll("button");
    controls.forEach(control => { control.disabled = true; });
    showStatus(statusNode, "");
    try {
      await save(new FormData(form));
      dialog.close();
    } catch (error) {
      showStatus(statusNode, errorText(error), "error");
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  });
}

submit($("directory-form"), $("directory-status"), async data => {
  const { scope, expected } = directoryEdit;
  if (expected) await removeDirectoryItem(scope, expected);
  else {
    const created = await addDirectoryItem(scope, data.get("name"));
    revealDirectory(created);
    if (created.flowId) {
      ids = created;
      stepId = "";
    }
  }
  await refresh();
  history.replaceState(null, "", workspaceUrl(ids));
  showStatus(status, expected ? "已删除所选目录项。" : "目录项已创建。", "success");
});

submit($("create-form"), $("create-status"), async data => {
  ids = await createRecordingFlow(data.get("project"), data.get("module"), data.get("flow"));
  revealDirectory(ids);
  stepId = "";
  history.replaceState(null, "", workspaceUrl(ids));
  await refresh();
  showStatus(status, ACTIVE_TIP, "success");
});

submit($("note-form"), $("note-status"), async data => {
  await editStep(activeEditor.ids, activeEditor.stepId, data.get("action"), data.get("note"), data.get("result"));
  await refresh();
});

$("step-file").onchange = () => {
  const file = $("step-file").files[0];
  const target = insertion;
  $("step-file").value = "";
  if (!file || !target) return;
  void run(async () => {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("请选择 PNG、JPEG 或 WebP 图片。");
    const bitmap = await createImageBitmap(file);
    let png;
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      png = await canvas.convertToBlob({ type: "image/png" });
    } finally { bitmap.close(); }
    const id = await insertStep(target.scope, target.afterId, file.name.replace(/\.[^.]+$/, ""), png);
    if (ids.flowId === target.scope.flowId) stepId = id;
    await refresh();
    showStatus(status, "已插入截图。", "success");
  });
};

imageDialog.addEventListener("close", () => $("full-image-slot").replaceChildren());

function archive(scope, complete) {
  return run(async () => {
    if (complete) {
      const response = await chrome.runtime.sendMessage({ type: "prepare-finish", flowId: scope.flowId });
      if (response?.error) throw new Error(response.error);
      await finishFlow(scope);
    }
    const fresh = await readState();
    const { project, module, flow } = locate(fresh, scope);
    if (!flow?.steps.length) throw new Error("此流程还没有截图。");
    await refresh();
    await downloadArchive(await exportFlow(project, module, flow));
    showStatus(status, `流程已下载到浏览器的下载目录 · ${project.name} / ${module.name}`, "success");
  }, "正在打包原图及离线回放页…");
}

$("backup-button").onclick = () => run(async () => {
  await downloadArchive(await backupLibrary());
  showStatus(status, "全量备份已下载，可以在其他浏览器配置中恢复。", "success");
}, "正在备份资料库…");

$("import-button").onclick = () => $("backup-file").click();
$("backup-file").onchange = () => {
  const [file] = $("backup-file").files;
  $("backup-file").value = "";
  if (!file) return;
  void run(async () => {
    const result = await restoreLibrary(file);
    await refresh();
    showStatus(status, `备份已恢复 · 读取 ${result.projects} 个项目，新增 ${result.added} 张截图。`, "success");
  }, "正在校验和恢复备份…");
};

function refreshFromStorage() {
  if (initialized) void refresh().catch(error => showStatus(status, errorText(error), "error"));
}
changes.onmessage = refreshFromStorage;
chrome.storage.onChanged.addListener((updates, area) => {
  if (area === "session" && RECORDER_KEY in updates) refreshFromStorage();
});

void getShortcut().then(shortcut => setShortcut($("empty-keys"), shortcut)).catch(() => {});

async function init() {
  await refresh();
  initialized = true;
  if (params.has("create") || params.has("finish")) history.replaceState(null, "", workspaceUrl(ids));
  if (params.has("create")) openCreate(!locate(state, ids).flow);
  if (params.has("finish") && params.get("flowId") === ids.flowId) await archive(ids, true);
}
void init().catch(error => showStatus(status, errorText(error), "error"));
