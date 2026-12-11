// Runs in the isolated world of the page explicitly chosen from the extension popup.
function pickDropdown() {
  globalThis.stopResearchPicker?.();
  const bar = document.createElement("div");
  bar.style.cssText = "all:initial;position:fixed;right:16px;top:16px;z-index:2147483647";
  const shadow = bar.attachShadow({mode:"closed"});
  const panel = document.createElement("div");
  panel.style.cssText = "display:flex;align-items:center;gap:10px;background:#183d33;color:white;font:14px system-ui;padding:12px 16px;border-radius:8px;box-shadow:0 3px 16px #0003";
  const note = document.createElement("span");
  note.textContent = "点开要采集的下拉框";
  const save = document.createElement("button");
  save.textContent = "保存样本";
  save.disabled = true;
  const cancel = document.createElement("button");
  cancel.textContent = "取消";
  for (const button of [save,cancel]) {
    button.type = "button";
    button.style.cssText = "padding:5px 10px;border-radius:4px;border:1px solid #b9c8be;font:inherit;cursor:pointer";
  }
  panel.append(note,save,cancel);
  shadow.append(panel);
  document.documentElement.append(bar);
  const controller = new AbortController();
  const signal = controller.signal;
  let control, timer, stable = "", since = 0, saving = false;
  const visible = el => el?.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden";
  const words = el => (el?.innerText || el?.textContent || "").trim().replace(/\s+/g," ");
  const mask = text => text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,"[邮箱]").replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g,"[手机号]");
  function inspect() {
    if (!visible(control)) return;
    const input = control.matches('[role=combobox]') ? control : control.querySelector('[role=combobox],input');
    const ids = [input,control].filter(Boolean).flatMap(n => [n.getAttribute("aria-controls"),n.getAttribute("aria-owns")]).filter(Boolean);
    const menuSelector = ".ant-select-dropdown,.el-select-dropdown,.ivu-select-dropdown,[role=listbox]";
    const linked = ids.map(id => document.getElementById(id)).find(Boolean);
    let menu = linked?.closest(".ant-select-dropdown,.el-select-dropdown,.ivu-select-dropdown") || linked;
    if (!visible(menu)) {
      const rect = control.getBoundingClientRect();
      const menus = [...document.querySelectorAll(menuSelector)].filter(visible).filter(el => {
        const r = el.getBoundingClientRect();
        return r.right >= rect.left && r.left < rect.right && Math.min(Math.abs(r.top-rect.bottom),Math.abs(r.bottom-rect.top)) <= 48;
      });
      menu = menus[0];
    }
    const native = control.matches("select");
    if (!native && !visible(menu)) return;
    const items = native ? [...control.options] : [...menu.querySelectorAll(".ant-select-item-option,.ant-select-dropdown-menu-item,.el-select-dropdown__item,.ivu-select-item,[role=option],li")].filter(el => visible(el) && !el.parentElement.closest('[role=option],.ant-select-item-option,.ant-select-dropdown-menu-item'));
    const options = items.map(el => mask(words(el) || el.getAttribute("aria-label") || el.title || "")).filter(Boolean);
    if (!options.length) return;
    const label = globalThis.competitorSnapshot.fieldLabel(input || control) || words(control.labels?.[0]) || words(control.closest(".ant-form-item,.ant-legacy-form-item,.el-form-item,.ivu-form-item")?.querySelector("label")) ||
      input?.getAttribute("aria-label") || control.getAttribute("aria-label") || input?.placeholder || "下拉选择";
    const box = control.querySelector(".ant-select-selector,.ant-select-selection,.el-input__wrapper,.ivu-select-selection") || control;
    const css = getComputedStyle(box);
    const a = box.getBoundingClientRect(), b = native ? a : menu.getBoundingClientRect();
    const left = Math.max(0,Math.min(a.left,b.left)), top = Math.max(0,Math.min(a.top,b.top));
    const right = Math.min(innerWidth,Math.max(a.right,b.right)), bottom = Math.min(innerHeight,Math.max(a.bottom,b.bottom));
    if (left >= right || top >= bottom) return;
    return { label:mask(label.replace(/^[*\s]+|[：:\s]+$/g,"")).slice(0,100),options,
      tokens:{accent:getComputedStyle(input || box).outlineColor,border:css.borderTopColor,ink:css.color,paper:css.backgroundColor,
        height:a.height,width:a.width,radius:css.borderRadius,fontSize:css.fontSize},
      bounds:[left/innerWidth,top/innerHeight,right/innerWidth,bottom/innerHeight] };
  }
  function stop() {
    clearInterval(timer);
    controller.abort();
    bar.remove();
    delete globalThis.stopResearchPicker;
    delete globalThis.verifyResearchSample;
  }
  globalThis.stopResearchPicker = stop;
  cancel.onclick = stop;
  document.addEventListener("keydown",e => { if (e.key === "Escape" && !saving) stop(); },{capture:true,signal});
  document.addEventListener("pointerdown",e => {
    if (e.composedPath().includes(bar) || saving) return;
    const el = e.target.closest(".ant-select,.el-select,.ivu-select,select") || e.target.closest('[role=combobox],[aria-haspopup=listbox]');
    control = el;
    stable = "";
    save.disabled = true;
  },{capture:true,signal});
  const signature = sample => JSON.stringify(sample);
  timer = setInterval(() => {
    if (saving) return;
    const sample = inspect();
    const next = signature(sample);
    if (next !== stable) { stable = next; since = performance.now(); }
    save.disabled = !sample || performance.now()-since < 240;
    note.textContent = sample ? sample.label+" · "+sample.options.length+" 项" : "点开要采集的下拉框";
  },100);
  // Prevent outside-click handlers on the host page from closing the observed menu.
  for (const type of ["pointerdown","mousedown","pointerup","mouseup","click"]) {
    window.addEventListener(type,e => {
      if (!e.composedPath().includes(bar)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type !== "click" || saving) return;
      const target = shadow.elementFromPoint(e.clientX,e.clientY);
      if (target === cancel) stop();
      if (target === save && !save.disabled) void capture();
    },{capture:true,signal});
  }
  save.onclick = () => { if (!saving && !save.disabled) void capture(); };
  async function capture() {
    const sample = inspect();
    if (!sample) return;
    saving = true;
    bar.style.visibility = "hidden";
    const verify = () => signature(inspect()) === signature(sample);
    globalThis.verifyResearchSample = verify;
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const result = await chrome.runtime.sendMessage({type:"save-ui-sample",sample});
      if (!result?.ok) throw new Error(result?.error || "采集失败，请重新打开下拉框。");
      stop();
    } catch (err) {
      saving = false;
      bar.style.visibility = "visible";
      note.textContent = err.message;
      clearInterval(timer);
      save.disabled = false;
    }
  }
}
pickDropdown();
