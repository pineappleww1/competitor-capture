import { hostOf, validIcon } from "./site.js";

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

export function directoryContents(state, scope) {
  const { project, module, flow } = locate(state, scope);
  const item = scope.flowId ? flow : scope.moduleId ? module : project;
  if (!item || (scope.moduleId && module?.id !== scope.moduleId)) throw new Error("目录已变化，请重新选择。");
  const modules = scope.moduleId ? [module] : project.modules;
  const flows = flow ? [flow] : modules.flatMap(entry => entry.flows);
  const steps = flows.flatMap(entry => entry.steps);
  return { item, flows, steps, modules };
}

const sampleImages = sample => [sample.id, sample.page?.shot].filter(Boolean);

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
    if (!scope.moduleId) {
      for (const sample of state.uiSamples ?? []) if (sample.projectId === scope.projectId) for (const id of sampleImages(sample)) images.delete(id);
      for (const key of ["uiSamples", "uiInventories"]) if (state[key]) state[key] = state[key].filter(entry => entry.projectId !== scope.projectId);
    }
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

// One site belongs to one product, so the next recording lands in the same place.
function rememberSite(state, project, site) {
  if (!site?.host) return;
  for (const other of state.projects) if (other !== project && other.sites) other.sites = other.sites.filter(host => host !== site.host);
  project.sites = [...new Set([...(project.sites ?? []), site.host])].slice(-20);
  const icon = validIcon(site.icon);
  if (icon) project.icon ??= icon;
}

export function setSiteIcon(host, icon) {
  return changeState(state => {
    const project = state.projects.find(item => item.sites?.includes(host));
    if (project && !project.icon && validIcon(icon)) project.icon = icon;
  });
}

export function findFlow(state, flowId) {
  for (const project of state.projects) for (const module of project.modules) {
    const flow = module.flows.find(item => item.id === flowId);
    if (flow) return { project, module, flow };
  }
  return {};
}

const inUse = (state, project) => project.modules.some(module => module.flows.length)
  || [...(state.uiSamples ?? []), ...(state.uiInventories ?? [])].some(item => item.projectId === project.id);

function dropEmpty(state, project, module) {
  if (module && !module.flows.length) project.modules.splice(project.modules.indexOf(module), 1);
  if (!inUse(state, project)) state.projects.splice(state.projects.indexOf(project), 1);
}

// Renames a recording and, when asked, files it under another product or module.
export function updateFlow(flowId, { name, product, module: moduleName, goal, note }) {
  return changeState(state => {
    const place = findFlow(state, flowId);
    const { flow } = place;
    if (!flow) throw new Error("这条录制已经不在了。");
    const clean = (value, label) => {
      const text = value.trim();
      if (!text || text.length > 80) throw new Error(`${label}要在 1 到 80 个字之间。`);
      return text;
    };
    if (note != null) flow.note = note.trim().slice(0, 3000);
    if (goal != null) flow.goal = goal.trim().slice(0, 300);
    let { project, module } = place;
    const productName = product == null ? project.name : clean(product, "产品名");
    const target = moduleName == null ? module.name : clean(moduleName, "分类名");
    if (productName !== project.name || target !== module.name) {
      const nextProject = ensure(state.projects, productName, { modules: [] });
      const nextModule = ensure(nextProject.modules, target, { flows: [] });
      module.flows.splice(module.flows.indexOf(flow), 1);
      flow.name = uniqueName(nextModule.flows, flow.name);
      nextModule.flows.push(flow);
      if (moduleName != null) delete flow.autoModule;
      if (nextProject !== project) {
        const hosts = new Set(flow.steps.map(step => hostOf(step.url)).filter(Boolean));
        for (const host of hosts) rememberSite(state, nextProject, { host, icon: project.icon });
      }
      dropEmpty(state, project, module);
      if (state.recording?.flowId === flow.id) state.recording = { ...state.recording, ...idsOf(nextProject, nextModule, flow) };
      [project, module] = [nextProject, nextModule];
    }
    if (name != null && clean(name, "名字") !== flow.name) {
      flow.name = uniqueName(module.flows, clean(name, "名字"), flow.id);
      delete flow.autoName;
    }
    return idsOf(project, module, flow);
  });
}

export function renameProject(projectId, name) {
  return changeState(state => {
    const project = state.projects.find(item => item.id === projectId);
    name = name.trim();
    if (!project) throw new Error("这个产品已经不在了。");
    if (!name || name.length > 80) throw new Error("产品名要在 1 到 80 个字之间。");
    if (state.projects.some(item => item !== project && item.name === name)) throw new Error("已经有一个同名的产品了。");
    project.name = name;
    for (const item of [...(state.uiSamples ?? []), ...(state.uiInventories ?? [])]) if (item.projectId === projectId) item.projectName = name;
  });
}

async function readImages(ids) {
  return new Map((await Promise.all(ids.map(async id => [id, await readImage(id)]))).filter(([, image]) => image));
}

// Deleting returns everything needed to put it back, so the page can offer "撤销".
export async function removeFlow(flowId) {
  const current = findFlow(await readState(), flowId).flow;
  if (!current) throw new Error("这条录制已经不在了。");
  const images = await readImages(current.steps.map(step => step.id));
  return changeState((state, store) => {
    const { project, module, flow } = findFlow(state, flowId);
    if (!flow) throw new Error("这条录制已经不在了。");
    const removed = { flow, index: module.flows.indexOf(flow), images,
      project: { ...project, modules: [] }, module: { ...module, flows: [] } };
    module.flows.splice(removed.index, 1);
    for (const step of flow.steps) store.delete(step.id);
    if (state.recording?.flowId === flowId) state.recording = null;
    if (state.lastCapture?.flowId === flowId) state.lastCapture = null;
    dropEmpty(state, project, module);
    return removed;
  }, true);
}

export function restoreFlow({ flow, index, images, project, module }) {
  return changeState((state, store) => {
    if (findFlow(state, flow.id).flow) return;
    let home = state.projects.find(item => item.id === project.id) ?? state.projects.find(item => item.name === project.name);
    if (!home) state.projects.push(home = { ...project, modules: [] });
    let shelf = home.modules.find(item => item.id === module.id) ?? home.modules.find(item => item.name === module.name);
    if (!shelf) home.modules.push(shelf = { ...module, flows: [] });
    shelf.flows.splice(index, 0, flow);
    for (const step of flow.steps) if (images.has(step.id)) store.put(images.get(step.id), step.id);
  }, true);
}

export async function removeStep(flowId, stepId) {
  const image = await readImage(stepId);
  return changeState((state, store) => {
    const { flow } = findFlow(state, flowId);
    const index = flow?.steps.findIndex(step => step.id === stepId) ?? -1;
    if (index < 0) throw new Error("这一步已经不在了。");
    const [step] = flow.steps.splice(index, 1);
    store.delete(stepId);
    return { flowId, step, index, image };
  }, true);
}

export function restoreStep({ flowId, step, index, image }) {
  return changeState((state, store) => {
    const { flow } = findFlow(state, flowId);
    if (!flow) throw new Error("这条录制已经不在了。");
    if (flow.steps.some(item => item.id === step.id)) return;
    flow.steps.splice(index, 0, step);
    if (image) store.put(image, step.id);
  }, true);
}

export async function removeSample(id) {
  const current = (await readState()).uiSamples?.find(item => item.id === id);
  const images = await readImages(current ? sampleImages(current) : []);
  return changeState((state, store) => {
    const index = (state.uiSamples ?? []).findIndex(item => item.id === id);
    if (index < 0) throw new Error("这个组件已经不在了。");
    const [sample] = state.uiSamples.splice(index, 1);
    for (const image of sampleImages(sample)) store.delete(image);
    return { sample, index, images };
  }, true);
}

export function restoreSample({ sample, index, images }) {
  return changeState((state, store) => {
    const samples = state.uiSamples ??= [];
    if (samples.some(item => item.id === sample.id)) return;
    samples.splice(index, 0, sample);
    for (const [id, image] of images) store.put(image, id);
  }, true);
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

export function createRecordingFlow(projectName, moduleName = "", flowName = "", goal = "", site = null) {
  const names = [projectName, moduleName, flowName].map(name => (name ?? "").trim());
  if (!names[0] || names.some(name => name.length > 80)) throw new Error("请填写项目名称，各级名称最多 80 字。");
  return changeState(state => {
    const project = ensure(state.projects, names[0], { modules: [] });
    rememberSite(state, project, site);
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

export function startRecording(ids) {
  return changeState(state => {
    const { flow } = locate(state, ids);
    if (!flow || flow.completedAt) throw new Error("这条录制已经完成，不能接着录。");
    if (state.recording?.flowId !== flow.id) {
      state.recording = { ...ids, sessionId: crypto.randomUUID() };
    }
  });
}

export function finishFlow(ids) {
  return changeState(state => {
    const { project, module, flow } = locate(state, ids);
    if (!flow?.steps.length) throw new Error("至少录一步才能完成。");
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
      throw new Error("录制已经换了一条，请在现在这条里重新截图。");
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

export function editStep(flowId, stepId, { action, note, result }) {
  return changeState(state => {
    const step = findFlow(state, flowId).flow?.steps.find(item => item.id === stepId);
    if (!step) throw new Error("这一步已经不在了。");
    if (action != null) step.action = action.trim().slice(0, 120);
    if (note != null) step.note = note.trim().slice(0, 3000);
    if (result != null) step.result = result.trim().slice(0, 180);
  });
}

export function insertStep(flowId, afterId, title, image) {
  return changeState((state, images) => {
    const { flow } = findFlow(state, flowId);
    if (!flow) throw new Error("这条录制已经不在了。");
    const index = afterId ? flow.steps.findIndex(step => step.id === afterId) : flow.steps.length - 1;
    if (afterId && index < 0) throw new Error("选中的那一步已经不在了，请重新选位置。");
    const step = { id: crypto.randomUUID(), title: title.slice(0, 120) || "补充截图", at: new Date().toISOString(),
      url: "", kind: "imported", action: "", note: "" };
    flow.steps.splice(index + 1, 0, step);
    images.add(image, step.id);
    return step.id;
  }, true);
}

export function moveStep(flowId, stepId, offset) {
  return changeState(state => {
    const { flow } = findFlow(state, flowId);
    const index = flow?.steps.findIndex(step => step.id === stepId) ?? -1;
    if (index < 0) throw new Error("这一步已经不在了。");
    const dest = index + offset;
    if (![-1, 1].includes(offset) || dest < 0 || dest >= flow.steps.length) return;
    [flow.steps[dest], flow.steps[index]] = [flow.steps[index], flow.steps[dest]];
  });
}
