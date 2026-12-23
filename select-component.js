// <research-select>: a self-drawn single-select dropdown.
// Shared by the extension preview and exported offline prototypes. Zero dependencies, single file.
// API: element.config = {label, placeholder, options, tokens, value?, disabled?, showLabel?, check?}
//      options: ["文字", ...] or [{label, value, disabled}]; disabledOptions: ["文字", ...] marks string options disabled
//      tokens:  v1.4.0 flat {accent,border,ink,paper,height,width,radius,fontSize}
//               or structured {format:2, accent:{value}, parts:{trigger|panel|option:{normal|hover|focus|selected|disabled:{prop:{value}}}}}
//      events:  "value-change" with detail {value, label, index}
//      extras:  element.value (get/set), element.open (get/set), element.show(), element.hide()
(() => {
  if (customElements.get("research-select")) return;
  let uid = 0;

  function tint(color, alpha) {
    const s = String(color || "").trim();
    let m = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(s);
    if (m) {
      const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join("") : m[1];
      return `rgba(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}, ${alpha})`;
    }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
    return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})` : s;
  }
  const px = v => typeof v === "number" ? v + "px" : v;
  const safe = v => (typeof v === "number" && Number.isFinite(v)) ||
    (typeof v === "string" && v.length > 0 && v.length <= 400 && !/url\s*\(|var\s*\(|expression|@import|javascript:|[;{}<>\\]/i.test(v));

  // Resolve the values the component needs from either token format.
  function theme(tokens) {
    const t = tokens || {};
    const structured = t.format === 2 && t.parts;
    const accent = [structured ? t.accent?.value : t.accent].find(safe) || "#486fe8";
    const get = (part, state, prop) => structured ? t.parts[part]?.[state]?.[prop]?.value : undefined;
    const flat = {};
    // Tokens may come from callers outside the extension: unsafe values fall back to the defaults.
    if (!structured) for (const [k, v] of Object.entries(t)) if (safe(v)) flat[k] = v;
    const pick = (part, state, prop, fallback) => { const v = get(part, state, prop); return safe(v) ? v : fallback; };
    const ink = pick("trigger", "normal", "color", flat.ink || "rgba(0, 0, 0, 0.85)");
    return {
      "--w": px(pick("trigger", "normal", "width", flat.width || 260)),
      "--h": px(pick("trigger", "normal", "height", flat.height || 32)),
      "--fs": px(pick("trigger", "normal", "fontSize", flat.fontSize || 14)),
      "--r": px(pick("trigger", "normal", "radius", flat.radius ?? 4)),
      "--b": pick("trigger", "normal", "border", flat.border || "#d9d9d9"),
      "--bw": px(pick("trigger", "normal", "borderWidth", 1)),
      "--bg": pick("trigger", "normal", "background", flat.paper || "#ffffff"),
      "--c": ink,
      "--pad": pick("trigger", "normal", "padding", "0px 11px"),
      "--sh": pick("trigger", "normal", "shadow", "none"),
      "--ph": pick("trigger", "normal", "placeholder", tint(ink, 0.45)),
      "--arrow": pick("trigger", "normal", "arrow", tint(ink, 0.45)),
      "--font": pick("trigger", "normal", "fontFamily", "inherit"),
      "--b-hover": pick("trigger", "hover", "border", accent),
      "--sh-hover": pick("trigger", "hover", "shadow", pick("trigger", "normal", "shadow", "none")),
      "--c-open": pick("trigger", "active", "color", ink),
      "--b-focus": pick("trigger", "focus", "border", accent),
      "--sh-focus": pick("trigger", "focus", "shadow", `0 0 0 2px ${tint(accent, 0.2)}`),
      "--bg-dis": pick("trigger", "disabled", "background", "#f5f5f5"),
      "--c-dis": pick("trigger", "disabled", "color", "rgba(0, 0, 0, 0.25)"),
      "--p-bg": pick("panel", "normal", "background", "#ffffff"),
      "--p-r": px(pick("panel", "normal", "radius", flat.radius ?? 4)),
      "--p-sh": pick("panel", "normal", "shadow", "0 3px 6px -4px rgba(0,0,0,.12), 0 6px 16px 0 rgba(0,0,0,.08), 0 9px 28px 8px rgba(0,0,0,.05)"),
      "--p-b": pick("panel", "normal", "border", "transparent"),
      "--p-bw": px(get("panel", "normal", "border") ? pick("panel", "normal", "borderWidth", 0) : 0),
      "--p-pad": pick("panel", "normal", "padding", "4px 0px"),
      "--p-max": px(pick("panel", "normal", "maxHeight", 256)),
      "--o-h": px(pick("option", "normal", "height", 32)),
      "--o-pad": pick("option", "normal", "padding", "5px 12px"),
      "--o-fs": px(pick("option", "normal", "fontSize", pick("trigger", "normal", "fontSize", flat.fontSize || 14))),
      "--o-lh": px(pick("option", "normal", "lineHeight", 22)),
      "--o-c": pick("option", "normal", "color", ink),
      "--o-bg": pick("option", "normal", "background", "transparent"),
      "--o-hover": pick("option", "hover", "background", "rgba(0, 0, 0, 0.04)"),
      "--o-hover-c": pick("option", "hover", "color", pick("option", "normal", "color", ink)),
      "--o-sel-bg": pick("option", "selected", "background", tint(accent, 0.12)),
      "--o-sel-c": pick("option", "selected", "color", structured ? pick("option", "normal", "color", ink) : accent),
      "--o-sel-w": String(pick("option", "selected", "fontWeight", 600)),
      "--o-dis": pick("option", "disabled", "color", "rgba(0, 0, 0, 0.25)"),
      "--accent": accent,
      offset: Number(pick("panel", "normal", "offset", 4)) || 0
    };
  }

  const CSS = `
:host{display:inline-block;max-width:100%;vertical-align:top;font-family:var(--font)}
:host([hidden]){display:none}
*{box-sizing:border-box}
.label{display:block;margin-bottom:6px;font-weight:550}
.trigger{position:relative;display:flex;align-items:center;gap:8px;width:var(--w);max-width:100%;height:var(--h);padding:var(--pad);
  border:var(--bw) solid var(--b);border-radius:var(--r);background:var(--bg);color:var(--c);font-size:var(--fs);font-family:var(--font);
  box-shadow:var(--sh);cursor:pointer;outline:none;transition:border-color .2s,box-shadow .2s;user-select:none}
.trigger:hover{border-color:var(--b-hover);box-shadow:var(--sh-hover)}
.trigger:focus-visible,.trigger[aria-expanded=true]{border-color:var(--b-focus);box-shadow:var(--sh-focus)}
.trigger[aria-disabled=true]{background:var(--bg-dis);color:var(--c-dis);border-color:var(--b);box-shadow:none;cursor:not-allowed}
.value{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.value.empty{color:var(--ph)}
.arrow{flex:none;width:12px;height:12px;color:var(--arrow);transition:transform .2s}
.trigger[aria-expanded=true] .value:not(.empty){color:var(--c-open)}
.panel{position:fixed;z-index:2147483000;margin:0;padding:var(--p-pad);background:var(--p-bg);border:var(--p-bw) solid var(--p-b);border-radius:var(--p-r);
  box-shadow:var(--p-sh);font-family:var(--font)}
.panel[hidden]{display:none}
.list{max-height:var(--p-max);overflow:auto;overscroll-behavior:contain;outline:none}
.option{display:flex;align-items:center;gap:8px;min-height:var(--o-h);padding:var(--o-pad);font-size:var(--o-fs);line-height:var(--o-lh);
  color:var(--o-c);background:var(--o-bg);cursor:pointer;white-space:nowrap}
.option .text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.option.active{background:var(--o-hover);color:var(--o-hover-c)}
.option[aria-selected=true]{background:var(--o-sel-bg);color:var(--o-sel-c);font-weight:var(--o-sel-w)}
.option[aria-disabled=true]{color:var(--o-dis);background:transparent;cursor:not-allowed}
.check{flex:none;width:14px;height:14px;color:var(--accent);visibility:hidden}
.option[aria-selected=true] .check{visibility:visible}
.empty-list{padding:var(--o-pad);color:var(--ph);font-size:var(--o-fs)}`;

  class ResearchSelect extends HTMLElement {
    constructor() {
      super();
      this.root = this.attachShadow({ mode: "open" });
      this._options = [];
      this._value = "";
      this._active = -1;
      this._open = false;
      this._id = "rs" + (++uid);
      this._onOutside = event => { if (this._open && !event.composedPath().includes(this)) this.hide(); };
      this._onViewport = () => { if (this._open) this._place(); };
    }
    disconnectedCallback() { this.hide(); }

    get config() { return this._config; }
    set config(config) {
      this._config = config || {};
      const doc = this.ownerDocument;
      const vars = theme(this._config.tokens);
      this._offset = vars.offset;
      delete vars.offset;
      const off = new Set((this._config.disabledOptions || []).map(String));
      this._options = (this._config.options || []).map(item => typeof item === "string" || typeof item === "number"
        ? { label: String(item), value: String(item), disabled: off.has(String(item)) }
        : { label: String(item?.label ?? item?.value ?? ""), value: String(item?.value ?? item?.label ?? ""), disabled: item?.disabled === true });
      const style = doc.createElement("style");
      style.textContent = CSS + ":host{" + Object.entries(vars).map(([k, v]) => `${k}:${String(v).replace(/[;{}<>]/g, "")}`).join(";") + "}";
      const label = doc.createElement("span");
      label.className = "label";
      label.id = this._id + "-label";
      label.textContent = this._config.label || "";
      label.hidden = this._config.showLabel === false || !this._config.label;
      const trigger = doc.createElement("div");
      trigger.className = "trigger";
      trigger.setAttribute("role", "combobox");
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-controls", this._id + "-list");
      if (this._config.label) trigger.setAttribute("aria-labelledby", label.id);
      const disabled = this._config.disabled === true;
      trigger.tabIndex = disabled ? -1 : 0;
      if (disabled) trigger.setAttribute("aria-disabled", "true");
      const value = doc.createElement("span");
      value.className = "value";
      trigger.innerHTML = "";
      trigger.append(value);
      trigger.insertAdjacentHTML("beforeend", '<svg class="arrow" viewBox="0 0 1024 1024" aria-hidden="true" fill="currentColor"><path d="M884 256h-75c-5.1 0-9.9 2.5-12.9 6.6L512 654.2 227.9 262.6c-3-4.1-7.8-6.6-12.9-6.6h-75c-6.5 0-10.3 7.4-6.5 12.7l352.6 486.1c12.8 17.6 39 17.6 51.7 0l352.6-486.1c3.9-5.3.1-12.7-6.4-12.7z"/></svg>');
      const panel = doc.createElement("div");
      panel.className = "panel";
      panel.hidden = true;
      const list = doc.createElement("div");
      list.className = "list";
      list.id = this._id + "-list";
      list.setAttribute("role", "listbox");
      if (this._config.label) list.setAttribute("aria-labelledby", label.id);
      const showCheck = this._config.check === true;
      this._optionEls = this._options.map((option, index) => {
        const el = doc.createElement("div");
        el.className = "option";
        el.id = `${this._id}-o${index}`;
        el.setAttribute("role", "option");
        el.setAttribute("aria-selected", "false");
        if (option.disabled) el.setAttribute("aria-disabled", "true");
        el.title = option.label;
        const span = doc.createElement("span");
        span.className = "text";
        span.textContent = option.label;
        el.append(span);
        if (showCheck) el.insertAdjacentHTML("beforeend", '<svg class="check" viewBox="64 64 896 896" aria-hidden="true" fill="currentColor"><path d="M912 190h-69.9c-9.8 0-19.1 4.5-25.1 12.2L404.7 724.5 207 474a32 32 0 00-25.1-12.2H112c-6.7 0-10.4 7.7-6.3 12.9l273.9 347c12.8 16.2 37.4 16.2 50.3 0l488.4-618.9c4.1-5.1.4-12.8-6.3-12.8z"/></svg>');
        el.addEventListener("mousemove", () => { if (this._active !== index) this._setActive(index, false); });
        el.addEventListener("click", event => { event.stopPropagation(); this._choose(index); });
        return el;
      });
      if (this._optionEls.length) list.append(...this._optionEls);
      else list.insertAdjacentHTML("beforeend", '<div class="empty-list">暂无选项</div>');
      panel.append(list);
      // Keep focus on the trigger while clicking inside the panel.
      panel.addEventListener("mousedown", event => event.preventDefault());
      trigger.addEventListener("click", () => { if (!disabled) this._open ? this.hide() : this.show(); });
      trigger.addEventListener("keydown", event => this._key(event));
      trigger.addEventListener("blur", () => { setTimeout(() => { if (this._open && !this.root.activeElement) this.hide(); }, 0); });
      this.hide();
      this.root.replaceChildren(style, label, trigger, panel);
      this._trigger = trigger; this._panel = panel; this._list = list; this._valueEl = value;
      this.control = trigger;
      const initial = this._config.value ?? (this._options.some(o => o.value === this._value) ? this._value : "");
      this._select(this._options.findIndex(o => o.value === String(initial)), false);
    }

    get value() { return this._value; }
    set value(value) { this._select(this._options.findIndex(o => o.value === String(value)), false); }
    get open() { return this._open; }
    set open(value) { value ? this.show() : this.hide(); }

    show() {
      if (this._open || !this._panel || this._config?.disabled === true) return;
      this._open = true;
      this._panel.hidden = false;
      this._trigger.setAttribute("aria-expanded", "true");
      const selected = this._options.findIndex(o => o.value === this._value);
      this._setActive(selected >= 0 ? selected : this._next(-1, 1), true);
      this._place();
      document.addEventListener("pointerdown", this._onOutside, true);
      window.addEventListener("scroll", this._onViewport, true);
      window.addEventListener("resize", this._onViewport);
    }
    hide() {
      document.removeEventListener("pointerdown", this._onOutside, true);
      window.removeEventListener("scroll", this._onViewport, true);
      window.removeEventListener("resize", this._onViewport);
      if (!this._panel) return;
      this._open = false;
      this._panel.hidden = true;
      this._trigger.setAttribute("aria-expanded", "false");
      this._trigger.removeAttribute("aria-activedescendant");
      this._setActive(-1, false);
    }

    // Open below the trigger; flip above when there is not enough room below.
    _place() {
      const rect = this._trigger.getBoundingClientRect();
      const panel = this._panel;
      panel.style.minWidth = rect.width + "px";
      panel.style.left = Math.max(0, Math.min(rect.left, innerWidth - rect.width)) + "px";
      const height = panel.offsetHeight;
      const below = innerHeight - rect.bottom - this._offset;
      const above = rect.top - this._offset;
      const up = height > below && above > below;
      panel.style.top = (up ? rect.top - this._offset - height : rect.bottom + this._offset) + "px";
      panel.dataset.placement = up ? "top" : "bottom";
    }

    _next(from, step) {
      const n = this._options.length;
      for (let i = 1; i <= n; i++) {
        const index = from + step * i;
        if (index < 0 || index >= n) break;
        if (!this._options[index].disabled) return index;
      }
      return from >= 0 && from < n ? from : -1;
    }
    _setActive(index, scroll) {
      this._optionEls?.forEach((el, i) => el.classList.toggle("active", i === index));
      this._active = index;
      if (index < 0) return;
      this._trigger.setAttribute("aria-activedescendant", this._optionEls[index].id);
      if (scroll) {
        const el = this._optionEls[index], list = this._list;
        if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
        else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
      }
    }
    _select(index, notify) {
      const option = this._options[index];
      this._value = option ? option.value : "";
      this._optionEls?.forEach((el, i) => el.setAttribute("aria-selected", String(i === index)));
      if (this._valueEl) {
        this._valueEl.textContent = option ? option.label : (this._config?.placeholder || "请选择");
        this._valueEl.classList.toggle("empty", !option);
      }
      if (notify) this.dispatchEvent(new CustomEvent("value-change", { bubbles: true, composed: true, detail: { value: this._value, label: option?.label ?? "", index } }));
    }
    _choose(index) {
      const option = this._options[index];
      if (!option || option.disabled) return;
      const changed = option.value !== this._value;
      this._select(index, changed);
      this.hide();
      this._trigger.focus();
    }
    _key(event) {
      if (this._config?.disabled === true) return;
      const key = event.key;
      if (!this._open) {
        if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) { event.preventDefault(); this.show(); }
        return;
      }
      const last = this._options.length - 1;
      if (key === "ArrowDown") this._setActive(this._next(this._active, 1), true);
      else if (key === "ArrowUp") this._setActive(this._active < 0 ? this._next(last + 1, -1) : this._next(this._active, -1), true);
      else if (key === "Home") this._setActive(this._next(-1, 1), true);
      else if (key === "End") this._setActive(this._next(last + 1, -1), true);
      else if (key === "PageDown" || key === "PageUp") {
        const step = Math.max(1, Math.floor(this._list.clientHeight / (this._optionEls[0]?.offsetHeight || 32)));
        const target = Math.max(0, Math.min(last, this._active + (key === "PageDown" ? step : -step)));
        this._setActive(this._options[target]?.disabled ? this._next(target, key === "PageDown" ? 1 : -1) : target, true);
      }
      else if (key === "Enter" || key === " ") { if (this._active >= 0) this._choose(this._active); }
      else if (key === "Escape") { event.stopPropagation(); this.hide(); }
      else if (key === "Tab") { this.hide(); return; }
      else if (key.length === 1 && /\S/.test(key)) {
        const start = this._active + 1;
        const order = [...this._options.keys()].map(i => (start + i) % this._options.length);
        const hit = order.find(i => !this._options[i].disabled && this._options[i].label.toLowerCase().startsWith(key.toLowerCase()));
        if (hit !== undefined) this._setActive(hit, true);
      } else return;
      event.preventDefault();
    }
  }
  customElements.define("research-select", ResearchSelect);
})();
