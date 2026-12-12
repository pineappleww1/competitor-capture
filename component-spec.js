// <research-spec>: one generic element for every captured component type other than the dropdown.
// It draws a sample built only from the captured values and lists every value with its source.
// Zero dependencies, single file. element.config = {kind, name, label, texts, tokens:{format:2, parts}}; element.view = "demo" | "table" | "both" (set before config).
(() => {
  if (customElements.get("research-spec")) return;
  const PART = { trigger: "触发框", panel: "面板", option: "选项", root: "整体", header: "表头", row: "行", cell: "单元格", item: "页码",
    tab: "页签", ink: "指示条", mask: "遮罩", title: "标题", footer: "底部", body: "内容", close: "关闭按钮", accent: "主色" };
  const STATE = { normal: "常态", hover: "悬停", focus: "聚焦", active: "激活", selected: "选中", disabled: "禁用" };
  const PROP = { color: "文字色", background: "底色", border: "边框色", placeholder: "占位文字色", arrow: "箭头色", shadow: "阴影", padding: "内边距",
    fontWeight: "字重", fontFamily: "字体", height: "高度", width: "宽度", minWidth: "最小宽度", maxHeight: "最大高度", radius: "圆角",
    fontSize: "字号", lineHeight: "行高", gap: "间距", borderWidth: "边框宽", offset: "与触发框间距" };
  const LENGTHS = new Set(["height", "width", "minWidth", "maxHeight", "radius", "fontSize", "lineHeight", "gap", "borderWidth", "offset"]);
  // Values end up inside style="..." attributes built with innerHTML: drop CSS breakouts and escape for the attribute.
  const clean = v => /url\s*\(|var\s*\(|expression|@import|javascript:/i.test(String(v)) ? "" :
    String(v).replace(/[;{}<>\\]/g, "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  function style(states, state, extra = {}) {
    const s = { ...(states?.normal || {}), ...(state !== "normal" ? states?.[state] || {} : {}) };
    const css = [];
    const v = key => s[key]?.value;
    const len = key => typeof v(key) === "number" ? v(key) + "px" : v(key);
    if (v("background")) css.push("background:" + clean(v("background")));
    if (v("color")) css.push("color:" + clean(v("color")));
    if (v("border")) css.push(`border:${len("borderWidth") || "1px"} solid ${clean(v("border"))}`);
    else if (v("borderWidth") === 0) css.push("border:0");
    for (const [key, cssName] of [["radius", "border-radius"], ["fontSize", "font-size"], ["lineHeight", "line-height"], ["height", "height"], ["width", "width"]]) {
      if (v(key) !== undefined && !extra.skip?.includes(key)) css.push(`${cssName}:${clean(len(key))}`);
    }
    if (v("padding")) css.push("padding:" + clean(v("padding")));
    if (v("shadow")) css.push("box-shadow:" + clean(v("shadow")));
    if (v("fontWeight")) css.push("font-weight:" + clean(v("fontWeight")));
    if (v("fontFamily")) css.push("font-family:" + clean(v("fontFamily")));
    return css.join(";");
  }

  const CSS = `:host{display:block;font:14px/1.5 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d3029}
*{box-sizing:border-box}.row{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;margin:0 0 16px}
.cap{display:block;font-size:12px;color:#52675d;margin-bottom:4px}.unit{display:inline-flex;flex-direction:column}
.el{display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;cursor:default}
table.spec{border-collapse:collapse;width:100%;font-size:12px}table.spec th,table.spec td{border-bottom:1px solid #e3e8e2;padding:4px 6px;text-align:left;vertical-align:top}
.chip{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid #0002;vertical-align:-2px;margin-right:4px}
.src{font-size:11px;padding:0 5px;border-radius:3px;background:#d9ebe0;color:#0d6051}.src.fallback{background:#faece7;color:#8e3529}
.ev{color:#52675d;word-break:break-all}
table.demo{border-collapse:collapse}`;

  class ResearchSpec extends HTMLElement {
    constructor() { super(); this.root = this.attachShadow({ mode: "open" }); this.view = "both"; }
    get config() { return this._config; }
    set config(config) {
      this._config = config || {};
      const t = this._config.tokens || {};
      const parts = t.parts || {};
      const texts = this._config.texts || [];
      const doc = this.ownerDocument;
      const wrap = doc.createElement("div");
      const demo = doc.createElement("div");
      demo.className = "row";
      const unit = (caption, html) => `<span class="unit"><span class="cap">${caption}</span>${html}</span>`;
      const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
      const kind = this._config.kind || t.kind;
      const states = obj => Object.keys(obj || {}).filter(s => STATE[s]);
      let html = "";
      if (kind === "button" || kind === "tag" || kind === "block" || kind === "input") {
        const label = kind === "input" ? "" : esc(texts[0] || this._config.label || "示例");
        for (const s of states(parts.root)) {
          const inner = kind === "input" ? `<span style="color:${clean(parts.root.normal?.placeholder?.value || "#999")}">请输入</span>` : label;
          html += unit(STATE[s], `<span class="el" style="${style(parts.root, s, kind === "input" ? {} : { skip: ["width"] })};justify-content:${kind === "input" ? "flex-start" : "center"}">${inner}</span>`);
        }
      } else if (kind === "table") {
        const cols = (texts.length ? texts : ["列一", "列二", "列三"]).slice(0, 6);
        const head = cols.map(c => `<th style="${style(parts.header, "normal", { skip: ["height"] })};${parts.cell?.normal?.border ? "border-bottom:1px solid " + clean(parts.cell.normal.border.value) : ""};text-align:left">${esc(c)}</th>`).join("");
        const cell = s => `style="${style({ normal: { ...(parts.cell?.normal || {}), ...(parts.row?.[s] || parts.row?.normal || {}) } }, "normal", { skip: ["height", "border"] })};${parts.cell?.normal?.border ? "border-bottom:1px solid " + clean(parts.cell.normal.border.value) : ""}"`;
        const rows = states(parts.row).map(s => `<tr>${cols.map((c, i) => `<td ${cell(s)}>${i ? "示例" : STATE[s] + "行"}</td>`).join("")}</tr>`).join("");
        html = `<table class="demo" style="${style(parts.root, "normal", { skip: ["height", "width"] })}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
      } else if (kind === "pagination") {
        for (const s of states(parts.item)) html += unit(STATE[s], `<span class="el" style="${style(parts.item, s, { skip: ["width"] })};min-width:${clean(parts.item.normal?.height?.value || 32)}px">${s === "active" ? 2 : 1}</span>`);
      } else if (kind === "tabs") {
        const gap = parts.tab?.normal?.gap?.value ?? 32;
        const tabs = (texts.length ? texts : ["页签一", "页签二", "页签三"]).slice(0, 5).map((text, i) => {
          const s = i === 0 && parts.tab?.active ? "active" : "normal";
          const ink = s === "active" && parts.ink ? `<span style="position:absolute;left:0;right:0;bottom:0;height:${clean(parts.ink.normal?.height?.value || 2)}px;background:${clean(parts.ink.normal?.background?.value || "currentColor")}"></span>` : "";
          return `<span class="el" style="position:relative;${style(parts.tab, s, { skip: ["height"] })}">${esc(text)}${ink}</span>`;
        }).join("");
        html = `<div style="display:flex;gap:${clean(gap)}px;border-bottom:1px solid #f0f0f0">${tabs}</div>`;
      } else if (kind === "modal") {
        const p = parts.panel || {};
        html = `<div style="padding:24px;background:${clean(parts.mask?.normal?.background?.value || "rgba(0,0,0,.45)")};width:100%"><div style="${style(p, "normal", { skip: ["height"] })};max-width:100%;margin:auto;overflow:hidden">` +
          `<div style="${style(parts.header, "normal")}${parts.header?.normal?.border ? ";border:0;border-bottom:1px solid " + clean(parts.header.normal.border.value) : ""}"><span style="${style(parts.title, "normal")}">${esc((this._config.label || "").replace(/^弹窗 · /, "") || "标题")}</span></div>` +
          `<div style="${style(parts.body, "normal")}">内容区</div>` +
          `<div style="${style(parts.footer, "normal")}${parts.footer?.normal?.border ? ";border:0;border-top:1px solid " + clean(parts.footer.normal.border.value) : ""};text-align:right">底部按钮区</div></div></div>`;
      }
      demo.innerHTML = html;
      if (this.view !== "table" && html) wrap.append(demo);
      if (this.view !== "demo") {
        const rows = [];
        if (t.accent) rows.push(["accent", "normal", "color", t.accent]);
        for (const [part, st] of Object.entries(parts)) for (const s of Object.keys(STATE)) for (const [prop, leaf] of Object.entries(st?.[s] || {})) rows.push([part, s, prop, leaf]);
        const table = doc.createElement("table");
        table.className = "spec";
        table.innerHTML = "<thead><tr><th>部位</th><th>状态</th><th>属性</th><th>数值</th><th>来源</th><th>证据</th></tr></thead><tbody>" + rows.map(([part, s, prop, leaf]) => {
          const value = LENGTHS.has(prop) && typeof leaf.value === "number" ? leaf.value + "px" : leaf.value;
          const chip = /color|background|border|placeholder|arrow/.test(prop) ? `<span class="chip" style="background:${clean(leaf.value)}"></span>` : "";
          return `<tr><td>${PART[part] || esc(part)}</td><td>${STATE[s]}</td><td>${PROP[prop] || esc(prop)}</td><td>${chip}${esc(value)}</td>` +
            `<td><span class="src ${leaf.source === "fallback" ? "fallback" : ""}">${leaf.source === "fallback" ? "兜底" : "实测"}</span></td><td class="ev">${esc(leaf.evidence || leaf.note || "")}</td></tr>`;
        }).join("") + "</tbody>";
        wrap.append(table);
      }
      const css = doc.createElement("style");
      css.textContent = CSS;
      this.root.replaceChildren(css, wrap);
    }
  }
  customElements.define("research-spec", ResearchSpec);
})();
