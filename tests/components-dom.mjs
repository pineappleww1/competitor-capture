// Runs the component page scripts in headless Chromium (same approach as snapshot-dom.mjs).
// Skipped when no Chromium is found; set CHROME_PATH to a Chrome / chrome-headless-shell binary to run it elsewhere.
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(cache)) return null;
  for (const dir of readdirSync(cache).filter(d => d.startsWith("chromium_headless_shell-")).sort().reverse()) {
    for (const arch of readdirSync(join(cache, dir))) {
      const bin = join(cache, dir, arch, "chrome-headless-shell");
      if (existsSync(bin)) return bin;
    }
  }
  return null;
}
const chrome = findChrome();
const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const scripts = [read("component-rules.js"), read("component-spec.js"), read("select-component.js"),
].map(code => `<script>${code}</script>`).join("");

// The page body ends by writing a JSON result into <pre id=out>; the async part runs under a virtual time budget.
function run(body, script) {
  const dir = mkdtempSync(join(tmpdir(), "components-dom-"));
  try {
    writeFileSync(join(dir, "page.html"), `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}${scripts}
      <pre id="out"></pre><script>(async () => { const out = await (async () => { ${script} })();
      document.getElementById("out").textContent = JSON.stringify(out); })().catch(e => { document.getElementById("out").textContent = JSON.stringify({error:String(e)}); });</script></body></html>`);
    const html = execFileSync(chrome, ["--headless", "--no-sandbox", "--disable-gpu", "--window-size=1200,900", "--virtual-time-budget=5000",
      `--user-data-dir=${join(dir, "profile")}`, "--dump-dom", "file://" + join(dir, "page.html")],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000 });
    const json = html.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1]
      .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return JSON.parse(json);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const skip = !chrome && "no Chromium";

test("A3 主色：primaryButton 在真实页面上跳过幽灵、危险、禁用的主按钮", { skip }, () => {
  const out = run(`<style>.ant-btn-primary{background:#1890ff}.ghost{background:#13c2c2}.danger{background:#ff4d4f}.real{background:#722ed1}</style>
    <button class="ant-btn ant-btn-primary ant-btn-background-ghost ghost">幽灵</button>
    <button class="ant-btn ant-btn-primary ant-btn-dangerous danger">删除</button>
    <button class="ant-btn ant-btn-primary" disabled>已提交</button>
    <button class="ant-btn ant-btn-primary real">新建</button>`, `
    const R = globalThis.researchRules;
    const visible = el => el.getBoundingClientRect().width > 0;
    const primary = R.primaryButton(document, visible);
    const grey = { option: { selected: { color: { value: "rgba(0, 0, 0, 0.85)" } } }, trigger: { focus: { border: { value: "rgb(217, 217, 217)" } } } };
    return { primary, accent: R.pickAccent(R.accentCandidates(grey, primary)) };`);
  assert.equal(out.primary.value, "rgb(114, 46, 209)");
  assert.equal(out.accent.value, "rgb(114, 46, 209)");
  assert.equal(out.accent.from, "primary-button");
});

test("带引号的字体能正确渲染，样式值不能注入属性", { skip }, () => {
  const out = run(`<research-spec id="s"></research-spec>`, `
    const el = document.getElementById("s");
    el.view = "demo";
    const m = v => ({ value: v, source: "measured" });
    el.config = { kind: "button", texts: ["新建"], tokens: { format: 2, parts: { root: { normal: {
      fontFamily: m('"PingFang SC", "Microsoft YaHei", sans-serif'), background: m("rgb(24, 144, 255)"), color: m("rgb(255, 255, 255)"),
      height: m(32), radius: m(2), padding: m("4px 15px") } } } } };
    const unit = el.shadowRoot.querySelector(".el");
    const cs = getComputedStyle(unit);
    const evil = document.createElement("research-spec");
    document.body.append(evil);
    evil.view = "demo";
    evil.config = { kind: "tag", texts: ["x"], tokens: { format: 2, parts: { root: { normal: {
      fontFamily: m('a" onmouseover="alert(1)'), background: m("url(https://evil.invalid/x)"), color: m("rgb(1, 2, 3)") } } } } };
    const e = evil.shadowRoot.querySelector(".el");
    return { font: cs.fontFamily, bg: cs.backgroundColor, height: cs.height, color: cs.color,
      evilAttrs: e.getAttributeNames(), evilBg: getComputedStyle(e).backgroundImage, evilColor: getComputedStyle(e).color };`);
  assert.match(out.font, /PingFang SC/);
  assert.match(out.font, /sans-serif/);
  assert.equal(out.bg, "rgb(24, 144, 255)");
  assert.equal(out.height, "32px");
  assert.equal(out.color, "rgb(255, 255, 255)");
  assert.deepEqual(out.evilAttrs.sort(), ["class", "style"]);
  assert.equal(out.evilBg, "none");
  assert.equal(out.evilColor, "rgb(1, 2, 3)");
});

test("research-select 挡掉外部传入的 url / expression / var", { skip }, () => {
  const out = run(`<research-select id="f"></research-select>`, `
    const f = document.getElementById("f");
    f.config = { label: "x", options: ["a", "b"], tokens: { accent: "url(https://evil.invalid/a)", paper: "var(--x)", border: "rgb(1, 2, 3)",
      ink: "red;background:url(x)", height: 40, width: 220, radius: 2, fontSize: 14 } };
    const style = f.shadowRoot.querySelector("style").textContent;
    const t = getComputedStyle(f.shadowRoot.querySelector(".trigger"));
    return { hasUrl: /url\\(/.test(style), hasVar: /var\\(--x\\)/.test(style), border: t.borderTopColor, height: t.height, bg: t.backgroundColor };`);
  assert.equal(out.hasUrl, false);
  assert.equal(out.hasVar, false);
  assert.equal(out.border, "rgb(1, 2, 3)");
  assert.equal(out.height, "40px");
  assert.equal(out.bg, "rgb(255, 255, 255)");
});

// ---- 采集器本身：在固定页面上点选并保存，后台用替身接收样本 ----
const picker = `<script>
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (o) { const s = attach.call(this, { ...o, mode: "open" }); if (!window.pickBar) window.pickBar = s; return s; };
  window.reply = { ok: true }; window.saved = [];
  window.chrome = { runtime: { sendMessage: async m => { window.saved.push(m.sample); return window.reply; } } };
  // --dump-dom paints no frames under a virtual time budget.
  window.requestAnimationFrame = f => setTimeout(() => f(performance.now()), 16); window.cancelAnimationFrame = clearTimeout;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const pick = el => { for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) el.dispatchEvent(new (type.startsWith("p") ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true })); };
  const pressSave = () => { const b = [...pickBar.querySelectorAll("button")].find(x => x.textContent === "收进组件库"); const r = b.getBoundingClientRect();
    pickBar.host.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, clientX: r.x + 5, clientY: r.y + 5 })); };
</script><script>${read("component-rules.js")}</script><script>${read("snapshot.js")}</script><script>${read("component-picker.js")}</script>`;

test("悬停色按网页真实层叠计算：简写、变量、优先级、嵌套都算，采完不留痕迹", { skip }, () => {
  const out = run(`<style>:root{--hover:#40a9ff}
    .ant-btn{background:#fff;color:#333;border:1px solid #ddd;transition:all .3s}
    .ant-btn-primary{background:#1890ff;color:#fff;--own:#0958d9}
    .ant-btn-primary:hover{background:var(--hover);border-color:var(--own)}
    .ant-btn:hover{background:#fff;border-color:#40a9ff}
    .ant-btn-primary:hover{color:#fff}
    .ant-btn:not(:hover){letter-spacing:0}
    .nested{background:#eee;&:hover{@media all{background:#abcdef}}}
    .ant-btn[disabled]{background:#f5f5f5}</style>
    <button class="ant-btn ant-btn-primary" id="a">新建</button><button class="ant-btn nested" id="b">嵌套</button>${picker}`, `
    const rules = () => document.styleSheets[0].cssRules.length, n = rules(), html = a.outerHTML;
    pick(a); await wait(600); pressSave(); await wait(900);
    return { hover: saved[0].tokens.parts.root.hover, disabled: saved[0].tokens.parts.root.disabled, sameRules: rules() === n, sameHtml: a.outerHTML === html,
      left: Boolean(document.querySelector("[data-research-state]")) };`);
  // .ant-btn:hover 写在后面，优先级相同，按层叠规则应由它决定底色与边框。
  assert.equal(out.hover.background.value, "rgb(255, 255, 255)");
  assert.equal(out.hover.background.evidence, "样式规则 .ant-btn:hover");
  assert.equal(out.disabled.background.value, "rgb(245, 245, 245)");
  assert.deepEqual([out.sameRules, out.sameHtml, out.left], [true, true, false]);
  const later = run(`<style>:root{--hover:#40a9ff}.ant-btn{background:#fff;transition:all .3s}.ant-btn:hover{background:#fff;border-color:#40a9ff}
    .ant-btn-primary{background:#1890ff;color:#fff;--own:#0958d9}.ant-btn-primary:hover{background:var(--hover);border-color:var(--own)}</style>
    <button class="ant-btn ant-btn-primary" id="a">新建</button>${picker}`, `
    pick(a); await wait(600); pressSave(); await wait(900); return saved[0].tokens.parts.root.hover;`);
  assert.equal(later.background.value, "rgb(64, 169, 255)");
  assert.equal(later.background.evidence, "样式规则 .ant-btn-primary:hover");
  assert.equal(later.border.value, "rgb(9, 88, 217)");
  const nested = run(`<style>.nested{background:#eee;&:hover{@media all{background:#abcdef}}}</style><button class="nested" id="b">嵌套</button>${picker}`, `
    pick(b); await wait(600); pressSave(); await wait(900); return saved[0].tokens.parts.root.hover;`);
  assert.equal(nested.background.value, "rgb(171, 205, 239)");
});

test("Element Plus 下拉框：内阴影画的边框、外层面板、占位文字和主题主色都取到", { skip }, () => {
  const out = run(`<style>:root{--el-color-primary:#409eff}.el-select__wrapper{display:flex;width:240px;height:32px;border-radius:4px;background:#fff;box-shadow:0 0 0 1px #dcdfe6 inset;font-size:14px}
    .is-transparent{color:#a8abb2}.el-popper{position:absolute;top:44px;left:8px;width:238px;background:#fff;border:1px solid #e4e7ed;border-radius:4px;box-shadow:0 0 12px rgba(0,0,0,.12)}
    ul{list-style:none;margin:0;padding:6px 0}li{height:34px}</style>
    <div class="el-select" id="s" style="width:240px"><div class="el-select__wrapper"><input role="combobox" aria-controls="list" style="width:11px;border:0"><div class="el-select__selected-item el-select__placeholder is-transparent"><span>请选择阶段</span></div></div></div>
    <div class="el-popper"><div class="el-select-dropdown"><ul id="list" role="listbox"><li class="el-select-dropdown__item" role="option">初步接洽</li><li class="el-select-dropdown__item" role="option">赢单</li></ul></div></div>${picker}`, `
    pick(s.firstElementChild); await wait(600); pressSave(); await wait(1500); return saved[0];`);
  const { trigger, panel } = out.tokens.parts;
  assert.equal(trigger.normal.border.value, "rgb(220, 223, 230)");
  assert.equal(trigger.normal.borderWidth.value, 1);
  assert.equal(trigger.normal.radius.value, 4);
  assert.equal(trigger.normal.placeholder.value, "rgb(168, 171, 178)");
  assert.equal(panel.normal.background.value, "rgb(255, 255, 255)");
  assert.equal(panel.normal.border.value, "rgb(228, 231, 237)");
  assert.equal(panel.normal.padding.value, "6px 0px");
  assert.equal(out.tokens.accent.value, "#409eff");
  assert.equal(out.placeholder, "请选择阶段");
  assert.deepEqual(out.options, ["初步接洽", "赢单"]);
});

test("保存失败的原因一直留在工具条上，直到重新点选", { skip }, () => {
  const out = run(`<button id="a">新建</button>${picker}`, `
    reply = { ok: false, error: "测试原因" }; const text = () => pickBar.querySelector("span").textContent;
    pick(a); await wait(600); pressSave(); await wait(1500); const failed = text(); pick(a); await wait(400); return { failed, again: text() };`);
  assert.equal(out.failed, "没收进去：测试原因");
  assert.ok(!out.again.includes("没收进去"));
});
