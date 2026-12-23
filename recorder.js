(() => {
  if (globalThis.competitorCaptureRecorder) return;
  globalThis.competitorCaptureRecorder = true;

  const CONTROL = 'button,a[href],summary,label,input,select,textarea,[tabindex],[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="switch"]';
  const MENU = '[role="menu"],[role="listbox"],[popover]:popover-open,.ant-select-dropdown,.ant-dropdown-menu,.el-select-dropdown,.el-dropdown-menu,.ivu-select-dropdown,.arco-select-popup,.dropdown-menu';
  const TRIGGER = '[role="combobox"],[aria-haspopup="menu"],[aria-haspopup="listbox"],.ant-select,.el-select,.ivu-select,.arco-select';
  const SELECT_ROOT = ".ant-select,.el-select,.ivu-select,.arco-select";
  const menuIds = new WeakMap();
  let menuSerial = 0;
  const OPTION = '[role="option"],[role="menuitem"],.ant-select-item-option,.el-select-dropdown__item,.ivu-select-item,.arco-select-option';
  const LAYERS = [
    ['提示', '[role="alert"],[role="status"],[aria-live="assertive"],[data-sonner-toast]'],
    ['弹窗', 'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]'],
    ['菜单', MENU],
    ['已选', '[role="tab"][aria-selected="true"],[aria-current="page"]']
  ];
  const WATCHED = "class style hidden open aria-hidden aria-expanded aria-selected aria-current aria-busy data-state data-loading aria-label aria-valuenow".split(" ");
  const LOADING = [
    '[aria-busy="true"]', '[data-loading="true"]', '[data-state="loading"]',
    '[aria-label="加载中"]', '[aria-label="loading" i]', 'progress:not([value])',
    '[role="progressbar"]:not([aria-valuenow])', '.loading', '.loader', '.spinner', '.skeleton',
    '.loading-spinner', '.loading-dots', '.ant-spin-spinning', '.ant-spin-dot', '.ant-skeleton',
    '.el-loading-mask', '.el-loading-spinner', '.el-skeleton', '.ivu-spin', '.van-loading',
    '.arco-spin-icon', '.arco-skeleton', '.n-spin', '.v-progress-circular--indeterminate'
  ].join(",");
  const POLL_MS = 150;
  const SETTLE_MS = 750;
  // A page that never stops moving (carousels, looping demos) is photographed as it is.
  const MAX_UNSTABLE_MS = 5000;
  // Same for a loading indicator that never goes away.
  const MAX_WAIT_MS = 15000;
  const normalizeWait = value => [3000, 6000].includes(value) ? value : 0;
  let maskContacts = true;
  let minimumWait = 0;
  let token;
  let pending;
  let timer;
  let lastChange;
  let serial = 0;
  let down;
  let previousMenu;
  let pointerSequence = 0;
  const boundaries = new Map();
  let boundary;
  let previewTimer;
  function noteMutation(records) {
    if (boundary && records.some(m => !m.target.parentElement?.closest("head,script,style"))) {
      const at = Date.now();
      boundary.firstChange ??= at;
      if (boundary.clicked) boundary.afterClickChange ??= at;
    }
  }
  const boundaryObserver = new MutationObserver(noteMutation);
  function endBoundary() {
    noteMutation(boundaryObserver.takeRecords());
    if (boundary) boundary.end = Date.now();
    boundaryObserver.disconnect();
    boundary = null;
  }

  const clean = (value, limit = 82) => globalThis.competitorSnapshot.scrub((value ?? "").replace(/\s+/g, " ").trim(), maskContacts).slice(0, limit);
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

  // Where every control stood in the last saved picture. A click is marked on that picture only when the
  // control was visible in it, so scrolling, hover menus or late layout cannot put the ring in the wrong place.
  let shown;
  function remember(id) {
    const places = new Map();
    for (const node of document.querySelectorAll(`${CONTROL},${TRIGGER},${OPTION}`)) {
      const bounds = box(node);
      if (bounds) places.set(node, bounds);
      if (places.size >= 1500) break;
    }
    shown = { id, places };
  }

  function menuState(node, bounds) {
    if (!menuIds.has(node)) menuIds.set(node, ++menuSerial);
    const options = Array.from(node.querySelectorAll(OPTION + ",button,li")).filter(item => {
      const rect = box(item);
      return rect && rect.w * innerWidth > 8 && rect.h * innerHeight > 8;
    });
    const label = clean([...new Set(options.map(item => text(item)).filter(Boolean))].join(" ")) || text(node);
    // A portal can reuse the same panel for two controls, even with identical options.
    const key = [menuIds.get(node), Math.round(bounds.x * innerWidth / 8), label].join("|");
    const animating = node.getAnimations().some(animation => animation.playState === "running"
      && Number.isFinite(animation.effect?.getComputedTiming().endTime));
    const loading = node.matches(LOADING) || [...node.querySelectorAll(LOADING)].some(box);
    return { key, label, readable: Boolean(label) && !animating && !loading };
  }

  function triggerLabel(node) {
    const root = node?.closest(SELECT_ROOT);
    return text(node) || text(root?.querySelector(".ant-select-selection-placeholder,.ant-select-selection-item,[placeholder]"))
      || text(root);
  }

  function view(withSnapshot = true) {
    const layers = [];
    for (const [kind, selector] of LAYERS) {
      for (const node of document.querySelectorAll(selector)) {
        const bounds = box(node);
        if (!bounds || (kind === "提示" && !globalThis.competitorSnapshot.isMessage(node))) continue;
        // The site's side navigation is not a dropdown of this page; expanding it is not "菜单" feedback.
        if (kind === "菜单" && globalThis.competitorSnapshot.isNavigation(node)) continue;
        // Some select components expose a tiny ARIA list beside the painted options.
        if (kind === "菜单" && (bounds.w * innerWidth < 12 || bounds.h * innerHeight < 12
          || Number(getComputedStyle(node).opacity) < 0.85)) continue;
        const heading = node.querySelector("h1,h2,h3,[role=heading]");
        const menu = kind === "菜单" ? menuState(node, bounds) : null;
        const label = menu?.label || text(heading) || text(node);
        if (!label && (kind === "提示" || kind === "已选")) continue;
        layers.push({ kind, label, box: bounds, ...(menu && { key: menu.key, readable: menu.readable }) });
        if (layers.length >= 16) break;
      }
      if (layers.length >= 16) break;
    }
    const h1 = [...document.querySelectorAll("h1,[role=heading][aria-level='1']")].find(box);
    const busy = Array.from(document.querySelectorAll(LOADING)).some(node => box(node))
      || Array.prototype.some.call(document.images, img => !img.complete && box(img));
    return { url: location.href, title: clean(document.title, 160), heading: text(h1), busy, layers, ...(withSnapshot && {snapshot:globalThis.competitorSnapshot.capture(maskContacts, pending?.field || "")}) };
  }

  const tell = message => chrome.runtime.sendMessage({ ...message, token }).catch(() => {});
  const observer = new MutationObserver(mutations => {
    if (!pending) return;
    if (mutations.some(({ target }) => {
      const node = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      return node && !node.closest("style,script,head") && (node === document.body || box(node));
    })) {
      lastChange = performance.now();
      if (!pending.sending && !document.hidden) {
        clearTimeout(timer);
        timer = setTimeout(sample, 0);
      }
    }
  });

  function stopWaiting() {
    clearTimeout(timer);
    observer.disconnect();
    clearTimeout(previewTimer);
    pending = null;
  }

  function readiness(after) {
    const now = performance.now();
    if (after.url !== pending.lastUrl || after.busy !== pending.lastBusy) lastChange = now;
    pending.lastUrl = after.url;
    pending.lastBusy = after.busy;
    if (after.busy) pending.lastBusyAt = now;
    const elapsed = now - pending.started;
    const prior = pending.before;
    const newLayers = prior ? after.layers.filter(item => !prior.layers.some(
      layer => layer.kind === item.kind && layer.label === item.label && layer.key === item.key
    )) : [];
    const menu = !pending.navigation && prior && after.url === prior.url && newLayers.find(
      layer => layer.kind === "菜单" && layer.readable
    );
    if (menu) return { ready: true, menu: menu.key };
    const promptOnly = newLayers.length > 0 && newLayers.every(layer => layer.kind === "提示")
      && !after.layers.some(layer => layer.kind === "弹窗")
      && !pending.navigation && after.url === prior.url && after.heading === prior.heading && !pending.sawLoading;
    pending.sawLoading ||= after.busy;
    const quiet = now - lastChange >= (promptOnly ? 150 : SETTLE_MS);
    const ready = !after.busy && quiet && elapsed >= Math.max(minimumWait, promptOnly ? 350 : pending.expectMenu ? 6000 : 2000);
    const patience = Math.max(MAX_UNSTABLE_MS, minimumWait, pending.expectMenu ? 6000 : 0);
    return { ready, timedOut: !ready && (elapsed >= MAX_WAIT_MS
      || !after.busy && now - (pending.lastBusyAt ?? pending.started) >= patience) };
  }

  function sample() {
    if (!pending || pending.sending || document.hidden) return;
    const observed = globalThis.competitorSnapshot.visibleMessages(maskContacts);
    for (const msg of observed) {
      if (pending.messages.size < 20 && !pending.before?.snapshot?.messages?.includes(msg)) pending.messages.add(msg);
    }
    const status = readiness(view(false));
    if (!status.ready && !status.timedOut) {
      timer = setTimeout(sample, POLL_MS);
      return;
    }
    const candidate = pending;
    candidate.sending = true;
    requestAnimationFrame(() => requestAnimationFrame(async () => {
      if (pending !== candidate) return;
      candidate.sending = false;
      if (document.hidden) return;
      const after = view();
      const { ready, timedOut, menu } = readiness(after);
      if (!ready && !timedOut) {
        timer = setTimeout(sample, POLL_MS);
        return;
      }
      candidate.sending = true;
      candidate.menu = menu;
      after.observedMessages = [...candidate.messages];
      if (menu) after.openMenuKey = menu;
      const reply = await tell({ type: "auto-settled", id: candidate.id, after, timedOut, menu });
      if (pending !== candidate) return;
      if (!reply?.retry) return stopWaiting();
      candidate.sending = false;
      timer = setTimeout(sample, POLL_MS);
    }));
  }

  function waitFor(id, navigation, before, expectMenu = false) {
    stopWaiting();
    const started = performance.now();
    pending = { id, started, messages:new Set(), lastUrl: location.href, lastBusy: false, navigation, before, expectMenu, sawLoading: false, sending: false };
    lastChange = started;
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: WATCHED });
    timer = setTimeout(sample, 0);
    if (expectMenu) {
      const candidate = pending;
      const preview = () => {
        if (pending !== candidate || document.hidden) return;
        const v = view(false);
        const menu = v.layers.findLast(layer => layer.kind === "菜单");
        // Fading panels are omitted from view() until their text is legible.
        // Taking a slot for the invisible first frame starves the adjacent menu.
        const age = performance.now()-candidate.started;
        if ((!menu && age < 200) || (menu && !menu.readable && age < 280)) {
          previewTimer = setTimeout(preview, 40);
          return;
        }
        void tell({type:"auto-preview", id, url:v.url, menu:menu?.key || "", early:v.busy || Boolean(menu && !menu.readable)});
      };
      previewTimer = setTimeout(preview, 80);
    } else {
      // A spare picture taken early. It is used only when the next click arrives before the page settles.
      const candidate = pending;
      const spare = () => {
        if (pending !== candidate || document.hidden) return;
        const v = view(false);
        if (v.busy && performance.now() - candidate.started < 2000) {
          previewTimer = setTimeout(spare, POLL_MS);
          return;
        }
        void tell({ type: "auto-preview", id, url: v.url, menu: "", early: true });
      };
      previewTimer = setTimeout(spare, 600);
    }
  }

  function clicked(event) {
    if (!token || !event.isTrusted || event.button !== 0 || document.hidden) return;
    const original = event.composedPath().find(node => node instanceof Element);
    if (!original) return;
    const pointer = down && (down.node === original || down.node.contains(original) || original.contains(down.node)) ? down : null;
    noteMutation(boundaryObserver.takeRecords());
    if (boundary) boundary.clicked = Date.now();
    down = null;
    const trigger = original.closest(TRIGGER);
    const option = original.closest(OPTION);
    const control = option || trigger || original.closest(CONTROL);
    const atPoint = document.elementFromPoint(event.clientX, event.clientY) ?? original;
    const date = original.closest('.ant-picker-cell,.ant-picker-panel td,.el-date-table td,.arco-picker-date,.ivu-date-picker-cells-cell,[data-date-picker] [role=gridcell]');
    const field = original.closest('input,textarea,select,[role=combobox]') || trigger?.querySelector('input,select');
    const region = original.closest('dialog,[role=dialog],main,nav,aside,header,footer');
    const short = value => value && value.length <= 24 && value.split(/\s+/).length < 3 && !/\d{12,}/.test(value);
    const fieldName = field && clean(globalThis.competitorSnapshot.fieldLabel(field));
    const candidates = [text(option), pointer?.label, triggerLabel(trigger), text(control ?? original),
      ...Array.from(atPoint.childNodes).filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>clean(n.textContent))];
    // Names of real controls may be longer than loose page text, which is mostly record data.
    const named = value => value && value.length <= 40 && value.split(/\s+/).length < 6 && !/\d{12,}/.test(value);
    const picked = text(option);
    let label = option && picked && !/\d{12,}/.test(picked) ? picked
      : candidates.find(short) || [text(control)].find(named);
    let action;
    if (date && /\d/.test(text(date))) {
      const value = [date.title,date.getAttribute("aria-label"),text(date)].find(short);
      if (value) action = "选择日期 " + value;
    }
    if (!action && field && short(fieldName)) label = fieldName + (trigger || field.tagName === "SELECT" ? "（下拉）" : "（输入框）");
    if (!label) label = text(region?.querySelector("h1,h2,[role=heading]")) || (region?.matches("nav,aside") ? "导航区" : "页面");
    action = clean(action || "点击 " + label, option ? 60 : 44);
    const id = `${performance.timeOrigin}-${++serial}`;
    const before = pointer?.before ?? view();
    previousMenu = pending?.menu ? { id: pending.id, label: pending.menu, ended: pointer?.at ?? Date.now() } : null;
    const place = shown && [option, trigger, control].map(node => node && shown.places.get(node)).find(Boolean);
    const target = place && { ...place, on: shown.id };
    void tell({ type: "auto-click", id, action, target, pointerKey:pointer?.key, blank: !control && !candidates.some(short), before });
    waitFor(id, false, before, Boolean(trigger && !option));
    pending.field = fieldName || triggerLabel(trigger);
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === "recorder-arm") {
      maskContacts = message.maskContacts !== false;
      minimumWait = normalizeWait(message.minimumWait);
      if (token !== message.token) {
        stopWaiting();
        endBoundary();
        boundaries.clear();
        token = message.token;
      }
      if (message.frameId) remember(message.frameId);
      if (message.pendingId && pending?.id !== message.pendingId) waitFor(message.pendingId, true);
      reply({ armed: true, view: view() });
    } else if (message?.token && message.token === token) {
      if (message.type === "recorder-disarm") {
        stopWaiting();
        endBoundary();
        boundaries.clear();
        shown = null;
        token = null;
      }
      if (message.type === "preview-verify") {
        const mark = [...boundaries.values()].find(b => b.id === message.id);
        const sameDocument = !document.hidden && location.href === message.url;
        const certain = mark ? message.capturedAt < (mark.firstChange ?? mark.end ?? Infinity)
          && message.capturedAt < (mark.end ?? Infinity) : pending?.id === message.id;
        const overlaps = mark && message.startedAt < mark.down && message.capturedAt < (mark.end ?? Infinity);
        if (sameDocument && certain) remember(message.id);
        reply({current:Boolean(sameDocument && (certain || overlaps)), uncertain:!certain});
        return false;
      }
      if (message.type === "interrupt-verify") {
        const mark = boundaries.get(message.key);
        const at = message.capturedAt;
        const within = mark?.id === message.id && location.href === message.url && !document.hidden
          && at >= mark.down && at < (mark.end ?? Infinity);
        const cleanFrame = within && at < (mark.firstChange ?? Infinity);
        const pressFrame = within && mark.firstChange != null && mark.firstChange <= (mark.clicked ?? Infinity)
          && at < (mark.afterClickChange ?? Infinity);
        reply({current: Boolean(cleanFrame || pressFrame), uncertain: Boolean(!cleanFrame && pressFrame)});
        return false;
      }
      if (message.type === "recorder-verify") {
        const current = pending?.id === message.id;
        if (!current && message.menu && previousMenu?.id === message.id && previousMenu.label === message.menu
          && message.capturedAt < previousMenu.ended) {
          reply({ current: true, settled: true, url: location.href });
          return false;
        }
        const status = current && !document.hidden && readiness(view(false));
        if (current) remember(message.id);
        reply({ current, settled: Boolean((status?.ready || status?.timedOut) && (!message.menu || status.menu === message.menu)), url: location.href });
      }
    }
    return false;
  });

  window.addEventListener("pointerdown", event => {
    if (!token || !event.isTrusted || event.button !== 0 || document.hidden) return;
    const node = event.composedPath().find(item => item instanceof Element);
    endBoundary();
    down = node ? { node, at: Date.now(), label: triggerLabel(node.closest(TRIGGER)), before: view() } : null;
    if (pending && down) {
      remember(pending.id);
      down.key = ++pointerSequence;
      boundary = {id:pending.id, down:down.at};
      boundaries.set(down.key, boundary);
      if (boundaries.size > 16) boundaries.delete(boundaries.keys().next().value);
      boundaryObserver.observe(document.documentElement,{subtree:true, childList:true, characterData:true,
        attributes:true, attributeFilter:WATCHED});
      void tell({type:"auto-interrupt",id:pending.id,key:down.key,url:location.href,menu:down.before.layers.findLast(l => l.kind === "菜单")?.key || ""});
    }
  }, { capture: true, passive: true });
  window.addEventListener("click", clicked, { capture: true, passive: true });
  window.addEventListener("pagehide", () => { stopWaiting(); endBoundary(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) endBoundary(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.maskContacts) maskContacts = changes.maskContacts.newValue !== false;
    if (area === "local" && changes.captureMinimumWait) minimumWait = normalizeWait(changes.captureMinimumWait.newValue);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && pending) {
      clearTimeout(timer);
      timer = setTimeout(sample, 100);
    }
  });
})();
