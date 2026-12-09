(() => {
  if (globalThis.competitorCaptureRecorder) return;
  globalThis.competitorCaptureRecorder = true;

  const CONTROL = 'button,a[href],summary,label,input,select,textarea,[tabindex],[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="switch"]';
  const LAYERS = [
    ['提示', '[role="alert"],[role="status"],[aria-live="assertive"],[data-sonner-toast]'],
    ['弹窗', 'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]'],
    ['菜单', '[role="menu"],[role="listbox"],[popover]:popover-open'],
    ['已选', '[role="tab"][aria-selected="true"],[aria-current="page"]']
  ];
  const WATCHED = "class style hidden open aria-hidden aria-expanded aria-selected aria-current aria-busy data-state".split(" ");
  let token;
  let pending;
  let latestId;
  let timer;
  let lastChange;
  let serial = 0;

  const clean = (value, limit = 82) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  function text(node, fallback = "") {
    if (!node) return fallback;
    const labelledBy = node.getAttribute("aria-labelledby")?.split(/\s+/)
      .map(id => clean(node.ownerDocument.getElementById(id)?.textContent)).filter(Boolean).join(" ");
    const labels = Array.from(node.labels ?? [], label => label.innerText).join(" ");
    const isTextField = node.matches("input,textarea,select,[contenteditable]");
    return clean(node.getAttribute("aria-label") || labelledBy || labels || (
      isTextField ? node.getAttribute("placeholder") : node.innerText || node.getAttribute("title") || node.getAttribute("alt")
    )) || fallback;
  }

  function box(node) {
    if (!node || !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const bounds = node.getBoundingClientRect();
    const left = Math.max(bounds.left, 0);
    const top = Math.max(bounds.top, 0);
    const right = Math.min(bounds.right, innerWidth);
    const bottom = Math.min(bounds.bottom, innerHeight);
    if (right - left < 3 || bottom - top < 3) return null;
    return { x: left / innerWidth, y: top / innerHeight, w: (right - left) / innerWidth, h: (bottom - top) / innerHeight };
  }

  function view() {
    const layers = [];
    for (const [kind, selector] of LAYERS) {
      for (const node of document.querySelectorAll(selector)) {
        const bounds = box(node);
        if (!bounds) continue;
        const heading = node.querySelector("h1,h2,h3,[role=heading]");
        const label = text(heading) || text(node);
        if (!label && (kind === "提示" || kind === "已选")) continue;
        layers.push({ kind, label, box: bounds });
        if (layers.length >= 16) break;
      }
      if (layers.length >= 16) break;
    }
    const h1 = [...document.querySelectorAll("h1,[role=heading][aria-level='1']")].find(box);
    const busy = [...document.querySelectorAll('[aria-busy="true"],[role="progressbar"]')].slice(0, 12).some(box);
    return { url: location.href, title: clean(document.title, 160), heading: text(h1), busy, layers };
  }

  const tell = message => chrome.runtime.sendMessage({ ...message, token }).catch(() => {});
  const observer = new MutationObserver(mutations => {
    if (!pending) return;
    if (mutations.some(({ target }) => {
      const node = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      return node && !node.closest("style,script,head") && (node === document.body || box(node));
    })) lastChange = performance.now();
  });

  function stopWaiting() {
    clearTimeout(timer);
    observer.disconnect();
    pending = null;
  }

  function sample() {
    if (!pending || document.hidden) return;
    const now = performance.now();
    const after = view();
    if (after.url !== pending.lastUrl || after.busy !== pending.lastBusy) lastChange = now;
    pending.lastUrl = after.url;
    pending.lastBusy = after.busy;
    const elapsed = now - pending.started;
    const prior = pending.before;
    const newLayer = prior && after.layers.find(item => !prior.layers.some(
      layer => layer.kind === item.kind && layer.label === item.label
    ));
    const prompt = newLayer?.kind === "提示";
    const surfaced = pending.navigation || newLayer || (prior && (after.heading !== prior.heading || after.url !== prior.url));
    const quiet = now - lastChange >= (prompt ? 100 : 280);
    const ready = elapsed >= (prompt ? 260 : surfaced ? 420 : 1200) && quiet && !after.busy;
    const timedOut = elapsed >= 4100;
    if (!ready && !timedOut) {
      timer = setTimeout(sample, 95);
      return;
    }
    const { id } = pending;
    stopWaiting();
    // The second frame follows the paint driven by the final DOM update.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (latestId === id && !document.hidden && token) {
        void tell({ type: "auto-settled", id, after: view(), timedOut: !ready });
      }
    }));
  }

  function waitFor(id, navigation, before) {
    stopWaiting();
    const started = performance.now();
    latestId = id;
    pending = { id, started, lastUrl: location.href, lastBusy: false, navigation, before };
    lastChange = started;
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: WATCHED });
    timer = setTimeout(sample, 105);
  }

  function clicked(event) {
    if (!token || !event.isTrusted || event.button !== 0 || document.hidden) return;
    const original = event.composedPath().find(node => node instanceof Element);
    if (!original) return;
    const control = original.closest(CONTROL);
    const region = original.closest("main,nav,aside,header,footer");
    const label = text(control ?? original)
      || (region?.matches("nav") ? "导航区" : "页面");
    const id = `${performance.timeOrigin}-${++serial}`;
    const before = view();
    void tell({ type: "auto-click", id, action: `点击 ${label}`, before });
    waitFor(id, false, before);
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === "recorder-arm") {
      if (token !== message.token) {
        stopWaiting();
        latestId = null;
        token = message.token;
      }
      if (message.pendingId && (!latestId || latestId === message.pendingId && !pending)) waitFor(message.pendingId, true);
      reply({ armed: true });
    } else if (message?.token && message.token === token) {
      if (message.type === "recorder-disarm") {
        stopWaiting();
        latestId = null;
        token = null;
      }
      if (message.type === "recorder-verify") reply({ current: latestId === message.id, url: location.href });
    }
    return false;
  });

  window.addEventListener("click", clicked, { capture: true, passive: true });
  window.addEventListener("pagehide", stopWaiting);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && pending) {
      clearTimeout(timer);
      timer = setTimeout(sample, 100);
    }
  });
})();
