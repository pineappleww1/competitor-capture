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
  const module = project?.modules.find(item => item.id === ids?.moduleId);
  const flow = module?.flows.find(item => item.id === ids?.flowId);
  return { project, module, flow };
}

export const idsOf = (project, module, flow) => ({
  projectId: project?.id ?? "",
  moduleId: module?.id ?? "",
  flowId: flow?.id ?? ""
});

export function createRecordingFlow(projectName, moduleName, flowName) {
  const names = [projectName, moduleName, flowName].map(name => name.trim());
  if (names.some(name => !name || name.length > 80)) throw new Error("每一级都需要填写 1–80 字的名称。");

  return changeState(state => {
    function ensure(items, name, fields) {
      const existing = items.find(item => item.name === name);
      if (existing) return existing;
      const item = { id: crypto.randomUUID(), name, ...fields };
      items.push(item);
      return item;
    }
    const project = ensure(state.projects, names[0], { modules: [] });
    const module = ensure(project.modules, names[1], { flows: [] });
    if (module.flows.some(flow => flow.name === names[2])) throw new Error("此模块已存在同名流程，请换一个名称。");
    const flow = ensure(module.flows, names[2], { steps: [], completedAt: null });
    const ids = idsOf(project, module, flow);
    state.recording = { ...ids, sessionId: crypto.randomUUID() };
    return ids;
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
    const { flow } = locate(state, ids);
    if (!flow?.steps.length) throw new Error("至少保存一张截图后才能归档。");
    flow.completedAt ??= new Date().toISOString();
    if (state.recording?.flowId === flow.id) state.recording = null;
  });
}

export function saveCapture(recording, metadata, image) {
  return changeState((state, images) => {
    const { flow } = locate(state, recording);
    if (!flow || flow.completedAt || state.recording?.sessionId !== recording.sessionId) {
      throw new Error("录制流程已切换，请在当前流程重新截图。");
    }
    const step = { id: crypto.randomUUID(), action: "", ...metadata, note: "" };
    images.add(image, step.id);
    flow.steps.push(step);
    const result = { count: flow.steps.length, flowName: flow.name };
    state.lastCapture = { ...result, at: step.at, flowId: flow.id };
    return result;
  }, true);
}

export function editStep(ids, stepId, action, note) {
  return changeState(state => {
    const step = locate(state, ids).flow?.steps.find(item => item.id === stepId);
    if (!step) throw new Error("找不到该步骤。");
    step.action = action.trim().slice(0, 120);
    step.note = note.trim().slice(0, 3000);
  });
}
