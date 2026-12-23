// Runs in the isolated world of the page explicitly chosen from the side panel.
// Needs component-rules.js and snapshot.js (competitorSnapshot.fieldLabel) injected first.
(() => {
  globalThis.stopResearchPicker?.();
  const R = globalThis.researchRules;
  // The element that draws the frame of a closed select.
  const FRAME = ".ant-select-selector,.ant-select-selection,.el-select__wrapper,.el-input__wrapper,.ivu-select-selection,.t-input";
  // Same for inputs: the bare <input> inside usually has neither border nor background.
  const INPUT_FRAME = ".ant-input-affix-wrapper,.ant-input-number,.el-input__wrapper,.t-input,.arco-input-inner-wrapper";
  const MENU = ".ant-select-dropdown,.el-select-dropdown,.ivu-select-dropdown,.t-select__dropdown,[role=listbox]";
  const ITEM = ".ant-select-item-option,.ant-select-dropdown-menu-item,.el-select-dropdown__item,.ivu-select-item,.t-select-option,[role=option],li";
  const ACTIVE = ".ant-select-item-option-active,.ant-select-dropdown-menu-item-active,.el-select-dropdown__item.hover,.el-select-dropdown__item.is-hovering,.ivu-select-item-focus,.t-select-option__hover";
  const SELECTED = ".ant-select-item-option-selected,.ant-select-dropdown-menu-item-selected,.el-select-dropdown__item.selected,.el-select-dropdown__item.is-selected,.ivu-select-item-selected,.t-select-option.t-is-selected,[aria-selected=true]";
  const DISABLED = ".ant-select-item-option-disabled,.ant-select-dropdown-menu-item-disabled,.el-select-dropdown__item.is-disabled,.ivu-select-item-disabled,.t-select-option.t-is-disabled,[aria-disabled=true]";
  const PLACEHOLDER = ".ant-select-selection-placeholder,.ant-select-placeholder,.el-select__placeholder.is-transparent,.ivu-select-placeholder";
  const SELECT = ".ant-select,.el-select,.ivu-select,.t-select,select";
  const KINDS = [
    ["pagination", ".ant-pagination,.el-pagination,.ivu-page"],
    ["tabs", ".ant-tabs-nav,.el-tabs__header,.ivu-tabs-bar,[role=tablist]"],
    ["table", ".ant-table-wrapper,.el-table,.ivu-table-wrapper,table"],
    ["modal", ".ant-modal-content,.el-dialog,.ivu-modal-content,[role=dialog],[aria-modal=true]"],
    ["tag", ".ant-tag,.el-tag,.ivu-tag"],
    ["button", ".ant-btn,.el-button,.ivu-btn,button,[role=button],input[type=button],input[type=submit]"],
    ["input", ".ant-input-affix-wrapper,.ant-input-number,.ant-input,.el-input,.ivu-input-wrapper,textarea,input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=hidden])"]
  ];
  const KIND_NAMES = { select: "下拉框", button: "按钮", input: "输入框", tag: "标签", table: "表格", pagination: "分页", tabs: "页签", modal: "弹窗", block: "通用块" };
  const ABSORB = { pagination: ["button", "input"], tabs: ["button"], table: [] };

  // ---- Toolbar -------------------------------------------------------------
  const bar = document.createElement("div");
  bar.style.cssText = "all:initial;position:fixed;right:16px;top:16px;z-index:2147483647";
  const shadow = bar.attachShadow({ mode: "closed" });
  const panel = document.createElement("div");
  panel.style.cssText = "display:flex;align-items:center;gap:10px;max-width:520px;background:#16211c;color:white;font:15px system-ui;padding:8px 8px 8px 20px;border-radius:28px;box-shadow:0 6px 28px #0004";
  const note = document.createElement("span");
  note.style.cssText = "flex:1;min-width:0";
  const save = document.createElement("button");
  save.textContent = "收进组件库";
  save.disabled = true;
  const cancel = document.createElement("button");
  cancel.textContent = "取消";
  for (const button of [save, cancel]) {
    button.type = "button";
    button.style.cssText = "min-height:40px;padding:0 16px;border-radius:20px;border:0;font:inherit;font-weight:600;cursor:pointer;flex:none;background:"+(button===save?"#fff;color:#16211c":"transparent;color:#fff");
  }
  panel.append(note, save, cancel);
  shadow.append(panel);
  const glass = document.createElement("div");
  glass.style.cssText = "all:initial;position:fixed;z-index:2147483646;pointer-events:none;outline:2px solid #d9431f;background:rgba(217,67,31,.08);display:none";
  const tagEl = document.createElement("span");
  tagEl.style.cssText = "all:initial;position:absolute;left:0;top:-22px;background:#d9431f;color:#fff;font:12px system-ui;padding:2px 8px;border-radius:6px;white-space:nowrap";
  glass.append(tagEl);
  document.documentElement.append(bar, glass);
  const ours = e => e.composedPath().some(n => n === bar || n === glass);

  const controller = new AbortController();
  const signal = controller.signal;
  let picked = null, timer, stable = "", since = 0, saving = false, hoverSnap = null, blockUntilClick = false, failure = "";
  const idle = "点一下你想要的按钮或输入框，下拉框直接点开";
  note.textContent = idle;

  // ---- Helpers -------------------------------------------------------------
  const visible = el => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const words = el => (el?.innerText || el?.textContent || "").trim().replace(/\s+/g, " ");
  const mask = text => String(text).replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[邮箱]").replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[手机号]");
  const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // Wait for CSS transitions (Ant Design fades backgrounds over 0.3s) so a state is read at its final value.
  const longest = el => {
    const cs = getComputedStyle(el);
    const secs = list => list.split(",").map(v => parseFloat(v) * (v.trim().endsWith("ms") ? 0.001 : 1) || 0);
    const d = secs(cs.transitionDuration), dl = secs(cs.transitionDelay);
    return Math.min(750, 1000 * Math.max(0, ...d.map((v, i) => v + (dl[i % dl.length] || 0))));
  };
  const settle = async el => {
    const ms = longest(el);
    await frames();
    if (ms) await wait(ms + 50);
  };
  const selectorOf = el => {
    if (!el?.tagName) return "";
    const classes = [...el.classList].filter(c => !/\d{3,}|^css-|^_|^sc-|^jsx-/.test(c)).slice(0, 3);
    return el.tagName.toLowerCase() + classes.map(c => "." + CSS.escape(c)).join("");
  };
  const box4 = (a, b, c, d) => a === c && b === d ? (a === b ? `${a}` : `${a} ${b}`) : `${a} ${b} ${c} ${d}`;
  const pxBox = (cs, side) => box4(...["Top", "Right", "Bottom", "Left"].map(s => (Math.round(parseFloat(cs[side + s]) * 100) / 100 || 0) + "px"));
  const leaf = (value, evidence) => value === undefined || value === null || value === "" ? undefined : { value, source: "measured", evidence };

  // Element Plus and others draw a 1px border as an inset ring of box-shadow.
  const RING = /^((?:rgba?|oklch|oklab|lab|lch|color|hsla?)\([^()]*\)) 0px 0px 0px (\d+(?:\.\d+)?)px inset$/;
  const ringOf = cs => parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0 ? null : RING.exec(cs.boxShadow);
  const READERS = {
    background: cs => cs.backgroundColor,
    color: cs => cs.color,
    border: cs => parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0 ? (parseFloat(cs.borderTopWidth) > 0 ? cs.borderTopColor : cs.borderBottomColor) : ringOf(cs)?.[1],
    borderWidth: cs => parseFloat(ringOf(cs)?.[2] ?? cs.borderTopWidth),
    radius: cs => parseFloat(cs.borderTopLeftRadius),
    shadow: cs => ringOf(cs) ? "none" : cs.boxShadow,
    padding: cs => pxBox(cs, "padding"),
    fontSize: cs => parseFloat(cs.fontSize),
    lineHeight: cs => cs.lineHeight === "normal" ? undefined : parseFloat(cs.lineHeight),
    fontWeight: cs => cs.fontWeight,
    fontFamily: cs => cs.fontFamily,
    maxHeight: cs => cs.maxHeight === "none" ? undefined : parseFloat(cs.maxHeight),
    gap: cs => cs.columnGap === "normal" ? undefined : parseFloat(cs.columnGap)
  };
  // Same, with a running transition cut short, so the value is the one it was heading for.
  function readFinal(el, props, note) {
    const had = el.hasAttribute("style"), transition = [el.style.getPropertyValue("transition"), el.style.getPropertyPriority("transition")];
    el.style.setProperty("transition", "none", "important");
    const out = read(el, props, note);
    restoreTransition(el, transition, had);
    return out;
  }
  // Read props from one element; every value is tagged as measured with the element as evidence.
  function read(el, props, note = "") {
    if (!el) return {};
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const evidence = selectorOf(el) + (note ? " · " + note : "");
    const out = {};
    for (const prop of props) {
      let value;
      if (prop === "height") value = Math.round(rect.height * 100) / 100;
      else if (prop === "width") value = Math.round(rect.width * 100) / 100;
      else if (prop === "placeholder") value = placeholderColor(el);
      else value = READERS[prop]?.(cs);
      const l = leaf(value, evidence);
      if (l) out[prop] = l;
      if (l && prop === "border" && ringOf(cs)) { l.ring = true; l.evidence += " · 用内阴影画的边框"; }
    }
    return out;
  }
  function placeholderColor(el) {
    const ph = el.querySelector?.(PLACEHOLDER);
    if (ph) return getComputedStyle(ph).color;
    const input = el.matches?.("input,textarea") ? el : el.querySelector?.("input,textarea");
    return input ? getComputedStyle(input, "::placeholder").color : undefined;
  }

  // Values of :hover / :focus / :disabled without touching the control: the page's own rules that mention the
  // state are copied next to themselves with the pseudo class swapped for a marker attribute, the marker is set for
  // one synchronous read, and everything is removed again. The browser does the cascade, so shorthands, variables,
  // specificity, layers and nesting all count exactly as they do on the page.
  let stateRuleCache;
  const splitSelectors = text => {
    const out = []; let depth = 0, cur = "";
    for (const ch of text) {
      if (ch === "(") depth++; else if (ch === ")") depth--;
      if (ch === "," && !depth) { out.push(cur); cur = ""; } else cur += ch;
    }
    return out.concat(cur);
  };
  function stateRules() {
    if (stateRuleCache) return stateRuleCache;
    stateRuleCache = [];
    const walk = parent => {
      for (const rule of parent.cssRules) {
        if (rule.selectorText) {
          if (/(?<!\\):(hover|focus|focus-visible|focus-within)(?![\w-])/.test(rule.cssText)) stateRuleCache.push({ rule, parent });
        } else if (rule.styleSheet) { try { walk(rule.styleSheet); } catch { /* cross-origin import */ } }
        else if (rule.cssRules && !/keyframes/i.test(rule.constructor.name)) {
          if (rule.media && !matchMedia(rule.media.mediaText).matches) continue;
          walk(rule);
        }
      }
    };
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
      if (sheet.disabled || (sheet.media?.mediaText && !matchMedia(sheet.media.mediaText).matches)) continue;
      try { walk(sheet); } catch { /* cross-origin sheet */ }
    }
    return stateRuleCache;
  }
  const DECLARED = { background: /(?:^|[;{\s])background(?:-color)?\s*:/, color: /(?:^|[;{\s])color\s*:/,
    border: /(?:^|[;{\s])border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?\s*:/, shadow: /(?:^|[;{\s])box-shadow\s*:/ };
  const MARK = "data-research-state";
  function ruleState(el, pseudo, props) {
    const out = {};
    if (!el) return out;
    // A control that is really disabled for one read: no event fires and the value is restored at once.
    if (pseudo === "disabled") {
      if (!("disabled" in el) || el.disabled) return out;
      const transition = [el.style.getPropertyValue("transition"), el.style.getPropertyPriority("transition")], had = el.hasAttribute("style");
      el.style.setProperty("transition", "none", "important");
      const before = read(el, props);
      let after;
      try { el.disabled = true; after = read(el, props, "临时禁用后读取"); } finally {
        el.disabled = false;
        void getComputedStyle(el).color;
        restoreTransition(el, transition, had);
      }
      return props.some(p => before[p]?.value !== after[p]?.value) ? after : out;
    }
    const swap = new RegExp("(?<!\\\\):" + pseudo + "(?![\\w-])", "g");
    // :hover and :focus-within hold for the ancestors too; :focus only for the element itself.
    const marked = [];
    for (let n = el; n && n !== document.documentElement; n = pseudo === "focus" ? null : n.parentElement) marked.push(n);
    const transition = [el.style.getPropertyValue("transition"), el.style.getPropertyPriority("transition")], had = el.hasAttribute("style");
    el.style.setProperty("transition", "none", "important");
    void getComputedStyle(el).color;
    const added = [];
    try {
      for (const n of marked) n.setAttribute(MARK, "");
      for (const { rule, parent } of stateRules()) {
        const text = rule.cssText;
        if (!text.match(swap)) continue;
        const selector = rule.selectorText.replace(swap, "[" + MARK + "]");
        let hit = false;
        try { hit = selector !== rule.selectorText && el.matches(selector) || rule.cssRules?.length > 0 && Boolean(el.closest(selector)); } catch { hit = false; }
        if (!hit) continue;
        const index = [...parent.cssRules].indexOf(rule);
        if (index < 0) continue;
        try {
          parent.insertRule(text.replace(swap, "[" + MARK + "]"), index + 1);
          const part = splitSelectors(rule.selectorText).find(p => p.match(swap) && el.matches(p.replace(swap, "[" + MARK + "]"))) || rule.selectorText;
          added.push({ parent, copy: parent.cssRules[index + 1], text, part: part.trim().slice(0, 140) });
        } catch { /* rule cannot be copied */ }
      }
      const wanted = props.filter(p => added.some(a => DECLARED[p]?.test(a.text)));
      // Shadow-drawn borders: a rule that sets box-shadow sets the border colour as well.
      if (props.includes("border") && !wanted.includes("border") && read(el, ["border"]).border?.ring && added.some(a => DECLARED.shadow.test(a.text))) wanted.push("border");
      Object.assign(out, read(el, wanted));
      // Take the copies away one by one: the one whose removal changes a value is the rule that set it.
      const open = new Set(wanted.filter(p => out[p]));
      for (const item of added) {
        const at = [...item.parent.cssRules].indexOf(item.copy);
        if (at >= 0) item.parent.deleteRule(at);
        item.gone = true;
        if (!open.size) continue;
        const now = read(el, [...open]);
        for (const p of [...open]) if (now[p]?.value !== out[p].value) { out[p].evidence = "样式规则 " + item.part; open.delete(p); }
      }
      for (const p of open) out[p].evidence = "样式规则 " + (added.findLast(a => DECLARED[p]?.test(a.text))?.part || added.at(-1).part);
    } finally {
      for (const item of added) if (!item.gone) { const at = [...item.parent.cssRules].indexOf(item.copy); if (at >= 0) item.parent.deleteRule(at); }
      for (const n of marked) n.removeAttribute(MARK);
      void getComputedStyle(el).color;
      restoreTransition(el, transition, had);
    }
    return out;
  }
  function restoreTransition(el, [value, priority], had) {
    if (value) el.style.setProperty("transition", value, priority); else el.style.removeProperty("transition");
    if (!had && !el.getAttribute("style")) el.removeAttribute("style");
  }
  const merge = (...objects) => Object.assign({}, ...objects.filter(Boolean));
  const baseClasses = el => [...el.classList].filter(c => !/-(active|selected|focused|open|disabled|hover|checked|loading)$|^is-|\d{3,}|^css-/.test(c));
  function peer(el, extra, avoid = "") {
    const classes = baseClasses(el).slice(0, 3);
    const base = classes.length ? classes.map(c => "." + CSS.escape(c)).join("") : el.tagName.toLowerCase();
    // Prefix every branch of the extra selector list, so ".a,.b" does not match unrelated elements.
    const selector = splitSelectors(extra).map(part => base + part.trim()).join(",");
    try { return [...document.querySelectorAll(selector)].find(x => x !== el && visible(x) && !(avoid && x.matches(avoid))); } catch { return null; }
  }

  // Normal-state snapshot taken when the picker starts, before the pointer touches any control.
  const normalSnap = new WeakMap();
  let snapped = 0;
  const SNAP_PROPS = ["border", "shadow", "background", "color"];
  for (const el of document.querySelectorAll(".ant-select-selector,.ant-input,.ant-input-affix-wrapper,.ant-btn,.el-input__wrapper,.el-select__wrapper,.t-input,.el-input__inner,.el-button,input,textarea,button")) {
    if (snapped > 600) break;
    if (visible(el) && ++snapped) normalSnap.set(el, read(el, SNAP_PROPS, "点选前的常态"));
  }

  // Hover as really seen: kept once the pointer has rested on a control longer than its transition.
  const settledHover = new WeakMap();
  const pickProps = (from, props) => Object.fromEntries(props.filter(p => from[p]).map(p => [p, from[p]]));
  let resting = null;
  function rest(hit) {
    const el = hit && ["button", "input", "tag", "select"].includes(hit.kind) ? hit.kind === "select" ? hit.el.querySelector(FRAME) || hit.el : hit.el : null;
    if (el !== resting?.el) resting = el && { el, since: performance.now(), wait: longest(el) + 80 };
  }
  // Read at once (the transition is cut short), then again after the rest: some libraries add a hover class by script.
  function readRest(now = false) {
    if (!resting || (now ? settledHover.has(resting.el) : performance.now() - resting.since < resting.wait)) return;
    const { el } = resting;
    if (el.isConnected && el.matches(":hover") && !el.matches(":active,:focus,:focus-within,.ant-select-open,.is-focused,.is-focus") && !el.closest(".ant-select-open"))
      settledHover.set(el, readFinal(el, SNAP_PROPS, "鼠标停在上面时"));
  }

  // ---- Classification ------------------------------------------------------
  function classify(target) {
    if (!(target instanceof Element)) return null;
    if (target.closest(MENU)) return null;
    const select = target.closest(SELECT) || target.closest("[role=combobox],[aria-haspopup=listbox]");
    const found = KINDS.map(([kind, sel]) => ({ kind, el: target.closest(sel) })).filter(x => x.el);
    if (select) found.push({ kind: "select", el: select });
    if (!found.length) return { kind: "block", el: target };
    found.sort((a, b) => a.el === b.el ? 0 : a.el.contains(b.el) ? 1 : -1);
    let pick = found[0];
    for (const f of found.slice(1)) if (f.el.contains(pick.el) && (ABSORB[f.kind]?.includes(pick.kind) || f.kind === "select")) pick = f;
    if (pick.kind === "input" && select && select.contains(pick.el)) pick = { kind: "select", el: select };
    if (pick.kind === "input") pick.el = pick.el.closest(INPUT_FRAME) || pick.el.querySelector(INPUT_FRAME) || pick.el;
    if (pick.kind === "modal") pick.el = pick.el.querySelector(".ant-modal-content") || pick.el.closest(".ant-modal-content") || pick.el;
    if (pick.kind === "tabs") pick.el = pick.el.closest(".ant-tabs,.el-tabs,.ivu-tabs") || pick.el;
    return pick;
  }

  function showGlass(hit) {
    if (!hit || saving) { glass.style.display = "none"; return; }
    const r = hit.el.getBoundingClientRect();
    Object.assign(glass.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    tagEl.textContent = KIND_NAMES[hit.kind] + " · " + selectorOf(hit.el);
    tagEl.style.top = r.top < 24 ? (r.height + 2) + "px" : "-22px";
  }

  // ---- Select dropdown -------------------------------------------------------
  function findMenu(control) {
    const input = control.matches("[role=combobox]") ? control : control.querySelector("[role=combobox],input");
    const ids = [input, control].filter(Boolean).flatMap(n => [n.getAttribute("aria-controls"), n.getAttribute("aria-owns")]).filter(Boolean);
    const linked = ids.map(id => document.getElementById(id)).find(Boolean);
    let menu = linked?.closest(".ant-select-dropdown,.el-select-dropdown,.ivu-select-dropdown,.t-select__dropdown") || linked;
    if (!visible(menu)) {
      const rect = control.getBoundingClientRect();
      menu = [...document.querySelectorAll(MENU)].filter(visible).find(el => {
        const r = el.getBoundingClientRect();
        return r.right >= rect.left && r.left < rect.right && Math.min(Math.abs(r.top - rect.bottom), Math.abs(r.bottom - rect.top)) <= 48;
      });
    }
    return { input, menu: visible(menu) ? menu : null };
  }
  const menuItems = menu => [...menu.querySelectorAll(ITEM)].filter(el => visible(el) && !el.parentElement.closest("[role=option],.ant-select-item-option,.ant-select-dropdown-menu-item"));
  const rawText = el => words(el) || el.getAttribute("aria-label") || el.title || "";
  const itemText = el => mask(rawText(el));
  const scroller = menu => menu.querySelector(".rc-virtual-list-holder") ||
    [menu, ...menu.querySelectorAll("*")].find(el => el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY));

  function labelFor(control, input) {
    const raw = globalThis.competitorSnapshot?.fieldLabel?.(input || control) || words(control.labels?.[0]) ||
      words(control.closest(".ant-form-item,.ant-legacy-form-item,.el-form-item,.ivu-form-item")?.querySelector("label")) ||
      input?.getAttribute?.("aria-label") || control.getAttribute("aria-label") || input?.placeholder || "";
    return mask(String(raw).replace(/^[*\s]+|[：:\s]+$/g, "")).slice(0, 100);
  }
  function clip(rects) {
    const left = Math.max(0, Math.min(...rects.map(r => r.left))), top = Math.max(0, Math.min(...rects.map(r => r.top)));
    const right = Math.min(innerWidth, Math.max(...rects.map(r => r.right))), bottom = Math.min(innerHeight, Math.max(...rects.map(r => r.bottom)));
    if (left >= right || top >= bottom) return null;
    return [left / innerWidth, top / innerHeight, right / innerWidth, bottom / innerHeight];
  }

  // Light, synchronous view used for the live status line and to verify the screenshot.
  function inspectSelect(control) {
    if (!visible(control)) return null;
    const native = control.matches("select");
    const { input, menu } = native ? {} : findMenu(control);
    if (!native && !menu) return null;
    const items = native ? [...control.options] : menuItems(menu);
    const options = items.map(native ? (o => mask(o.textContent.trim())) : itemText).filter(Boolean);
    if (!options.length) return null;
    const box = control.querySelector(FRAME) || control;
    const bounds = clip([box.getBoundingClientRect(), (native ? box : menu).getBoundingClientRect()]);
    if (!bounds) return null;
    return { kind: "select", label: labelFor(control, input) || "下拉选择", options, bounds, control, box, menu, input, native, items };
  }

  async function collectAllOptions(view) {
    const visibleTexts = view.options.slice();
    const visibleSelected = (view.native ? view.items.filter(o => o.selected).map(o => mask(o.textContent.trim())) : view.items.filter(el => el.matches(SELECTED)).map(itemText))[0] || "";
    const visibleDisabled = view.native ? view.items.filter(o => o.disabled).map(o => mask(o.textContent.trim())) : view.items.filter(el => el.matches(DISABLED)).map(itemText);
    if (view.native) return { options: visibleTexts, disabled: visibleDisabled, selected: visibleSelected, scrolled: false, virtual: false };
    const holder = scroller(view.menu);
    const virtual = Boolean(view.menu.querySelector(".rc-virtual-list"));
    if (!holder) return { options: visibleTexts, disabled: visibleDisabled, selected: visibleSelected, scrolled: false, virtual };
    const start = holder.scrollTop;
    const seen = [];
    holder.scrollTop = 0;
    holder.dispatchEvent(new Event("scroll"));
    await frames(); await wait(30);
    // De-duplicate on the original text and mask afterwards, so options differing only by a phone number stay separate.
    const disabled = new Set();
    let selected = "";
    const gather = () => {
      const items = menuItems(view.menu);
      for (const el of items) {
        if (el.matches(DISABLED)) disabled.add(rawText(el));
        // Virtual lists reuse nodes while scrolling: note the selected text as it is rendered.
        if (!selected && el.matches(SELECTED)) selected = rawText(el);
      }
      R.mergeOptions(seen, items.map(rawText).filter(Boolean));
    };
    for (let i = 0; i < 600; i++) {
      gather();
      if (holder.scrollTop + holder.clientHeight >= holder.scrollHeight - 1) break;
      holder.scrollTop += Math.max(16, Math.floor(holder.clientHeight * 0.7));
      holder.dispatchEvent(new Event("scroll"));
      await frames(); await wait(30);
    }
    gather();
    holder.scrollTop = start;
    holder.dispatchEvent(new Event("scroll"));
    await frames(); await wait(40);
    return { options: seen.slice(0, 1000).map(mask), disabled: [...disabled].map(mask), selected: selected ? mask(selected) : "", scrolled: true, virtual };
  }

  function hoverEvents(el) {
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window };
    for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) {
      el.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init));
    }
  }

  // The painted panel: Element Plus and TDesign put background and shadow on a wrapper around the list.
  function surface(menu) {
    const r = menu.getBoundingClientRect();
    for (let el = menu, i = 0; el && el !== document.body && i < 5; el = el.parentElement, i++) {
      const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (Math.abs(b.width - r.width) > 24 || b.height - r.height > 160) break;
      if ((R.parseColor(cs.backgroundColor)?.a ?? 1) > 0 || cs.boxShadow !== "none") return el;
    }
    const inner = [...menu.querySelectorAll("*")].slice(0, 6).find(el => getComputedStyle(el).boxShadow !== "none");
    return inner || menu;
  }

  async function selectTokens(view) {
    const { control, box, menu, native } = view;
    const parts = { trigger: {}, panel: {}, option: {} };
    const triggerProps = ["height", "width", "radius", "fontSize", "padding", "background", "color", "fontFamily", "borderWidth"];
    const open = native ? false : true;
    parts.trigger.normal = read(box, triggerProps, open ? "展开时读取的尺寸" : "");
    const placeholderEl = control.querySelector(PLACEHOLDER);
    const p = placeholderEl ? read(placeholderEl, ["color"], "占位文字").color : leaf(placeholderColor(box), selectorOf(box) + " ::placeholder");
    if (p) parts.trigger.normal.placeholder = p;
    const arrow = control.querySelector(".ant-select-arrow,.el-select__caret,.ivu-select-arrow,.t-fake-arrow");
    if (arrow) parts.trigger.normal.arrow = read(arrow, ["color"], "箭头").color;
    // Normal border/shadow: snapshot from before the click, else another idle select on the page, else a stylesheet-free fallback.
    const snap = normalSnap.get(box);
    const idlePeer = control.matches(".el-select,.t-select") ? [...document.querySelectorAll(control.matches(".el-select") ? ".el-select" : ".t-select")].find(x => x !== control && visible(x) && !x.querySelector(".is-focused,.is-focus,.is-disabled,.t-is-focused,.t-is-disabled")) : control.classList.contains("ant-select") ? [...document.querySelectorAll(".ant-select:not(.ant-select-focused):not(.ant-select-disabled):not(.ant-select-open)")].find(x => x !== control && visible(x)) : null;
    const idleBox = idlePeer?.querySelector(FRAME);
    const normalState = snap ? { border: snap.border, shadow: snap.shadow } : idleBox ? read(idleBox, ["border", "shadow"], "页面上另一个未聚焦的下拉框") : {};
    Object.assign(parts.trigger.normal, Object.fromEntries(Object.entries(normalState).filter(([, v]) => v)));
    parts.trigger.hover = hoverSnap?.box === box ? { border: hoverSnap.border, shadow: hoverSnap.shadow }
      : settledHover.get(box) ? pickProps(settledHover.get(box), ["border", "shadow"]) : ruleState(box, "hover", ["border", "shadow"]);
    if (open) {
      parts.trigger.focus = read(box, ["border", "shadow"], "展开时（聚焦）");
      // Ant Design greys the shown value while the panel is open.
      const shown = control.querySelector(".ant-select-selection-item");
      if (shown) parts.trigger.active = read(shown, ["color"], "展开时显示的已选值");
    }
    const disabledPeer = document.querySelector(".ant-select-disabled .ant-select-selector,.el-select .is-disabled .el-input__wrapper,.el-select__wrapper.is-disabled,.t-select .t-is-disabled,select:disabled");
    if (disabledPeer) parts.trigger.disabled = read(disabledPeer, ["background", "color", "border"], "页面上的禁用下拉框");
    if (native) return { parts, accent: R.pickAccent(accentCandidates(null, parts)) };

    // Panel
    const face = surface(menu);
    parts.panel.normal = read(face, ["background", "radius", "shadow", "padding", "width", "border", "borderWidth"], "下拉面板");
    if (/^0px$/.test(parts.panel.normal.padding.value)) {
      // The space above and below the options often belongs to the list inside the panel.
      const list = menuItems(menu)[0]?.parentElement;
      if (list && list !== face && face.contains(list)) parts.panel.normal.padding = read(list, ["padding"], "选项列表").padding;
    }
    const holder = scroller(menu) || menu.querySelector(".rc-virtual-list-holder");
    const maxHeight = holder ? read(holder, ["maxHeight"], "滚动区").maxHeight : read(menu, ["maxHeight"]).maxHeight;
    if (maxHeight) parts.panel.normal.maxHeight = maxHeight;
    const a = box.getBoundingClientRect(), b = face.getBoundingClientRect();
    parts.panel.normal.offset = leaf(Math.round((b.top >= a.bottom ? b.top - a.bottom : a.top - b.bottom) * 100) / 100, "面板与触发框的距离");

    // Options
    const items = menuItems(menu);
    const plain = items.find(el => !el.matches(ACTIVE) && !el.matches(SELECTED) && !el.matches(DISABLED)) || items.find(el => !el.matches(SELECTED) && !el.matches(DISABLED)) || items[0];
    const optionProps = ["height", "padding", "fontSize", "lineHeight", "color", "background", "fontWeight"];
    parts.option.normal = read(plain, optionProps, plain?.matches(ACTIVE) ? "当前激活项（无更好的常态项）" : "常态选项");
    if (plain?.matches(ACTIVE)) delete parts.option.normal.background;
    const selected = items.find(el => el.matches(SELECTED));
    if (selected) parts.option.selected = read(selected, ["background", "color", "fontWeight"], "选中项");
    const disabled = items.find(el => el.matches(DISABLED));
    if (disabled) parts.option.disabled = read(disabled, ["color", "background"], "禁用项");
    let active = items.find(el => el.matches(ACTIVE) && !el.matches(SELECTED));
    if (active) parts.option.hover = read(active, ["background", "color"], "带悬停状态类的选项");
    else {
      // No ready-made hover state: move the (synthetic) pointer over a plain option, read it, then move back.
      const previous = items.find(el => el.matches(ACTIVE));
      const target = items.find(el => !el.matches(SELECTED) && !el.matches(DISABLED));
      if (target) {
        hoverEvents(target);
        await settle(target);
        if (target.matches(ACTIVE)) parts.option.hover = read(target, ["background", "color"], "模拟鼠标移入后读取");
        else {
          const fromRules = ruleState(target, "hover", ["background", "color"]);
          if (Object.keys(fromRules).length) parts.option.hover = fromRules;
        }
        if (previous) { hoverEvents(previous); await settle(previous); }
      }
    }
    const check = selected?.querySelector(".ant-select-item-option-state,.anticon-check");
    return { parts, accent: R.pickAccent(accentCandidates(view, parts)), check: Boolean(check && visible(check)) };
  }

  const primaryButton = () => R.primaryButton(document, visible, selectorOf);
  // A3 order (selected option text, focused border, primary button) lives in component-rules.js so it is unit-tested.
  const accentCandidates = (view, parts) => [...R.accentCandidates(parts, primaryButton()), R.themeColor(document)];

  // ---- Other kinds ----------------------------------------------------------
  const BOX = ["height", "width", "padding", "radius", "background", "color", "border", "borderWidth", "shadow", "fontSize", "lineHeight", "fontWeight", "fontFamily"];
  function statesFor(el, { disabledExtra, disabledSelector, focusClass } = {}) {
    const states = {};
    const snap = normalSnap.get(el);
    // The pointer has just been over the element: prefer the snapshot taken before any interaction.
    states.normal = merge(read(el, BOX), snap);
    const hover = settledHover.get(el) || ruleState(el, "hover", ["background", "color", "border", "shadow"]);
    if (Object.keys(hover).length) states.hover = hover;
    const focus = merge(ruleState(el, "focus", ["border", "shadow", "background"]), ruleState(el, "focus-within", ["border", "shadow"]));
    if (Object.keys(focus).length) states.focus = focus;
    if (focusClass) {
      const focused = document.querySelector(focusClass);
      if (focused) states.focus = merge(states.focus, read(focused, ["border", "shadow"], "页面上的聚焦实例"));
    }
    const firstOf = list => splitSelectors(list).map(sel => [...document.querySelectorAll(sel)].find(visible)).find(Boolean);
    const dis = (disabledSelector && firstOf(disabledSelector)) || (disabledExtra && peer(el, disabledExtra));
    if (dis && visible(dis)) states.disabled = read(dis, ["background", "color", "border"], "页面上的禁用实例");
    else {
      const ruleDis = ruleState(el, "disabled", ["background", "color", "border"]);
      if (Object.keys(ruleDis).length) states.disabled = ruleDis;
    }
    return states;
  }
  const variantOf = el => {
    const c = el.className?.toString?.() || "";
    if (/ant-btn-primary|el-button--primary|ivu-btn-primary/.test(c)) return "primary";
    if (/ant-btn-text|el-button--text|is-text|ivu-btn-text/.test(c)) return "text";
    if (/ant-btn-link|is-link/.test(c)) return "link";
    if (/ant-btn-dashed/.test(c)) return "dashed";
    return "default";
  };
  const VARIANT_NAMES = { primary: "主按钮", text: "文字按钮", link: "链接按钮", dashed: "虚线按钮", default: "普通按钮" };

  function inspectOther(hit) {
    const { kind, el } = hit;
    if (!el.isConnected || !visible(el)) return null;
    const bounds = clip([el.getBoundingClientRect()]);
    if (!bounds) return null;
    let label = "", texts = [], variant;
    if (kind === "button") { variant = variantOf(el); label = VARIANT_NAMES[variant] + (words(el) ? " · " + words(el) : ""); texts = [words(el)]; }
    else if (kind === "input") { const input = el.matches("input,textarea") ? el : el.querySelector("input,textarea"); label = labelFor(el, input) || input?.placeholder || "输入框"; }
    else if (kind === "tag") { label = "标签 · " + words(el); texts = [...(el.parentElement?.querySelectorAll(".ant-tag,.el-tag,.ivu-tag") || [el])].map(words).slice(0, 20); }
    else if (kind === "table") { texts = [...el.querySelectorAll("thead th")].map(words).filter(Boolean); label = "表格 · " + texts.length + " 列"; }
    else if (kind === "tabs") { texts = [...el.querySelectorAll(".ant-tabs-tab,.el-tabs__item,.ivu-tabs-tab,[role=tab]")].map(words).filter(Boolean); label = "页签 · " + (texts[0] || ""); }
    else if (kind === "pagination") { label = "分页"; texts = [words(el.querySelector(".ant-pagination-total-text,.el-pagination__total"))].filter(Boolean); }
    else if (kind === "modal") { label = "弹窗 · " + (words(el.querySelector(".ant-modal-title,.el-dialog__title,.ivu-modal-header-inner,[role=heading],h1,h2,h3")) || ""); }
    else label = selectorOf(el) + (words(el) ? " · " + words(el).slice(0, 30) : "");
    return { kind, el, label: mask(label).slice(0, 100), texts: texts.filter(Boolean).map(t => mask(t).slice(0, 120)), bounds, variant };
  }

  function otherTokens(view) {
    const { kind, el } = view;
    const parts = {};
    if (kind === "button") parts.root = statesFor(el, { disabledExtra: "[disabled],.is-disabled", disabledSelector: null });
    else if (kind === "tag") {
      parts.root = statesFor(el, { disabledExtra: ".ant-tag-disabled,.is-disabled" });
      const checked = el.matches(".ant-tag-checkable-checked") ? el : el.matches(".ant-tag-checkable") ? [...document.querySelectorAll(".ant-tag-checkable-checked")].find(visible) : null;
      if (checked) parts.root.selected = read(checked, ["background", "color", "border"], "选中的可选标签");
      if (el.matches(".ant-tag-checkable-checked")) {
        const idle = [...document.querySelectorAll(".ant-tag-checkable:not(.ant-tag-checkable-checked)")].find(visible);
        parts.root.normal = idle ? merge(parts.root.normal, read(idle, ["background", "color", "border"], "未选中的可选标签")) : parts.root.normal;
        const hover = idle && ruleState(idle, "hover", ["background", "color", "border"]);
        if (hover && Object.keys(hover).length) parts.root.hover = hover;
      }
    }
    else if (kind === "input") {
      const wrap = el;
      parts.root = statesFor(wrap, { disabledSelector: ".ant-input[disabled],.ant-input-affix-wrapper-disabled,.el-input.is-disabled .el-input__wrapper,input:disabled", focusClass: ".ant-input-affix-wrapper-focused,.ant-input:focus,.el-input.is-focus .el-input__wrapper" });
      const ph = placeholderColor(wrap);
      if (ph) parts.root.normal.placeholder = leaf(ph, selectorOf(wrap) + " ::placeholder");
    } else if (kind === "table") {
      const th = el.querySelector("thead th:not(.ant-table-selection-column)") || el.querySelector("thead th");
      const row = [...el.querySelectorAll("tbody tr")].find(tr => visible(tr) && !tr.matches(".ant-table-placeholder,.ant-table-measure-row,[aria-hidden=true]") && tr.querySelector("td"));
      const td = row?.querySelector("td:not(.ant-table-selection-column)") || row?.querySelector("td");
      if (th) parts.header = { normal: read(th, ["background", "color", "fontWeight", "fontSize", "padding", "height"], "表头单元格") };
      if (row) {
        parts.row = { normal: merge(read(row, ["height"], "数据行"), read(td, ["background", "color"], "数据行单元格")) };
        const hover = ruleState(td, "hover", ["background"]);
        if (Object.keys(hover).length) parts.row.hover = hover;
        const selected = el.querySelector("tr.ant-table-row-selected > td,tr.current-row > td,tr.el-table__row--striped.current-row > td");
        if (selected) parts.row.selected = read(selected, ["background", "color"], "选中行");
      }
      if (td) {
        parts.cell = { normal: read(td, ["padding", "fontSize", "lineHeight"], "数据单元格") };
        const cs = getComputedStyle(td);
        if (parseFloat(cs.borderBottomWidth) > 0) parts.cell.normal.border = leaf(cs.borderBottomColor, selectorOf(td) + " · 下边框");
      }
      parts.root = { normal: read(el.querySelector(".ant-table,.el-table__inner-wrapper") || el, ["background", "radius", "fontSize", "color"], "表格") };
    } else if (kind === "pagination") {
      const items = [...el.querySelectorAll(".ant-pagination-item,.el-pager li,.ivu-page-item")].filter(visible);
      const normal = items.find(x => !x.matches(".ant-pagination-item-active,.is-active,.active,.ivu-page-item-active"));
      const active = items.find(x => x.matches(".ant-pagination-item-active,.is-active,.active,.ivu-page-item-active"));
      parts.item = {};
      if (normal) {
        parts.item.normal = read(normal, ["height", "width", "radius", "border", "background", "color", "fontSize", "padding"], "页码");
        const hover = ruleState(normal, "hover", ["border", "color", "background"]);
        const linkHover = ruleState(normal.querySelector("a") || normal, "hover", ["color"]);
        if (Object.keys(hover).length || Object.keys(linkHover).length) parts.item.hover = merge(hover, linkHover);
        const link = normal.querySelector("a");
        if (link && !parts.item.normal.color?.value?.includes("0, 0, 0, 0)")) parts.item.normal.color = read(link, ["color"], "页码文字").color;
      }
      if (active) parts.item.active = merge(read(active, ["border", "background", "color", "fontWeight"], "当前页"), active.querySelector("a") ? { color: read(active.querySelector("a"), ["color"], "当前页文字").color } : null);
      const dis = el.querySelector(".ant-pagination-disabled .ant-pagination-item-link,.btn-prev:disabled,.ivu-page-disabled");
      if (dis) parts.item.disabled = read(dis, ["color", "border", "background"], "禁用的翻页按钮");
    } else if (kind === "tabs") {
      const tabs = [...el.querySelectorAll(".ant-tabs-tab,.el-tabs__item,.ivu-tabs-tab,[role=tab]")].filter(visible);
      const isActive = x => x.matches(".ant-tabs-tab-active,.is-active,.ivu-tabs-tab-active,[aria-selected=true]");
      const normal = tabs.find(x => !isActive(x) && !x.matches(".ant-tabs-tab-disabled,.is-disabled"));
      const active = tabs.find(isActive);
      const label = x => x.querySelector(".ant-tabs-tab-btn") || x;
      parts.tab = {};
      if (normal) {
        parts.tab.normal = merge(read(normal, ["padding", "fontSize", "height"], "页签"), read(label(normal), ["color"], "页签文字"));
        const next = normal.nextElementSibling;
        if (next && visible(next)) {
          const gap = next.getBoundingClientRect().left - normal.getBoundingClientRect().right;
          if (gap >= 0) parts.tab.normal.gap = leaf(Math.round(gap * 100) / 100, "相邻页签的间距");
        }
        const hover = merge(ruleState(normal, "hover", ["color"]), ruleState(label(normal), "hover", ["color"]));
        if (Object.keys(hover).length) parts.tab.hover = hover;
      }
      if (active) parts.tab.active = read(label(active), ["color", "fontWeight"], "当前页签");
      const dis = tabs.find(x => x.matches(".ant-tabs-tab-disabled,.is-disabled"));
      if (dis) parts.tab.disabled = read(label(dis), ["color"], "禁用页签");
      const ink = el.querySelector(".ant-tabs-ink-bar,.el-tabs__active-bar,.ivu-tabs-ink-bar");
      if (ink && visible(ink)) parts.ink = { normal: read(ink, ["background", "height"], "指示条") };
    } else if (kind === "modal") {
      parts.panel = { normal: read(el, ["width", "radius", "background", "shadow", "padding"], "弹窗") };
      const mask = el.closest(".ant-modal-root,.el-overlay,.ivu-modal-wrap")?.querySelector(".ant-modal-mask,.el-overlay,.ivu-modal-mask") || document.querySelector(".ant-modal-mask,.el-overlay,.ivu-modal-mask");
      if (mask && visible(mask)) parts.mask = { normal: read(mask, ["background"], "遮罩") };
      const header = el.querySelector(".ant-modal-header,.el-dialog__header,.ivu-modal-header");
      if (header) parts.header = { normal: read(header, ["padding", "background", "border", "borderWidth"], "弹窗头部") };
      const title = el.querySelector(".ant-modal-title,.el-dialog__title,.ivu-modal-header-inner");
      if (title) parts.title = { normal: read(title, ["fontSize", "fontWeight", "color", "lineHeight"], "标题") };
      const body = el.querySelector(".ant-modal-body,.el-dialog__body,.ivu-modal-body");
      if (body) parts.body = { normal: read(body, ["padding", "fontSize", "color"], "内容区") };
      const footer = el.querySelector(".ant-modal-footer,.el-dialog__footer,.ivu-modal-footer");
      if (footer) parts.footer = { normal: read(footer, ["padding", "border", "borderWidth"], "底部") };
      const close = el.querySelector(".ant-modal-close,.el-dialog__headerbtn,.ivu-modal-close");
      if (close) {
        const icon = close.querySelector(".ant-modal-close-x,.el-dialog__close") || close;
        parts.close = { normal: merge(read(close, ["color", "background"], "关闭按钮"), read(icon, ["width", "height", "fontSize"], "关闭按钮")) };
        const hover = merge(ruleState(close, "hover", ["color", "background"]), ruleState(icon, "hover", ["color"]));
        if (Object.keys(hover).length) parts.close.hover = hover;
      }
    } else parts.root = { normal: read(el, [...BOX, "gap"]) };
    const accentCand = [];
    if (kind === "tabs" && parts.tab?.active?.color) accentCand.push({ from: "active-color", value: parts.tab.active.color.value, evidence: parts.tab.active.color.evidence });
    if (kind === "pagination" && parts.item?.active?.border) accentCand.push({ from: "active-color", value: parts.item.active.border.value, evidence: parts.item.active.border.evidence });
    if (kind === "input" && parts.root?.focus?.border) accentCand.push({ from: "focus-border", value: parts.root.focus.border.value, evidence: parts.root.focus.border.evidence });
    if (kind === "button" && view.variant === "primary") accentCand.push({ from: "primary-button", value: parts.root.normal.background?.value, evidence: selectorOf(el) });
    const primary = primaryButton();
    if (primary) accentCand.push(primary);
    accentCand.push(R.themeColor(document));
    return { parts, accent: R.pickAccent(accentCand) };
  }

  // ---- Live loop ----------------------------------------------------------------
  function inspect() {
    if (!picked) return null;
    return picked.kind === "select" ? inspectSelect(picked.el) : inspectOther(picked);
  }
  const light = view => view && JSON.stringify({ kind: view.kind, label: view.label, options: view.options, texts: view.texts, bounds: view.bounds });

  function stop() {
    clearInterval(timer);
    controller.abort();
    bar.remove();
    glass.remove();
    delete globalThis.stopResearchPicker;
    delete globalThis.verifyResearchSample;
  }
  // The side panel is waiting for a component; tell it the user gave up.
  const leave = () => { stop(); void chrome.runtime.sendMessage({ type: "picker-left" }).catch(() => {}); };
  globalThis.stopResearchPicker = stop;
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !saving) leave(); }, { capture: true, signal });
  let raf = 0;
  document.addEventListener("pointermove", e => {
    if (saving || ours(e)) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const hit = classify(e.target);
      rest(hit);
      readRest(true);
      showGlass(picked?.kind === "select" && inspectSelect(picked.el) ? null : hit);
    });
  }, { capture: true, signal });

  function choose(target) {
    const hit = classify(target);
    if (!hit) return false;
    picked = hit;
    failure = "";
    stable = "";
    save.disabled = true;
    if (hit.kind === "select") {
      const box = hit.el.querySelector(FRAME) || hit.el;
      // The pointer is over the control and it is not focused yet: this is the hover state.
      if (!hit.el.matches(".ant-select-focused,.ant-select-open,.is-focus")) hoverSnap = { box, ...readFinal(box, ["border", "shadow"], "点开前鼠标悬停时") };
      return false;
    }
    return true;
  }
  document.addEventListener("pointerdown", e => {
    if (ours(e) || saving) return;
    blockUntilClick = choose(e.target);
    if (blockUntilClick) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, { capture: true, signal });
  // Swallow the rest of the click on a non-select component so links and buttons do not fire.
  for (const type of ["mousedown", "pointerup", "mouseup", "click", "dblclick"]) {
    window.addEventListener(type, e => {
      if (ours(e) || !blockUntilClick) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type === "click") blockUntilClick = false;
    }, { capture: true, signal });
  }
  timer = setInterval(() => {
    if (saving) return;
    readRest();
    const view = inspect();
    const next = light(view);
    if (next !== stable) { stable = next; since = performance.now(); }
    save.disabled = !view || performance.now() - since < 240;
    panel.style.background = failure ? "#9b3d30" : "#16211c";
    save.style.opacity = save.disabled ? ".45" : "1";
    // Stays until the next pick or save, otherwise the live status would replace it within 100ms.
    if (failure) note.textContent = "没收进去：" + failure;
    else if (!picked) note.textContent = idle;
    else if (!view) note.textContent = picked.kind === "select" ? "把下拉框点开" : "所选元素已不可见，请重新点选";
    else note.textContent = KIND_NAMES[view.kind] + " · " + view.label + (view.options ? " · " + view.options.length + " 项可见" : "");
  }, 100);
  // Keep host-page outside-click handlers from closing the observed menu while using the toolbar.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    window.addEventListener(type, e => {
      if (!e.composedPath().includes(bar)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type !== "click" || saving) return;
      const target = shadow.elementFromPoint(e.clientX, e.clientY);
      if (target === cancel) leave();
      if (target === save && !save.disabled) void capture();
    }, { capture: true, signal });
  }
  save.onclick = () => { if (!saving && !save.disabled) void capture(); };

  // Full sample: scrolls long lists, reads every state, then restores the page.
  async function buildSample() {
    const view = inspect();
    if (!view) return null;
    if (view.kind === "select") {
      note.textContent = "正在滚动收集全部选项…";
      const all = await collectAllOptions(view);
      const t = await selectTokens(view);
      const after = inspect();
      if (!after) return null;
      const placeholder = words(view.control.querySelector(PLACEHOLDER)) || view.input?.placeholder || "";
      return { sample: { kind: "select", label: view.label, options: all.options, placeholder: mask(placeholder).slice(0, 120),
        disabledOptions: all.disabled,
        selected: all.selected,
        tokens: { format: 2, kind: "select", accent: t.accent, parts: t.parts },
        flags: { virtual: all.virtual, scrolled: all.scrolled, check: t.check }, bounds: after.bounds }, light: light(after) };
    }
    // Let hover transitions from the click finish (Ant Design uses 0.3s) before reading.
    await wait(400);
    const t = otherTokens(view);
    return { sample: { kind: view.kind, label: view.label, texts: view.texts, tokens: { format: 2, kind: view.kind, accent: t.accent, parts: t.parts },
      flags: view.variant ? { variant: view.variant } : {}, bounds: view.bounds }, light: light(view) };
  }

  async function capture() {
    failure = "";
    saving = true;
    save.disabled = true;
    glass.style.display = "none";
    try {
      const built = await buildSample();
      if (!built) throw new Error("组件已关闭或不可见，请重新点选。");
      bar.style.visibility = "hidden";
      globalThis.verifyResearchSample = () => light(inspect()) === built.light;
      await frames();
      const result = await chrome.runtime.sendMessage({ type: "save-ui-sample", sample: built.sample });
      if (!result?.ok) throw new Error(result?.error || "采集失败，请重新点选。");
      stop();
    } catch (err) {
      saving = false;
      bar.style.visibility = "visible";
      failure = err?.message || "采集失败，请重新点选。";
      stable = "";
    }
  }
})();
