// A7: scans the current page for components and global style values. Needs component-rules.js.
// Deterministic: walks the DOM in document order and ranks by count, ties broken by first appearance.
(() => {
  const R = globalThis.researchRules;
  const COMPONENTS = [
    ["button", ".ant-btn,.el-button,.ivu-btn,button"],
    ["input", ".ant-input-affix-wrapper,.ant-input:not(.ant-input-affix-wrapper .ant-input),.el-input,.ivu-input-wrapper,textarea"],
    ["select", ".ant-select,.el-select,.ivu-select,select"],
    ["tag", ".ant-tag,.el-tag,.ivu-tag"],
    ["table", ".ant-table-wrapper,.el-table,.ivu-table-wrapper"],
    ["pagination", ".ant-pagination,.el-pagination,.ivu-page"],
    ["tabs", ".ant-tabs,.el-tabs,.ivu-tabs"],
    ["modal", ".ant-modal-content,.el-dialog,.ivu-modal-content"],
    ["card", ".ant-card,.el-card,.ivu-card"],
    ["form", ".ant-form,.el-form,.ivu-form"],
    ["menu", ".ant-menu,.el-menu,.ivu-menu"],
    ["breadcrumb", ".ant-breadcrumb,.el-breadcrumb,.ivu-breadcrumb"],
    ["checkbox", ".ant-checkbox-wrapper,.el-checkbox,.ivu-checkbox-wrapper"],
    ["radio", ".ant-radio-wrapper,.el-radio,.ivu-radio-wrapper"],
    ["switch", ".ant-switch,.el-switch,.ivu-switch"],
    ["datepicker", ".ant-picker,.el-date-editor,.ivu-date-picker"]
  ];
  const selectorOf = el => {
    if (!el?.tagName) return "";
    const classes = [...el.classList].filter(c => !/\d{3,}|^css-|^_|^sc-|^jsx-/.test(c)).slice(0, 3);
    const own = el.tagName.toLowerCase() + classes.map(c => "." + CSS.escape(c)).join("");
    const parent = el.parentElement && el.parentElement !== document.body ? el.parentElement : null;
    const pc = parent ? [...parent.classList].filter(c => !/\d{3,}|^css-|^_|^sc-|^jsx-/.test(c)).slice(0, 2) : [];
    return (pc.length ? parent.tagName.toLowerCase() + pc.map(c => "." + CSS.escape(c)).join("") + " > " : "") + own;
  };

  globalThis.researchInventory = () => {
    const buckets = {};
    let order = 0;
    const count = (key, value, el, weight = 1) => {
      if (value === undefined || value === null || value === "") return;
      const map = buckets[key] ??= new Map();
      const entry = map.get(value);
      if (entry) entry.count += weight;
      else map.set(value, { count: weight, first: order++, selector: selectorOf(el) });
    };
    const px = v => Math.round(parseFloat(v) * 100) / 100;
    const elements = [...document.body.querySelectorAll("*")].slice(0, 25000);
    let scanned = 0;
    for (const el of elements) {
      if (el.closest("script,style,noscript,template,svg")) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) continue;
      scanned++;
      const ownText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
      if (ownText) {
        // Brand-coloured text (links, active tabs) is not a text level.
        if (!R.isChromatic(cs.color)) count("textColors", cs.color, el);
        count("fontSizes", px(cs.fontSize) + "px", el);
        if (cs.lineHeight !== "normal") count("lineHeights", px(cs.lineHeight) + "px", el);
        count("fontFamilies", cs.fontFamily, el);
      }
      const bg = R.parseColor(cs.backgroundColor);
      const hasBg = bg && bg.a > 0;
      const bordered = parseFloat(cs.borderTopWidth) > 0;
      if (bordered && cs.borderTopStyle !== "none") count("borderColors", cs.borderTopColor, el);
      const radius = px(cs.borderTopLeftRadius);
      if (radius > 0 && radius < 1000 && (hasBg || bordered)) count("radii", radius + "px", el);
      // Card-level shadows only; small controls (buttons) carry their own subtle shadows.
      if (cs.boxShadow && cs.boxShadow !== "none" && rect.width * rect.height >= 20000) count("shadows", cs.boxShadow, el);
      if (hasBg && rect.width * rect.height >= 20000 && (radius > 0 || cs.boxShadow !== "none") && el !== document.body)
        count("cardBackground", cs.backgroundColor, el);
      for (const side of ["Top", "Right", "Bottom", "Left"]) {
        const v = px(cs["padding" + side]);
        if (v > 0 && v <= 64) count("spacings", v + "px", el);
      }
      if (/flex|grid/.test(cs.display) && cs.columnGap !== "normal" && px(cs.columnGap) > 0) count("spacings", px(cs.columnGap) + "px", el);
      for (const [prop, value] of [["background", cs.backgroundColor], ["border", bordered ? cs.borderTopColor : ""]]) {
        if (value && R.isChromatic(value) && el.matches("button,a,[role=button],.ant-btn,.el-button,.ant-tag,.ant-switch-checked,.ant-checkbox-checked .ant-checkbox-inner,.ant-radio-checked .ant-radio-inner,.ant-tabs-ink-bar,.ant-pagination-item-active"))
          count("chromatic", value, el, prop === "background" ? 2 : 1);
      }
    }
    // Page background: the first opaque background among html, body and the main layout.
    for (const el of [document.documentElement, document.body, document.querySelector(".ant-layout,.el-container,main,#app,#root")]) {
      if (!el) continue;
      const bg = getComputedStyle(el).backgroundColor;
      if (R.parseColor(bg)?.a > 0) count("pageBackground", bg, el, 1);
    }
    const values = {};
    for (const key of ["textColors", "fontSizes", "lineHeights", "fontFamilies", "borderColors", "radii", "shadows", "cardBackground", "pageBackground"]) {
      values[key] = R.rankValues(buckets[key] || new Map(), key === "textColors" ? 4 : 6);
    }
    // Text levels: the most frequent colours, ordered from strongest to weakest.
    values.textColors.sort((a, b) => R.strength(b.value) - R.strength(a.value));
    values.pageBackground = (buckets.pageBackground ? [...buckets.pageBackground] : []).sort((a, b) => b[1].first - a[1].first).slice(0, 1)
      .map(([value, e]) => ({ value, count: e.count, selector: e.selector }));
    values.spacings = R.rankValues(buckets.spacings || new Map(), 8).sort((a, b) => parseFloat(a.value) - parseFloat(b.value));
    const primaryBtn = [...document.querySelectorAll(".ant-btn-primary:not([disabled]):not(.ant-btn-background-ghost):not(.ant-btn-dangerous),.el-button--primary:not(.is-disabled):not(.is-plain),.ivu-btn-primary")]
      .find(el => el.getBoundingClientRect().width > 0);
    const chromatic = R.rankValues(buckets.chromatic || new Map(), 4);
    if (primaryBtn) {
      const value = getComputedStyle(primaryBtn).backgroundColor;
      const hit = chromatic.find(c => c.value === value);
      values.primary = [{ value, count: hit?.count || 1, selector: selectorOf(primaryBtn) }, ...chromatic.filter(c => c.value !== value)];
    } else values.primary = chromatic;
    const components = [];
    for (const [kind, selector] of COMPONENTS) {
      let list;
      try { list = [...document.querySelectorAll(selector)]; } catch { continue; }
      // Count outermost matches only, so nested parts of one component are not counted twice.
      const outer = list.filter(el => el.getBoundingClientRect().width > 0 && !list.some(other => other !== el && other.contains(el)));
      if (outer.length) components.push({ kind, count: outer.length, selector: selectorOf(outer[0]) });
    }
    return { title: document.title, path: location.pathname, components, values, scanned };
  };
})();
