import { armPicker, disarmPicker, runInventory, saveSample } from "./component-capture.js";
import { changes, createRecordingFlow, finishFlow, locate, readImage, readState, removeFlow, saveCapture, setSiteIcon } from "./db.js";
import { hostOf, productName, projectForHost, readSite } from "./site.js";
import { RECORDER_KEY, readRecorder } from "./recording-state.js";
import { describeState } from "./state-difference.js";

const PRODUCT_PAGE = /^https?:\/\//i;
const PANEL = chrome.runtime.getURL("panel.html");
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
  ? "没截到图。点一下右上角的竞品影档图标，再试一次。"
  : error?.message || "截图失败，请重试。";

// allowLoading: a slow third-party resource keeps a usable page "loading" for many seconds. Only for callers that
// check the document and the component themselves after the picture (saving a sample).
// Chrome only lets the page be captured after a click on the toolbar icon that this handler receives.
// openPanelOnActionClick would swallow that click, and the panel would open without access to the page.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
chrome.action.onClicked.addListener(tab => {
  void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  void chrome.storage.session.set({ iconClick: { tabId: tab.id, at: Date.now() } });
  void enqueue(() => reopenPage(tab.id)).catch(() => {});
});

// The icon can take seconds to download, so nothing waits for it: the panel usually has it already,
// and otherwise it is added to the product afterwards.
async function siteOf(tab, icon = "") {
  const host = hostOf(tab.url);
  const project = projectForHost(await readState(), host);
  let page = { title: tab.title };
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readSite, args: [false] });
    if (result?.result) page = result.result;
  } catch { /* The address and title are enough for a name. */ }
  return { host, icon, name: project?.name ?? productName({ ...page, host }) };
}

function addIcon(tab) {
  void chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readSite, args: [true] })
    .then(([result]) => result?.result?.icon && setSiteIcon(hostOf(tab.url), result.result.icon)).catch(() => {});
}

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
    if (!tab || (tabId != null && tabId !== tab.id)) throw new Error("网页换了，请再点一次。");
    const state = await readState();
    if (!locate(state, state.recording).flow) throw new Error("还没开始录制。");
    if (!PRODUCT_PAGE.test(tab.url ?? "")) throw new Error("这个网页不能截图，请换到要录的网页。");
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
    if (!shot) throw new Error("网页还在打开，等它打开后再补。");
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

async function armRecorder(recorder, tabId, frameId) {
  const track = recorder.tracks[tabId];
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, files: ["snapshot.js", "recorder.js"] });
  track.documentId = injection.documentId;
  armedDocuments.set(tabId,{documentId:track.documentId,token:recorder.token});
  const { captureMinimumWait, maskContacts } = await chrome.storage.local.get({ captureMinimumWait: 0, maskContacts:true });
  const reply = await chrome.tabs.sendMessage(tabId, { type: "recorder-arm", minimumWait: captureMinimumWait, maskContacts, token: recorder.token, pendingId: track.pending?.id, frameId },
    { documentId: injection.documentId });
  if (!reply?.armed) throw new Error("无法连接当前网页，请刷新页面后重试。");
  return reply.view;
}

async function startRecorder(message) {
  const tab = await activeTab(message.windowId);
  if (!tab || tab.id !== message.tabId || !origin(tab.url)) throw new Error("请回到要录的网页再开始。");
  const state = await readState();
  if (!locate(state, state.recording).flow) throw new Error("还没开始录制。");
  if (message.flowId && state.recording.flowId !== message.flowId) throw new Error("录制已经换了一条。");
  const prior = await readRecorder();
  if (prior?.recording.sessionId === state.recording.sessionId && prior.tracks?.[tab.id]) {
    await reopenPage(tab.id);
    return { auto: true };
  }
  if (Object.values(prior?.tracks ?? {}).some(track => track.pending)) {
    throw new Error("上一个网页还有一张图没存完，稍等一下再试。");
  }
  const track = { url: tab.url, pending: null };
  const recorder = { tracks: { [tab.id]: track }, recording: state.recording, token: crypto.randomUUID() };
  await stopRecorder(prior);
  try {
    const eventId = `start-${recorder.token}`;
    const view = await armRecorder(recorder, tab.id, eventId);
    const first = await screenshot(tab, tab.url, true, false, true);
    if (!first) throw new Error("网页还在打开，等它打开后再开始。");
    track.lastView = view;
    await save(tab, state.recording, first, { kind: "baseline", eventId, snapshot:view.snapshot, heading: view.heading,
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
  // After a page load the same step continues in a new document; the old document's frame no longer counts.
  if (previews.get(key)?.documentId === sender.documentId) return;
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
      {...details, eventId:pending.id, ...(pending.target && {click:pending.target}), result:details.result.slice(0,145)+" · 未等稳定（后续操作打断）"+(uncertain ? " · 可能含下一次按下后的变化" : "")+(shot?.early ? " · 早期画面" : ""),
        imageStatus:shot ? "captured" : "missing", ...(!shot && {imageReason:previews.get(pending.id)?.reason || "下一次操作前未取得可验证的画面"}), snapshot:after.snapshot,heading:after.heading,section:sectionOf(after),kind:"auto"});
    track.lastView=after;
    track.pending=null;
  }
  if (message.type === "auto-interrupt") {
    if (track.pending?.id !== message.id) return;
    if (await matchingPreview(message.id, sender, message, message.menu, true)) return;
    const shot = await screenshot(tab, message.url, false, true, true).catch(() => null);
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
    track.pending = { id: message.id, at: Date.now(), actions:[message.action],blank:message.blank,target:message.target,
      previousSnapshot:track.lastView?.url === message.before.url ? track.lastView.snapshot : undefined, before:message.before };
    await writeRecorder(recorder);
    return;
  }

  if (track.pending?.id !== message.id || message.after.url !== track.url) return;
  try {
    const preview = message.menu && await matchingPreview(message.id, sender, message, message.menu);
    const shot = preview || await screenshot(tab, track.url, false, false, Boolean(message.timedOut));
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
    await save(tab, recorder.recording, shot, { ...details, extraOnly:blankUnchanged, eventId:message.id,
      ...(track.pending.target && { click: track.pending.target }), snapshot:message.after.snapshot, heading: message.after.heading,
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

async function reopenPage(tabId, evenLoading = false) {
  const recorder = await readRecorder();
  const track = recorder?.tracks?.[tabId];
  if (!track) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !evenLoading && tab.status === "loading") return;
  try {
    if (!origin(tab.url)) throw new Error("换到新网站了，点一下右上角的图标接着录。");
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

async function panelTab(message) {
  const tab = await activeTab(message.windowId);
  if (tab?.id !== message.tabId || !origin(tab?.url)) throw new Error("请回到要录的网页再试。");
  return tab;
}

const panelActions = {
  "capture": message => capture(message.tabId, message.windowId),
  "start-auto": startRecorder,
  async "record"(message) {
    const tab = await panelTab(message);
    const recorder = await readRecorder();
    if (Object.values(recorder?.tracks ?? {}).some(track => track.pending)) throw new Error("上一步截图还没存完，稍等一下再开始。");
    const site = await siteOf(tab, message.icon);
    const ids = await createRecordingFlow(site.name, "", "", "", site);
    try {
      await startRecorder({ ...message, flowId: ids.flowId });
    } catch (error) {
      // Nothing was captured, so do not leave an empty recording behind.
      await removeFlow(ids.flowId).catch(() => {});
      throw error;
    }
    if (!site.icon) addIcon(tab);
    return { ok: true, ...ids };
  },
  async "finish"(message) {
    const recorder = await readRecorder();
    if (recorder?.recording.flowId === message.scope.flowId) {
      if (!message.force && Object.values(recorder.tracks ?? {}).some(track => track.pending && !track.error)) return { pending: true };
      await stopRecorder(recorder);
    }
    return { ok: true, ...await finishFlow(message.scope) };
  },
  async "arm-picker"(message) {
    const tab = await panelTab(message);
    return armPicker(tab, await siteOf(tab, message.icon));
  },
  "disarm-picker": message => disarmPicker(message.tabId),
  async "ui-inventory"(message) {
    const tab = await panelTab(message);
    return runInventory(tab, await siteOf(tab, message.icon));
  }
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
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
  if (sender.url?.split(/[?#]/)[0] !== PANEL || !Object.hasOwn(panelActions, message?.type)) return false;
  void enqueue(() => panelActions[message.type](message)).then(reply, error => reply({ error: errorText(error) }));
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

// Usable long before every advert and tracker has finished loading; clicks count from here on.
chrome.webNavigation.onDOMContentLoaded.addListener(event => {
  if (event.frameId === 0) void enqueue(() => reopenPage(event.tabId, true)).catch(() => {});
});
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
