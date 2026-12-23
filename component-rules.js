// Pure rules shared by the page scripts (classic scripts) and the extension modules.
// No import/export so it can be injected with chrome.scripting and imported for its side effect.
(() => {
  const root = typeof globalThis === "object" ? globalThis : self;
  if (root.researchRules) return;

  // Returns {r,g,b,a} for hex / rgb() / rgba(); null for anything else.
  function parseColor(value) {
    const s = String(value ?? "").trim().toLowerCase();
    let m = /^#([\da-f]{3,8})$/.exec(s);
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join("");
      if (h.length !== 6 && h.length !== 8) return null;
      const n = i => parseInt(h.slice(i, i + 2), 16);
      return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
    }
    m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (!m) return s === "transparent" ? { r: 0, g: 0, b: 0, a: 0 } : null;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const ch = p => p.endsWith("%") ? parseFloat(p) * 2.55 : parseFloat(p);
    const a = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    const c = { r: ch(parts[0]), g: ch(parts[1]), b: ch(parts[2]), a };
    return Object.values(c).every(Number.isFinite) ? c : null;
  }

  // A colour reads as a brand colour when it is visible and clearly not grey.
  function isChromatic(value) {
    const c = parseColor(value);
    if (!c || c.a < 0.3) return false;
    return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) >= 40;
  }

  function tint(value, alpha) {
    const c = parseColor(value);
    return c ? `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${alpha})` : value;
  }

  // A3: candidates are tried in the given order; the first visible, non-grey colour wins.
  function pickAccent(candidates, fallback = "#486fe8") {
    const tried = [];
    for (const item of candidates || []) {
      if (!item?.value) continue;
      tried.push(item.from + "=" + item.value);
      if (isChromatic(item.value)) {
        return { value: item.value, source: "measured", from: item.from, evidence: item.evidence || "", tried };
      }
    }
    return { value: fallback, source: "fallback", from: "fallback", evidence: "", tried };
  }

  // A5: merge one rendered window of a (virtual) list into the ordered, de-duplicated result.
  function mergeOptions(seen, batch) {
    const set = new Set(seen);
    for (const text of batch || []) {
      if (typeof text !== "string" || !text || set.has(text)) continue;
      set.add(text);
      seen.push(text);
    }
    return seen;
  }

  // A7: deterministic ranking. entries: Map value -> {count, first, selector}.
  function rankValues(entries, limit = 6) {
    return [...entries].map(([value, e]) => ({ value, count: e.count, selector: e.selector, first: e.first }))
      .sort((a, b) => b.count - a.count || a.first - b.first).slice(0, limit)
      .map(({ value, count, selector }) => ({ value, count, selector }));
  }

  // Relative luminance, used to order text colours from strongest to weakest.
  function strength(value) {
    const c = parseColor(value);
    if (!c) return 0;
    const lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
    return (1 - lum) * c.a;
  }

  const PRIMARY = ".ant-btn-primary:not([disabled]):not(.ant-btn-background-ghost):not(.ant-btn-dangerous),.el-button--primary:not(.is-disabled):not(.is-plain),.ivu-btn-primary:not([disabled])";
  // First visible primary button in document order; ghost, danger and disabled variants do not count.
  function primaryButton(doc, visible, describe = el => el.tagName.toLowerCase()) {
    const el = [...doc.querySelectorAll(PRIMARY)].find(visible);
    const view = doc.defaultView || globalThis;
    return el ? { from: "primary-button", value: view.getComputedStyle(el).backgroundColor, evidence: describe(el) } : null;
  }
  // A3 candidates in order: selected option text, focused trigger border, primary button background.
  function accentCandidates(parts, primary) {
    const leaf = (from, l) => l?.value ? { from, value: l.value, evidence: l.evidence || "" } : null;
    return [leaf("selected-text", parts?.option?.selected?.color), leaf("focus-border", parts?.trigger?.focus?.border), primary].filter(Boolean);
  }

  // The library's own theme variable, for pages where nothing on screen shows the main colour.
  function themeColor(doc) {
    const view = doc.defaultView || globalThis;
    for (const el of [doc.documentElement, doc.body]) {
      const cs = el && view.getComputedStyle(el);
      for (const name of ["--el-color-primary", "--ant-color-primary", "--td-brand-color", "--arco-primary-6", "--primary-6", "--arcoblue-6", "--mui-palette-primary-main"]) {
        const raw = cs?.getPropertyValue(name).trim();
        const value = raw && /^\d+\s*,\s*\d+\s*,\s*\d+$/.test(raw) ? `rgb(${raw})` : raw;
        if (value && parseColor(value)) return { from: "theme-variable", value, evidence: "网页主题变量 " + name };
      }
    }
    return null;
  }

  root.researchRules = { themeColor, primaryButton, accentCandidates,  parseColor, isChromatic, tint, pickAccent, mergeOptions, rankValues, strength };
})();
