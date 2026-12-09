import { changes, locate, readImage, readState, saveCapture } from "./db.js";
import { RECORDER_KEY, readRecorder } from "./recording-state.js";
import { describeState } from "./state-difference.js";

const PRODUCT_PAGE = /^https?:\/\//i;
const POPUP = chrome.runtime.getURL("popup.html");
const WORKSPACE = chrome.runtime.getURL("workspace.html");
const badgeTimers = new Map();
let operations = Promise.resolve();
let lastAttempt = -Infinity;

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
  if (recorder?.tabId === tabId) await badge(tabId, "REC", "竞品影档 · 自动记录点击中");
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

async function screenshot(tab, expectedUrl = tab.url) {
  const wait = lastAttempt + 550 - performance.now();
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  const current = await activeTab(tab.windowId);
  if (current?.id !== tab.id || current.url !== expectedUrl || current.status === "loading") return null;

  lastAttempt = performance.now();
  const at = new Date().toISOString();
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  const after = await activeTab(tab.windowId);
  if (after?.id !== tab.id || after.url !== expectedUrl || after.status === "loading") return null;

  return {
    image: await (await fetch(dataUrl)).blob(),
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
    const shot = await screenshot(tab);
    if (!shot) throw new Error("网页正在切换，请在页面打开后补拍。");
    return await save(tab, state.recording, shot, { kind: "manual" });
  } catch (error) {
    const message = errorText(error);
    void notify(tab?.id ?? tabId, "!", `竞品影档 · ${message}`, "#9b3d30");
    return { error: message };
  }
}

const writeRecorder = recorder => chrome.storage.session.set({ [RECORDER_KEY]: recorder });
const toPage = (tabId, message) => chrome.tabs.sendMessage(tabId, message, { frameId: 0 });

async function stopRecorder(recorder, message) {
  if (!recorder) return;
  await writeRecorder(null);
  clearTimeout(badgeTimers.get(recorder.tabId));
  badgeTimers.delete(recorder.tabId);
  void toPage(recorder.tabId, { type: "recorder-disarm", token: recorder.token }).catch(() => {});
  if (message) await notify(recorder.tabId, "!", `竞品影档 · ${message}`, "#9b3d30");
  else await idleBadge(recorder.tabId);
}

async function armRecorder(recorder, navigated = false) {
  await chrome.scripting.executeScript({ target: { tabId: recorder.tabId }, files: ["recorder.js"] });
  const pendingId = navigated ? recorder.pending?.id : undefined;
  const reply = await toPage(recorder.tabId, { type: "recorder-arm", token: recorder.token, pendingId });
  if (!reply?.armed) throw new Error("无法连接当前网页，请刷新页面后重试。");
}

async function startRecorder(message) {
  const tab = await activeTab(message.windowId);
  if (!tab || tab.id !== message.tabId || !origin(tab.url)) throw new Error("请回到要调研的网页启用自动记录。");
  const state = await readState();
  if (!locate(state, state.recording).flow) throw new Error("请先选择一条正在录制的交互流程。");
  const prior = await readRecorder();
  if (prior?.tabId === tab.id && prior.recording.sessionId === state.recording.sessionId && prior.origin === origin(tab.url)) {
    await armRecorder(prior, true);
    return { auto: true };
  }
  if (prior?.pending && Date.now() - prior.pending.at < 60000) {
    throw new Error("原标签页仍有截图待保存，请先回到原标签页。");
  }
  const recorder = { tabId: tab.id, origin: origin(tab.url), recording: state.recording, token: crypto.randomUUID(), pending: null };
  const first = await screenshot(tab);
  if (!first) throw new Error("页面仍在加载，请打开页面后重试。");
  await stopRecorder(prior);
  try {
    await armRecorder(recorder);
    await save(tab, state.recording, first, { kind: "baseline", action: "自动录制起点", result: "开始记录时的页面状态" });
    await writeRecorder(recorder);
    return { auto: true };
  } catch (error) {
    await stopRecorder(recorder);
    throw error;
  }
}

async function receivePage(message, sender) {
  const recorder = await readRecorder();
  if (!recorder || recorder.tabId !== sender.tab.id || recorder.token !== message.token
    || recorder.origin !== origin(sender.url)) return;
  const state = await readState();
  if (state.recording?.sessionId !== recorder.recording.sessionId) {
    await stopRecorder(recorder);
    return;
  }

  if (message.type === "auto-click") {
    const pending = Date.now() - recorder.pending?.at < 15000 ? recorder.pending : null;
    const actions = [...(pending?.actions ?? []), message.action].slice(-4);
    recorder.pending = { id: message.id, at: Date.now(), actions, before: pending?.before ?? message.before };
    await writeRecorder(recorder);
    return;
  }

  if (recorder.pending?.id !== message.id || origin(message.after.url) !== recorder.origin) return;
  if (Date.now() - recorder.pending.at > 60000) {
    await writeRecorder({ ...recorder, pending: null });
    return;
  }

  try {
    const tab = await chrome.tabs.get(recorder.tabId);
    const shot = await screenshot(tab, message.after.url);
    if (!shot) return;
    const check = await toPage(tab.id, { type: "recorder-verify", token: recorder.token, id: message.id });
    if (!check?.current || check.url !== shot.metadata.url) return;
    const last = locate(state, recorder.recording).flow?.steps.at(-1);
    const previous = last ? await readImage(last.id) : null;
    const details = await describeState(recorder.pending, message.after, previous, shot.image, message.timedOut);
    await save(tab, recorder.recording, shot, { ...details, kind: "auto" });
    await writeRecorder({ ...recorder, pending: null });
  } catch (error) {
    const tab = await chrome.tabs.get(recorder.tabId).catch(() => null);
    if (tab?.status === "loading") return;
    await writeRecorder({ ...recorder, pending: null });
    void notify(recorder.tabId, "!", `竞品影档 · ${errorText(error)}`, "#9b3d30");
  }
}

async function reopenPage(tabId) {
  const recorder = await readRecorder();
  if (tabId !== recorder?.tabId) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (origin(tab?.url) !== recorder.origin) {
    await stopRecorder(recorder, "站点已切换，请在新网页重新开启自动记录。");
    return;
  }
  try {
    await armRecorder(recorder, true);
  } catch {
    await stopRecorder(recorder, "无法重新连接页面，请在扩展中开启自动记录。");
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (sender.tab && sender.frameId === 0 && PRODUCT_PAGE.test(sender.url ?? "")
    && ["auto-click", "auto-settled"].includes(message?.type)) {
    void enqueue(() => receivePage(message, sender)).then(() => reply({}), () => reply({}));
    return true;
  }
  const extensionPage = sender.url?.split(/[?#]/)[0];
  if (extensionPage !== POPUP && extensionPage !== WORKSPACE) return false;
  const types = ["capture", "start-auto", "stop-auto", "prepare-finish"];
  if (!types.includes(message?.type)) return false;
  void enqueue(async () => {
    if (message.type === "capture") return capture(message.tabId, message.windowId);
    if (message.type === "start-auto") return startRecorder(message);
    const recorder = await readRecorder();
    if (message.type === "prepare-finish") {
      if (recorder?.recording.flowId === message.flowId) {
        if (recorder.pending && Date.now() - recorder.pending.at < 60000) {
          throw new Error("还有一次点击正在等待截图，请回到原标签页，保存后再归档。");
        }
        await stopRecorder(recorder);
      }
    } else if (recorder?.tabId === message.tabId) {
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
  void enqueue(async () => {
    if ((await readRecorder())?.pending) await reopenPage(tabId);
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener(tabId => {
  clearTimeout(badgeTimers.get(tabId));
  badgeTimers.delete(tabId);
  void enqueue(async () => {
    const recorder = await readRecorder();
    if (recorder?.tabId === tabId) await stopRecorder(recorder);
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
