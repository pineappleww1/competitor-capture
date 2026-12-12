import { setupFlowFields } from "./flow-fields.js";
import { changes, idsOf, locate, readState, startRecording } from "./db.js";
import { RECORDER_KEY, readRecorder } from "./recording-state.js";
import { decorate, element, errorText, getShortcut, setShortcut, showStatus, workspaceUrl } from "./ui.js";

const $ = id => document.getElementById(id);
const status = $("popup-status");
const picker = $("select-form");
const select = $("flow-select");
const createForm = $("popup-create");
const resetFlowFields = setupFlowFields(createForm, () => state.projects);
let state;
let busy = false;
let currentTab;
let activeAuto = false;
let refreshTurn = 0;

decorate();

async function refresh() {
  const turn = ++refreshTurn;
  const [fresh, auto, [tab], crossPage, settings] = await Promise.all([
    readState(), readRecorder(), chrome.tabs.query({ active: true, currentWindow: true }), chrome.permissions.contains({ origins: ["<all_urls>"] }),
    chrome.storage.local.get({ captureMinimumWait: 0, maskContacts:true })
  ]);
  if (turn !== refreshTurn) return;
  state = fresh;
  currentTab = tab;
  const { project, module, flow } = locate(state, state.recording);
  $("ui-pick").hidden = !createForm.hidden;
  fillSampleProjects(project);
  $("popup-empty").hidden = !createForm.hidden || state.projects.length > 0;
  $("popup-ready").hidden = !createForm.hidden || state.projects.length === 0;
  $("capture").hidden = !flow;
  $("popup-keys").hidden = !flow;
  $("finish-flow").hidden = !flow;
  $("finish-flow").disabled = !flow?.steps.length || busy;
  $("capture").disabled = busy;
  const matching = auto?.recording.sessionId === state.recording?.sessionId ? auto : null;
  const track = matching?.tracks?.[currentTab?.id];
  activeAuto = Boolean(flow && track);
  $("cross-page").hidden = !flow || crossPage;
  $("auto-recorder").hidden = !flow;
  $("capture-wait").hidden = !flow;
  $("mask-contacts").checked = settings.maskContacts;
  $("capture-wait-select").value = String(settings.captureMinimumWait);
  $("auto-title").textContent = activeAuto ? "正在自动记录点击" : "自动记录点击";
  $("toggle-auto").textContent = activeAuto ? "关闭" : "开启";
  $("toggle-auto").setAttribute("aria-pressed", String(activeAuto));
  $("toggle-auto").setAttribute("aria-label", activeAuto ? "关闭自动记录点击" : "开启自动记录点击");
  $("toggle-auto").disabled = busy;
  $("auto-help").textContent = activeAuto
    ? track.error || (track.pending ? "正在等待页面加载并稳定，可手动补拍。" : crossPage ? "将跟随本流程中的页面跳转和新标签页。" : "已记录当前页。跨站点或新标签页需要下方授权。")
    : matching ? "自动记录正在另一个标签页运行。" : "记录此标签页点击后的页面状态。";
  $("switch-flow").hidden = !flow;
  if (!flow) picker.hidden = false;

  const target = $("current-recording");
  target.replaceChildren();
  if (flow) {
    const meta = element("div", "capture-meta");
    meta.append(element("span", "record-dot"), element("span", "", "录制中"), element("span", "capture-count", `${flow.steps.length} 个步骤`));
    target.append(meta, element("h1", "", flow.name), element("div", "capture-path", `${project.name} / ${module.name}`));
  } else {
    target.append(element("h1", "", "选择录制流程"), element("p", "", "截图会自动追加到当前流程。"));
  }

  const previous = select.value;
  select.replaceChildren();
  for (const projectItem of state.projects) {
    for (const moduleItem of projectItem.modules) {
      for (const flowItem of moduleItem.flows.filter(item => !item.completedAt)) {
        const option = element("option", "", `${projectItem.name} / ${moduleItem.name} / ${flowItem.name}`);
        option.value = JSON.stringify(idsOf(projectItem, moduleItem, flowItem));
        select.append(option);
        if (option.value === previous || flowItem.id === flow?.id && !previous) option.selected = true;
      }
    }
  }
  $("activate-flow").disabled = !select.options.length || busy;
  select.disabled = !select.options.length || busy;
  if (!select.options.length) select.append(element("option", "", "暂无可录制流程"));
}

// Samples go to an existing project; a new one is only created when "新建项目…" is chosen and named.
function fillSampleProjects(current) {
  const field = $("sample-project");
  const previous = field.value;
  field.replaceChildren(...state.projects.map(p => new Option(p.name,p.id)), new Option("新建项目…","__new__"));
  field.value = [...field.options].some(o => o.value === previous) ? previous : current?.id || state.projects[0]?.id || "__new__";
  syncSampleProject();
}
function syncSampleProject() {
  const creating = $("sample-project").value === "__new__";
  $("sample-new").hidden = !creating;
  const name = $("sample-new-name").value.trim();
  $("pick-component").textContent = creating ? (name ? `新建「${name}」并点选组件` : "先填写新项目名称") : "在网页上点选组件";
  $("pick-component").disabled = $("inventory-page").disabled = creating && !name;
}
$("sample-project").onchange = syncSampleProject;
$("sample-new-name").oninput = syncSampleProject;
function sampleTarget() {
  const value = $("sample-project").value;
  return value === "__new__" ? {newProject:$("sample-new-name").value.trim()} : {projectId:value};
}
for (const [id,type] of [["pick-component","arm-picker"],["inventory-page","ui-inventory"]]) {
  $(id).onclick = async () => {
    try {
      const response = await chrome.runtime.sendMessage({type,...sampleTarget(),tabId:currentTab.id,windowId:currentTab.windowId});
      if (!response?.ok) throw new Error(response?.error || "无法在此网页采集。");
      window.close();
    } catch (err) { showStatus(status,errorText(err),"error"); }
  };
}
$("open-workspace").onclick = async () => {
  try {
    await chrome.tabs.create({ url: workspaceUrl(state?.recording) });
    window.close();
  } catch (error) {
    showStatus(status, errorText(error), "error");
  }
};
$("create-first").onclick = $("new-from-popup").onclick = () => {
  if (busy || !state) return;
  resetFlowFields();
  $("ui-pick").hidden = true;
  $("popup-empty").hidden = $("popup-ready").hidden = true;
  createForm.hidden = false;
  showStatus(status, "");
  $("project-name").focus();
};
$("cancel-create").onclick = () => {
  createForm.hidden = true;
  showStatus(status, "");
  void reload();
};
createForm.onsubmit = async event => {
  event.preventDefault();
  if (busy || !currentTab) return;
  busy = true;
  $("submit-create").disabled = $("cancel-create").disabled = true;
  showStatus(status, "正在保存录制起点…");
  try {
    const fields = Object.fromEntries(new FormData(createForm));
    const result = await chrome.runtime.sendMessage({ ...fields, type: "create-and-record", tabId: currentTab.id, windowId: currentTab.windowId });
    if (result?.created) {
      createForm.hidden = true;
      picker.hidden = true;
    }
    if (!result?.created || result.error) throw new Error(result?.error || "未能开始录制，请重试。");
    window.close();
  } catch (error) {
    showStatus(status, errorText(error), "error");
  } finally {
    busy = false;
    $("submit-create").disabled = $("cancel-create").disabled = false;
    void reload();
  }
};
$("finish-flow").onclick = async () => {
  if (busy || !state?.recording) return;
  busy = true;
  $("finish-flow").disabled = true;
  showStatus(status, "正在归档…");
  try {
    const scope = state.recording;
    const result = await chrome.runtime.sendMessage({ type: "archive-and-open", scope, flowId: scope.flowId, windowId: currentTab.windowId });
    if (!result?.ok) throw new Error(result?.error || "未能打开归档流程，请查看资料库。");
    window.close();
  } catch (error) {
    showStatus(status, errorText(error), "error");
  } finally {
    busy = false;
    void reload();
  }
};
$("switch-flow").onclick = () => {
  picker.hidden = !picker.hidden;
  if (!picker.hidden) select.focus();
};
picker.onsubmit = async event => {
  event.preventDefault();
  if (!$("activate-flow").disabled && select.value) {
    try {
      await startRecording(JSON.parse(select.value));
      picker.hidden = true;
      showStatus(status, "");
      await refresh();
    } catch (error) {
      showStatus(status, errorText(error), "error");
    }
  }
};

$("capture").onclick = async () => {
  if (busy) return;
  busy = true;
  $("capture").disabled = true;
  $("finish-flow").disabled = true;
  $("capture-label").textContent = "正在保存截图…";
  showStatus(status, "");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("找不到当前网页，请切换到要调研的标签页。");
    const result = await chrome.runtime.sendMessage({ type: "capture", tabId: tab.id, windowId: tab.windowId });
    if (!result || result.error) throw new Error(result?.error || "截屏未完成，请重试。");
    showStatus(status, `已保存第 ${result.count} 步 · ${result.flowName}`, "success");
  } catch (error) {
    showStatus(status, errorText(error), "error");
  } finally {
    busy = false;
    $("capture-label").textContent = "手动截图";
    await refresh().catch(error => showStatus(status, errorText(error), "error"));
  }
};

$("mask-contacts").onchange = event => chrome.storage.local.set({maskContacts:event.target.checked}).catch(error=>showStatus(status,errorText(error),"error"));

$("capture-wait-select").onchange = async event => {
  try {
    await chrome.storage.local.set({ captureMinimumWait: Number(event.target.value) });
  } catch (error) {
    showStatus(status, errorText(error), "error");
    await refresh();
  }
};

$("cross-page").onclick = async () => {
  try {
    const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
    if (granted && activeAuto) {
      const result = await chrome.runtime.sendMessage({ type: "start-auto", tabId: currentTab.id, windowId: currentTab.windowId });
      if (result?.error) throw new Error(result.error);
    }
    await refresh();
    showStatus(status, granted ? "跨页录制已获授权。" : "保留当前页录制。");
  } catch (error) {
    showStatus(status, errorText(error), "error");
  }
};

$("toggle-auto").onclick = async () => {
  if (!currentTab || busy) return;
  const enable = !activeAuto;
  busy = true;
  $("toggle-auto").disabled = true;
  $("capture").disabled = true;
  $("finish-flow").disabled = true;
  showStatus(status, enable ? "正在保存录制起点…" : "");
  try {
    const result = await chrome.runtime.sendMessage({
      type: enable ? "start-auto" : "stop-auto",
      tabId: currentTab.id,
      windowId: currentTab.windowId
    });
    if (!result || result.error) throw new Error(result?.error || "切换未完成，请重试。");
    showStatus(status, enable ? "起始状态已保存。关闭弹窗后，在目标网页继续点击。" : "已关闭自动记录，仍可手动截图。", "success");
  } catch (error) {
    showStatus(status, errorText(error), "error");
  } finally {
    busy = false;
    await refresh().catch(error => showStatus(status, errorText(error), "error"));
  }
};

const reload = () => refresh().catch(error => showStatus(status, errorText(error), "error"));
changes.onmessage = reload;
chrome.storage.onChanged.addListener((updates, area) => {
  if ((area === "session" && RECORDER_KEY in updates) || (area === "local" && "captureMinimumWait" in updates)) void reload();
});
void getShortcut().then(shortcut => setShortcut($("popup-keys"), shortcut)).catch(() => {});
void reload();
