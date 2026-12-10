const STORE = "library";
const IMAGES = "images";
const KEY = "state";
const empty = () => ({ projects: [], recording: null, lastCapture: null });
let connection;

function open() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("competitor-capture", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
      request.result.createObjectStore(IMAGES);
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        connection = undefined;
      };
      resolve(database);
    };
    request.onerror = () => {
      connection = undefined;
      reject(request.error);
    };
  });
  return connection;
}

export const changes = new BroadcastChannel("competitor-capture");

export async function readState() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(request.result ?? empty());
    request.onerror = () => reject(request.error);
  });
}

export async function readImage(id) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = db.transaction(IMAGES).objectStore(IMAGES).get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function changeState(edit, withImages = false) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(withImages ? [STORE, IMAGES] : [STORE], "readwrite");
    const library = transaction.objectStore(STORE);
    const request = library.get(KEY);
    let result;
    let editError;

    request.onsuccess = () => {
      try {
        const state = request.result ?? empty();
        result = edit(state, withImages ? transaction.objectStore(IMAGES) : null);
        library.put(state, KEY);
      } catch (error) {
        editError = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => {
      changes.postMessage("updated");
      resolve(result);
    };
    transaction.onabort = () => reject(editError ?? transaction.error ?? new Error("写入失败，请重试。"));
  });
}

export function locate(state, ids) {
  const project = state.projects.find(item => item.id === ids?.projectId);
  const module = project?.modules.find(item => item.flows.some(flow => flow.id === ids?.flowId))
    ?? project?.modules.find(item => item.id === ids?.moduleId);
  const flow = module?.flows.find(item => item.id === ids?.flowId);
  return { project, module, flow };
}

export const idsOf = (project, module, flow) => ({
  projectId: project?.id ?? "",
  moduleId: module?.id ?? "",
  flowId: flow?.id ?? ""
});

export function addDirectoryItem(parent, name) {
  name = name.trim();
  if (!name || name.length > 80) throw new Error("请填写 1–80 字的名称。");
  return changeState(state => {
    const { project, module } = locate(state, parent);
    const items = parent.moduleId ? module?.flows : parent.projectId ? project?.modules : state.projects;
    if (!items) throw new Error("上级目录已移除，请重新选择。");
    if (items.some(item => item.name === name)) throw new Error("此目录下已有同名项。");
    const fields = parent.moduleId ? { steps: [], completedAt: null } : parent.projectId ? { flows: [] } : { modules: [] };
    const item = ensure(items, name, fields);
    if (module) return idsOf(project, module, item);
    return project ? idsOf(project, item) : idsOf(item);
  });
}

export function directoryContents(state, scope) {
  const { project, module, flow } = locate(state, scope);
  const item = scope.flowId ? flow : scope.moduleId ? module : project;
  if (!item || (scope.moduleId && module?.id !== scope.moduleId)) throw new Error("目录已变化，请重新选择。");
  const modules = scope.moduleId ? [module] : project.modules;
  const flows = flow ? [flow] : modules.flatMap(entry => entry.flows);
  const steps = flows.flatMap(entry => entry.steps);
  return { item, flows, steps, modules };
}

export function removeDirectoryItem(scope, expected) {
  return changeState((state, images) => {
    const { item, flows, steps, modules } = directoryContents(state, scope);
    if (modules.length !== expected.modules || flows.length !== expected.flows || steps.length !== expected.steps) {
      throw new Error("目录内容已变化，请重新确认要删除的范围。");
    }
    const { project, module } = locate(state, scope);
    const items = scope.flowId ? module.flows : scope.moduleId ? project.modules : state.projects;
    items.splice(items.indexOf(item), 1);
    for (const step of steps) images.delete(step.id);
    if (flows.some(entry => entry.id === state.recording?.flowId)) state.recording = null;
    if (flows.some(entry => entry.id === state.lastCapture?.flowId)) state.lastCapture = null;
  }, true);
}

function uniqueName(flows, base, exceptId) {
  let name = base;
  let serial = 1;
  while (flows.some(item => item.id !== exceptId && item.name === name)) {
    const suffix = ` (${++serial})`;
    name = base.slice(0, 80 - suffix.length) + suffix;
  }
  return name;
}

function ensure(items, name, fields) {
  let item = items.find(item => item.name === name);
  if (!item) {
    item = { id: crypto.randomUUID(), name, ...fields };
    items.push(item);
  }
  return item;
}

function inferNames(flow) {
  const first = flow.steps[0];
  const last = flow.steps.at(-1);
  const section = flow.steps.find(step => step.section)?.section;
  const module = section || first?.heading || first?.title?.split(/\s+[|｜·–—-]\s+/)[0] || "页面调研";
  const actions = flow.steps.filter(step => step.kind !== "baseline")
    .map(step => (step.action || step.heading || step.title).replace(/^点击\s+/, "").trim()).filter(Boolean);
  const start = actions[0] || first?.heading || first?.title || "交互流程";
  const end = actions.at(-1) || last?.heading;
  return { module: module.trim().slice(0, 80), flow: end && end !== start
    ? `${start.slice(0, 34)} → ${end.slice(0, 34)}` : start.slice(0, 80) };
}

export function createRecordingFlow(projectName, moduleName = "", flowName = "", goal = "") {
  const names = [projectName, moduleName, flowName].map(name => (name ?? "").trim());
  if (!names[0] || names.some(name => name.length > 80)) throw new Error("请填写项目名称，各级名称最多 80 字。");
  return changeState(state => {
    const project = ensure(state.projects, names[0], { modules: [] });
    const module = ensure(project.modules, names[1] || "待识别模块", { flows: [] });
    if (names[2] && module.flows.some(flow => flow.name === names[2])) throw new Error("此模块已存在同名流程。");
    const flow = { id: crypto.randomUUID(), name: names[2] || uniqueName(module.flows, "待录制流程"),
      goal:goal.trim().slice(0,300), autoModule: !names[1], autoName: !names[2], steps: [], completedAt: null };
    module.flows.push(flow);
    const ids = idsOf(project, module, flow);
    state.recording = { ...ids, sessionId: crypto.randomUUID() };
    return ids;
  });
}

export function updateFlowGoal(ids, goal) {
  return changeState(state => {
    const {flow}=locate(state, ids);
    if (!flow) throw new Error("找不到该流程。");
    flow.goal=goal.trim().slice(0,300);
  });
}

export function startRecording(ids) {
  return changeState(state => {
    const { flow } = locate(state, ids);
    if (!flow || flow.completedAt) throw new Error("请选择一条未归档的流程。");
    if (state.recording?.flowId !== flow.id) {
      state.recording = { ...ids, sessionId: crypto.randomUUID() };
    }
  });
}

export function pauseRecording(ids) {
  return changeState(state => {
    if (state.recording?.flowId === ids.flowId) state.recording = null;
  });
}

export function finishFlow(ids) {
  return changeState(state => {
    const { project, module, flow } = locate(state, ids);
    if (!flow?.steps.length) throw new Error("至少保存一张截图后才能归档。");
    let archivedModule = module;
    if (!flow.completedAt && flow.autoModule) {
      const inferred = inferNames(flow);
      const target = ensure(project.modules, inferred.module, { flows: [] });
      archivedModule = target;
      if (target !== module) {
        module.flows.splice(module.flows.indexOf(flow), 1);
        if (!module.flows.length) project.modules.splice(project.modules.indexOf(module), 1);
        target.flows.push(flow);
      }
      flow.name = uniqueName(target.flows, flow.autoName ? inferred.flow : flow.name, flow.id);
    } else if (!flow.completedAt && flow.autoName) {
      flow.name = uniqueName(module.flows, inferNames(flow).flow, flow.id);
    }
    flow.completedAt ??= new Date().toISOString();
    if (state.recording?.flowId === flow.id) state.recording = null;
    return idsOf(project, archivedModule, flow);
  });
}

export function saveCapture(recording, metadata, image) {
  return changeState((state, images) => {
    const { module, flow } = locate(state, recording);
    if (!flow || flow.completedAt || state.recording?.sessionId !== recording.sessionId) {
      throw new Error("录制流程已切换，请在当前流程重新截图。");
    }
    const { extraOnly, ...attributes } = metadata;
    const last = flow.steps.at(-1);
    if (attributes.eventId && (last?.eventId === attributes.eventId || last?.extraClicks?.at(-1)?.eventId === attributes.eventId))
      return {count:flow.steps.length,flowName:flow.name};
    if (extraOnly && last) {
      (last.extraClicks ??= []).push({action:attributes.action,at:attributes.at,eventId:attributes.eventId,snapshot:attributes.snapshot});
      return {count:flow.steps.length,flowName:flow.name};
    }
    const step = { id: crypto.randomUUID(), action: "", ...attributes, note: "" };
    if (image) images.add(image, step.id);
    flow.steps.push(step);
    if (flow.autoName) flow.name = uniqueName(module.flows, inferNames(flow).flow, flow.id);
    const result = { count: flow.steps.length, flowName: flow.name };
    state.lastCapture = { ...result, at: step.at, flowId: flow.id };
    return result;
  }, true);
}

export function editStep(ids, stepId, action, note, result) {
  return changeState(state => {
    const step = locate(state, ids).flow?.steps.find(item => item.id === stepId);
    if (!step) throw new Error("找不到该步骤。");
    step.action = action.trim().slice(0, 120);
    step.note = note.trim().slice(0, 3000);
    if (result != null) step.result = result.trim().slice(0, 180);
  });
}

export function insertStep(ids, afterId, title, image) {
  return changeState((state, images) => {
    const { flow } = locate(state, ids);
    if (!flow) throw new Error("找不到该流程。");
    const index = afterId ? flow.steps.findIndex(step => step.id === afterId) : flow.steps.length - 1;
    if (afterId && index < 0) throw new Error("选中的步骤已被移除，请重新选择位置。");
    const step = { id: crypto.randomUUID(), title: title.slice(0, 120) || "补充截图", at: new Date().toISOString(),
      url: "", kind: "imported", action: "", note: "" };
    flow.steps.splice(index + 1, 0, step);
    images.add(image, step.id);
    return step.id;
  }, true);
}

export function changeStepPosition(ids, stepId, operation) {
  return changeState((state, images) => {
    const { flow } = locate(state, ids);
    const index = flow?.steps.findIndex(step => step.id === stepId) ?? -1;
    if (index < 0) throw new Error("找不到该步骤。");
    if (operation === "remove") {
      flow.steps.splice(index, 1);
      images.delete(stepId);
      return flow.steps[Math.min(index, flow.steps.length - 1)]?.id;
    }
    const dest = index + operation;
    if (![-1, 1].includes(operation) || dest < 0 || dest >= flow.steps.length) return stepId;
    [flow.steps[dest], flow.steps[index]] = [flow.steps[index], flow.steps[dest]];
    return stepId;
  }, operation === "remove");
}
