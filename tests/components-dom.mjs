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
