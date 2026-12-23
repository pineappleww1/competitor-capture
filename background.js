import { armPicker, runInventory, saveSample } from "./component-capture.js";
import { workspaceUrl } from "./ui.js";
import { changes, createRecordingFlow, finishFlow, locate, readImage, readState, saveCapture } from "./db.js";
import { RECORDER_KEY, readRecorder } from "./recording-state.js";
import { describeState } from "./state-difference.js";

const PRODUCT_PAGE = /^https?:\/\//i;
const POPUP = chrome.runtime.getURL("popup.html");
const WORKSPACE = chrome.runtime.getURL("workspace.html");
const badgeTimers = new Map();
let operations = Promise.resolve();
const captureAttempts = [];

function enqueue(work) {
  const next = operations.then(work);
  operations = next.catch(() => {});
  return next;
}

async function badge(tabId, text, title, color = "#096153") {
  try {
    await Promise.all([
      chrome.action.setBadgeBackgroundColor({ tabId, color }),
      chrome.action.setBadgeText({ tabId, text }),
      chrome.action.setTitle({ tabId, title })
    ]);
  } catch {
    // The tab may already be closed.
  }
}

async function idleBadge(tabId) {
  const recorder = await readRecorder();
  if (recorder?.tracks?.[tabId]) await badge(tabId, "REC", "竞品影档 · 自动记录点击中");
  else await badge(tabId, "", "竞品影档");
}

async function notify(tabId, text, title, color) {
  if (tabId == null) return;
  clearTimeout(badgeTimers.get(tabId));
  await badge(tabId, text, title, color);
  badgeTimers.set(tabId, setTimeout(() => {
    badgeTimers.delete(tabId);
    void idleBadge(tabId).catch(() => {});
  }, 3000));
}

async function activeTab(windowId) {
  const windowFilter = windowId == null ? { lastFocusedWindow: true } : { windowId };
  const [tab] = await chrome.tabs.query({ active: true, ...windowFilter });
  return tab;
}

const origin = url => PRODUCT_PAGE.test(url ?? "") ? new URL(url).origin : null;
const errorText = error => /[a-zA-Z]{3}/.test(error?.message ?? "")
  ? "截图失败，请回到原网页并重新打开插件授权，或使用快捷键手动补拍。"
  : error?.message || "截图失败，请重试。";

// allowLoading: a slow third-party resource keeps a usable page "loading" for many seconds. Only for callers that
// check the document and the component themselves after the picture (saving a sample).
async function screenshot(tab, expectedUrl = tab.url, reserveNext = false, immediate = false, allowLoading = false) {
  const moved = now => now?.id !== tab.id || now.url !== expectedUrl || (!allowLoading && now.status === "loading");
  const current = await activeTab(tab.windowId);
  if (moved(current)) return null;
  // Recheck the quota after each wait: an early dropdown frame may reserve a slot.
  for (;;) {
    const oldest = reserveNext ? captureAttempts.at(-1) : captureAttempts.length === 2 ? captureAttempts[0] : null;
    const wait = oldest == null ? 0 : oldest + 1050 - performance.now();
    if (wait <= 0) break;
    if (immediate) return null;
    await new Promise(resolve => setTimeout(resolve, wait));
    const active = await activeTab(tab.windowId);
    if (moved(active)) return null;
  }
  if (captureAttempts.length === 2) captureAttempts.shift();
  captureAttempts.push(performance.now());
  const at = new Date().toISOString();
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  const capturedAt = Date.now();
  const after = await activeTab(tab.windowId);
  if (moved(after)) return null;

  return {
    startedAt:Date.parse(at), capturedAt, image: await (await fetch(dataUrl)).blob(),
    metadata: { at, title: (after.title || new URL(after.url).hostname).slice(0, 10000), url: after.url }
  };
}

async function save(tab, recording, shot, metadata) {
  const result = await saveCapture(recording, { ...shot.metadata, ...metadata }, shot.image);
  void notify(tab.id, String(result.count), `竞品影档 · 已保存第 ${result.count} 步`, "#096153");
  return result;
}

async function capture(tabId, windowId) {
  let tab;
  try {
    tab = await activeTab(windowId);
    if (!tab || (tabId != null && tabId !== tab.id)) throw new Error("活动标签页已切换，请重新截图。");
    const state = await readState();
    if (!locate(state, state.recording).flow) throw new Error("请在扩展弹窗选择流程并开始录制。");
    if (!PRODUCT_PAGE.test(tab.url ?? "")) throw new Error("请在要调研的网页中截图。");
    const {maskContacts} = await chrome.storage.local.get({maskContacts:true});
    let snapshot;
    try {
      const [injection] = await chrome.scripting.executeScript({target:{tabId:tab.id},files:["snapshot.js"]});
      const [view] = await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[injection.documentId]},
        func:mask=>globalThis.competitorSnapshot.capture(mask),args:[maskContacts]});
      snapshot=view.result;
    } catch {
      // Some pages permit visible capture but disallow script injection.
    }
    const shot = await screenshot(tab);
    if (!shot) throw new Error("网页正在切换，请在页面打开后补拍。");
    return await save(tab, state.recording, shot, { kind: "manual", snapshot });
  } catch (error) {
    const message = errorText(error);
    void notify(tab?.id ?? tabId, "!", `竞品影档 · ${message}`, "#9b3d30");
    return { error: message };
  }
}

const writeRecorder = recorder => chrome.storage.session.set({ [RECORDER_KEY]: recorder });
const toPage = (tabId, message) => chrome.tabs.sendMessage(tabId, message, { frameId: 0 });

async function disarm(tabId, token) {
  clearTimeout(badgeTimers.get(tabId));
  badgeTimers.delete(tabId);
  armedDocuments.delete(tabId);
  await toPage(tabId, { type: "recorder-disarm", token }).catch(() => {});
  await badge(tabId, "", "竞品影档");
}

async function stopRecorder(recorder) {
  if (!recorder) return;
  await writeRecorder(null);
  await Promise.all(Object.keys(recorder.tracks ?? { [recorder.tabId]: {} })
    .map(id => disarm(Number(id), recorder.token)));
}

async function armRecorder(recorder, tabId) {
  const track = recorder.tracks[tabId];
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, files: ["snapshot.js", "recorder.js"] });
  track.documentId = injection.documentId;
  armedDocuments.set(tabId,{documentId:track.documentId,token:recorder.token});
  const { captureMinimumWait, maskContacts } = await chrome.storage.local.get({ captureMinimumWait: 0, maskContacts:true });
  const reply = await chrome.tabs.sendMessage(tabId, { type: "recorder-arm", minimumWait: captureMinimumWait, maskContacts, token: recorder.token, pendingId: track.pending?.id },
    { documentId: injection.documentId });
  if (!reply?.armed) throw new Error("无法连接当前网页，请刷新页面后重试。");
  return reply.view;
}

async function startRecorder(message) {
  const tab = await activeTab(message.windowId);
  if (!tab || tab.id !== message.tabId || !origin(tab.url)) throw new Error("请回到要调研的网页启用自动记录。");
  const state = await readState();
  if (!locate(state, state.recording).flow) throw new Error("请先选择一条正在录制的交互流程。");
  if (message.flowId && state.recording.flowId !== message.flowId) throw new Error("当前录制流程已切换。");
  const prior = await readRecorder();
  if (prior?.recording.sessionId === state.recording.sessionId && prior.tracks?.[tab.id]) {
    await reopenPage(tab.id);
    return { auto: true };
  }
  if (Object.values(prior?.tracks ?? {}).some(track => track.pending)) {
    throw new Error("原流程有截图待保存，请回到录制页或先关闭自动记录。");
  }
  const track = { url: tab.url, pending: null };
  const recorder = { tracks: { [tab.id]: track }, recording: state.recording, token: crypto.randomUUID() };
  await stopRecorder(prior);
  try {
    const view = await armRecorder(recorder, tab.id);
    const first = await screenshot(tab, tab.url, true);
    if (!first) throw new Error("页面仍在加载，请打开页面后重试。");
    track.lastView = view;
    await save(tab, state.recording, first, { kind: "baseline", snapshot:view.snapshot, heading: view.heading,
      section: sectionOf(view), action: "自动录制起点", result: "开始记录时的页面状态" });
    await writeRecorder(recorder);
    return { auto: true };
  } catch (error) {
    await stopRecorder(recorder);
    throw error;
  }
}

const sectionOf = view => view.layers.find(layer => layer.kind === "已选")?.label || "";

function navigationStep(track, action) {
  return { id: crypto.randomUUID(), at: Date.now(), actions: [action],
    before: track.lastView ?? { url: track.url, title: "", heading: "", layers: [] } };
}

// Session storage may reorder object keys. Object key order has no visual meaning.
function snapshotKey(snapshot) {
  return JSON.stringify(snapshot, (_key,value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).filter(key => key !== "captureMs").sort().map(key => [key,value[key]])) : value);
}

// Only a confirmed click consumes this provisional frame. Dragging or selecting text
// leaves the normal slow-load observer in charge.
const provisional = new Map();
const previews = new Map();
const armedDocuments = new Map();
function startPreview(message, sender) {
  const key = message.id;
  if (previews.has(key)) return;
  const frame = { documentId:sender.documentId, token:message.token, menu:message.menu, early:message.early };
  frame.shot = (async () => {
    let armed = armedDocuments.get(sender.tab.id);
    if (!armed) {
      const recorder = await readRecorder();
      armed = {token:recorder?.token,documentId:recorder?.tracks[sender.tab.id]?.documentId};
    }
    if (armed.token !== message.token || armed.documentId !== sender.documentId) return null;
    const shot = await screenshot(sender.tab,message.url,false,true);
    if (!shot) {frame.reason="当前标签页或截图配额不可用"; return null;}
    const check = await chrome.tabs.sendMessage(sender.tab.id,{type:"preview-verify",token:message.token,
      id:key,url:message.url,startedAt:shot.startedAt,capturedAt:shot.capturedAt},{documentId:sender.documentId});
    if (!check?.current) frame.reason="截图期间页面已切换";
    return check?.current ? {...shot,uncertain:check.uncertain} : null;
  })().catch(() => {frame.reason="浏览器未返回可验证的截图";return null;});
  previews.set(key,frame);
  if (previews.size > 12) previews.delete(previews.keys().next().value);
  setTimeout(() => previews.delete(key), 20000);
  return frame.shot;
}
async function matchingPreview(id, sender, message, menu, allowEarly = false) {
  const frame = previews.get(id);
  if (!frame || frame.documentId !== sender.documentId || frame.token !== message.token) return null;
  const shot = await frame.shot;
  if (!shot) return null;
  if (frame.menu === menu && !frame.early && !shot.uncertain) return shot;
  return allowEarly ? {...shot, early:frame.early || frame.menu !== menu} : null;
}
async function receivePage(message, sender) {
  const recorder = await readRecorder();
  const tabId = sender.tab.id;
  const track = recorder?.tracks?.[tabId];
  if (!track || recorder.token !== message.token || sender.documentId !== track.documentId) return;
  const state = await readState();
  if (state.recording?.sessionId !== recorder.recording.sessionId) {
    await stopRecorder(recorder);
    return;
  }

  const tab = await chrome.tabs.get(tabId);
  async function interrupted(after, shot, uncertain = false) {
    const pending = track.pending;
    const open = after.layers.findLast(layer => layer.kind === "菜单" && layer.readable &&
      !pending.before.layers.some(old => old.key === layer.key));
    if (open) after = {...after,openMenuKey:open.key};
    const details = await describeState(pending, after, null, null, false);
    await save(tab, recorder.recording, shot ?? {image:null,metadata:{url:after.url,title:after.title,at:new Date().toISOString()}},
      {...details, eventId:pending.id, result:details.result.slice(0,145)+" · 未等稳定（后续操作打断）"+(uncertain ? " · 可能含下一次按下后的变化" : "")+(shot?.early ? " · 展开早期画面" : ""),
        imageStatus:shot ? "captured" : "missing", ...(!shot && {imageReason:previews.get(pending.id)?.reason || "下一次操作前未取得可验证的画面"}), snapshot:after.snapshot,heading:after.heading,section:sectionOf(after),kind:"auto"});
    track.lastView=after;
    track.pending=null;
  }
  if (message.type === "auto-interrupt") {
    if (track.pending?.id !== message.id) return;
    if (await matchingPreview(message.id, sender, message, message.menu, true)) return;
    const shot = await screenshot(tab, message.url, false, true).catch(() => null);
    provisional.set(tabId, { token: recorder.token, documentId: sender.documentId,
      id: message.id, key: message.key, shot });
    if (provisional.size > 8) provisional.delete(provisional.keys().next().value);
    return;
  }
  if (message.type === "auto-click") {
    const frame = provisional.get(tabId);
    provisional.delete(tabId);
    if (track.pending) {
      const menu = message.before.layers.findLast(layer => layer.kind === "菜单");
      const preview = await matchingPreview(track.pending.id, sender, message, menu?.key || "", true);
      let check;
      if (frame?.shot && frame.id === track.pending.id && frame.key === message.pointerKey
        && frame.token === recorder.token && frame.documentId === sender.documentId) {
        check = await chrome.tabs.sendMessage(tabId, {type:"interrupt-verify",token:recorder.token,
          id:frame.id,key:frame.key,url:message.before.url,capturedAt:frame.shot.capturedAt},
          {documentId:sender.documentId}).catch(() => null);
      }
      await interrupted(message.before, preview || (check?.current ? frame.shot : null), preview ? preview.uncertain : check?.uncertain);
    }
    track.pending = { id: message.id, at: Date.now(), actions:[message.action],blank:message.blank,
      previousSnapshot:track.lastView?.url === message.before.url ? track.lastView.snapshot : undefined, before:message.before };
    await writeRecorder(recorder);
    return;
  }

  if (track.pending?.id !== message.id || message.after.url !== track.url) return;
  try {
    const preview = message.menu && await matchingPreview(message.id, sender, message, message.menu);
    const shot = preview || await screenshot(tab, track.url);
    if (!shot) return { retry: true };
    const check = await chrome.tabs.sendMessage(tabId, { type: "recorder-verify", token: recorder.token, id: message.id, menu: message.menu, capturedAt: shot.capturedAt },
      { documentId: sender.documentId });
    if (!check?.current || check.url !== shot.metadata.url) return;
    if (!check.settled) return { retry: true };
    const last = locate(state, recorder.recording).flow?.steps.at(-1);
    const previous = last ? await readImage(last.id) : null;
    const details = await describeState(track.pending, message.after, previous, shot.image, message.timedOut);
    const blankUnchanged = track.pending.blank && details.result === "相较上一张，未检测到明显画面变化"
      && snapshotKey(track.pending.before.snapshot) === snapshotKey(message.after.snapshot);
    await save(tab, recorder.recording, shot, { ...details, extraOnly:blankUnchanged, eventId:message.id, snapshot:message.after.snapshot, heading: message.after.heading,
      section: sectionOf(message.after), kind: "auto" });
    track.lastView = message.after;
    track.pending = null;
    track.error = "";
    await writeRecorder(recorder);
  } catch (error) {
    track.error = errorText(error);
    await writeRecorder(recorder);
    await notify(tabId, "!", track.error, "#9b3d30");
  }
}

async function reopenPage(tabId) {
  const recorder = await readRecorder();
  const track = recorder?.tracks?.[tabId];
  if (!track) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.status === "loading") return;
  try {
    if (!origin(tab.url)) throw new Error("此页尚无截图权限。请在目标网页打开插件并允许跨页记录。");
    if (tab.url !== track.url) {
      track.pending ??= navigationStep(track, "页面跳转");
      track.url = tab.url;
    }
    await armRecorder(recorder, tabId);
    track.error = "";
    await writeRecorder(recorder);
    await idleBadge(tabId);
  } catch (error) {
    track.error = errorText(error);
    await writeRecorder(recorder);
    await notify(tabId, "!", track.error, "#9b3d30");
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.type === "arm-picker" && sender.url === POPUP) {
    void enqueue(async () => {
      const tab = await activeTab(message.windowId);
      if (tab?.id !== message.tabId) throw new Error("请返回原网页。");
      return armPicker(tab,{projectId:message.projectId,newProject:message.newProject});
    }).then(reply,error => reply({error:error.message}));
    return true;
  }
  if (message?.type === "ui-inventory" && sender.url === POPUP) {
    void enqueue(async () => {
      const tab = await activeTab(message.windowId);
      if (tab?.id !== message.tabId) throw new Error("请返回原网页。");
      return runInventory(tab,{projectId:message.projectId,newProject:message.newProject});
    }).then(reply,error => reply({error:error.message}));
    return true;
  }
  if (message?.type === "save-ui-sample" && sender.tab && sender.frameId === 0 && PRODUCT_PAGE.test(sender.url)) {
    void enqueue(() => saveSample(message,sender,screenshot)).then(reply,error => reply({error:error.message}));
    return true;
  }
  if (message?.type === "auto-preview" && sender.tab && sender.frameId === 0 && PRODUCT_PAGE.test(sender.url ?? "")) {
    Promise.resolve(startPreview(message,sender)).then(() => reply({}));
    return true;
  }
  if (sender.tab && sender.frameId === 0 && PRODUCT_PAGE.test(sender.url ?? "")
    && ["auto-click", "auto-settled", "auto-interrupt"].includes(message?.type)) {
    if (message.type === "auto-settled" && message.menu)
      startPreview({...message, url:message.after.url}, sender);
    void enqueue(() => receivePage(message, sender)).then(result => reply(result ?? {}), () => reply({}));
    return true;
  }
  const extensionPage = sender.url?.split(/[?#]/)[0];
  if (extensionPage !== POPUP && extensionPage !== WORKSPACE) return false;
  const types = ["create-and-record", "archive-and-open", "capture", "start-auto", "stop-auto", "prepare-finish"];
  if (!types.includes(message?.type)) return false;
  void enqueue(async () => {
    if (message.type === "capture") return capture(message.tabId, message.windowId);
    if (message.type === "start-auto") return startRecorder(message);
    const recorder = await readRecorder();
    if (message.type === "create-and-record") {
      const tab = await activeTab(message.windowId);
      if (tab?.id !== message.tabId || !origin(tab?.url)) throw new Error("请在要调研的网页中新建流程。");
      if (Object.values(recorder?.tracks ?? {}).some(track => track.pending)) throw new Error("上一步截图正在保存，请稍后再新建流程。");
      const ids = await createRecordingFlow(message.project, message.module, message.flow, message.goal);
      try {
        await startRecorder({ ...message, flowId: ids.flowId });
      } catch (error) {
        return { created: true, error: "流程已创建。自动录制未开启：" + errorText(error) };
      }
      return { created: true };
    }
    if (message.type === "prepare-finish" || message.type === "archive-and-open") {
      if (recorder?.recording.flowId === message.flowId) {
        if (Object.values(recorder.tracks ?? {}).some(track => track.pending)) {
          throw new Error("还有一次点击正在等待截图，请查看待录制页面，保存后再归档；也可关闭自动记录后归档现有步骤。");
        }
        await stopRecorder(recorder);
      }
      if (message.type === "archive-and-open") {
        const ids = await finishFlow(message.scope);
        const url = new URL(workspaceUrl(ids));
        url.searchParams.set("archived", "1");
        await chrome.tabs.create({ url: url.href, windowId: message.windowId });
      }
    } else if (recorder?.tracks?.[message.tabId]) {
      await stopRecorder(recorder);
    }
    return { ok: true };
  }).then(reply, error => reply({ error: errorText(error) }));
  return true;
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "capture-step") void enqueue(() => capture(tab?.id, tab?.windowId));
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === "complete") void enqueue(() => reopenPage(tabId)).catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void enqueue(() => reopenPage(tabId)).catch(() => {});
});

function navigated(event) {
  if (event.frameId !== 0 || !origin(event.url)) return;
  void enqueue(async () => {
    const recorder = await readRecorder();
    const track = recorder?.tracks?.[event.tabId];
    if (!track || (event.url === track.url && event.documentId === track.documentId)) return;
    track.pending ??= navigationStep(track, "页面跳转");
    track.url = event.url;
    track.documentId = event.documentId;
    await writeRecorder(recorder);
    await reopenPage(event.tabId);
  }).catch(() => {});
}

chrome.webNavigation.onCommitted.addListener(navigated);
chrome.webNavigation.onHistoryStateUpdated.addListener(navigated);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(navigated);

chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId, url }) => {
  if (!origin(url) && url !== "about:blank" && url !== "") return;
  void enqueue(async () => {
    const recorder = await readRecorder();
    const parent = recorder?.tracks?.[sourceTabId];
    if (!parent || recorder.tracks[tabId]) return;
    recorder.tracks[tabId] = { url, pending: parent.pending ?? navigationStep(parent, "打开新页面") };
    parent.pending = null;
    await writeRecorder(recorder);
    await reopenPage(tabId);
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener(tabId => {
  clearTimeout(badgeTimers.get(tabId));
  badgeTimers.delete(tabId);
  void enqueue(async () => {
    const recorder = await readRecorder();
    if (!recorder?.tracks?.[tabId]) return;
    delete recorder.tracks[tabId];
    await writeRecorder(Object.keys(recorder.tracks).length ? recorder : null);
  }).catch(() => {});
});

changes.onmessage = () => {
  void enqueue(async () => {
    const recorder = await readRecorder();
    if (recorder && (await readState()).recording?.sessionId !== recorder.recording.sessionId) {
      await stopRecorder(recorder);
    }
  }).catch(() => {});
};
