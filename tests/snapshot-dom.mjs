// Runs snapshot.js in headless Chromium against fixed pages. Skipped when no Chromium is found;
// set CHROME_PATH to a Chrome / chrome-headless-shell binary to run it elsewhere.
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
  for (const dir of readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse()) {
    for (const arch of readdirSync(join(cache, dir))) {
      const bin = join(cache, dir, arch, "chrome-headless-shell");
      if (existsSync(bin)) return bin;
    }
  }
  return null;
}
const chrome = findChrome();
const source = readFileSync(new URL("../snapshot.js", import.meta.url), "utf8");

function capture(body) {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-dom-"));
  try {
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;font:14px sans-serif} header{height:48px} aside{position:fixed;left:0;top:48px;width:180px}
      main{margin-left:200px} span,label{margin-right:8px}</style></head><body>${body}
      <script>${source}</script>
      <script>const s = globalThis.competitorSnapshot;
        const nav = [...document.querySelectorAll("[data-probe]")].map(el => [el.dataset.probe, Boolean(s.isNavigation?.(el))]);
        document.body.insertAdjacentHTML("beforeend", "<pre id=out></pre>");
        document.getElementById("out").textContent = JSON.stringify({snap: s.capture(false), nav});</script></body></html>`;
    writeFileSync(join(dir, "page.html"), page);
    const html = execFileSync(chrome, ["--headless", "--no-sandbox", "--disable-gpu", "--window-size=1400,1000",
      `--user-data-dir=${join(dir, "profile")}`, "--dump-dom", "file://" + join(dir, "page.html")],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000 });
    const json = html.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1]
      .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return JSON.parse(json);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const shell = `<header class="ant-layout-header"><input placeholder="搜客资"></header>
  <aside class="ant-layout-sider"><ul class="ant-menu ant-menu-root" role="menu" data-probe="sidebar">
    <li role="menuitem">首页</li><li role="menuitem">寻客宝</li><li role="menuitem">CRM</li></ul></aside>`;

test("4 · form selects are fields, not filters; the top bar search is not a page field", { skip: !chrome && "no Chromium" }, () => {
  const { snap } = capture(`${shell}<main><form class="ant-form">
    <div class="ant-form-item"><label class="ant-form-item-required" for="n">商机名称</label><input id="n"></div>
    <div class="ant-form-item"><label class="ant-form-item-required">当前销售阶段</label>
      <div class="ant-select"><input role="combobox" aria-label="当前销售阶段" value=""><span class="ant-select-selection-item">初步接洽 10%</span></div></div>
    <div class="ant-form-item"><label>销售阶段模板</label><select aria-label="销售阶段模板"><option>预设模板</option></select></div>
    <div class="ant-form-item"><label>客户类型</label><div role="radiogroup" aria-label="客户类型">
      <label><input type="radio" checked aria-checked="true">个人</label><label><input type="radio">企业</label></div></div>
  </form></main>`);
  assert.deepEqual(snap.filters, []);
  assert.ok(snap.fields.some((f) => f.label === "当前销售阶段"));
  assert.ok(!snap.fields.some((f) => f.label === "搜客资"));
  assert.equal(snap.rules, 2);
});

test("4 · selects in a search bar above a list stay filters", { skip: !chrome && "no Chromium" }, () => {
  const { snap } = capture(`${shell}<main><form class="ant-form ant-form-inline search-form">
    <div class="ant-form-item"><label>负责人</label><select aria-label="负责人"><option>全部</option></select></div></form></main>`);
  assert.deepEqual(snap.filters.map((f) => f.label), ["负责人"]);
});

test("11 · every \"label + a row of text or checkboxes\" filter row is recorded", { skip: !chrome && "no Chromium" }, () => {
  const { snap } = capture(`${shell}<main><div class="list-header">
    <div class="filter-row"><span>资源范围：</span><span class="item active">我负责的</span><span class="item">全部</span><span class="item">我参与的</span></div>
    <div class="line"><div class="title">预计成交时间：</div><div class="opts"><a>全部</a><a>今天</a><a>本周</a><a>本月</a><a>自定义</a></div></div>
    <div class="line"><div class="title">最近跟进时间：</div><div class="opts"><a class="cur">全部</a><a>今天</a><a>三天内</a></div></div>
    <div class="line"><span class="title">输单原因</span><div class="ant-checkbox-group">
      <label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox"></span><span>价格太高</span></label>
      <label class="ant-checkbox-wrapper ant-checkbox-wrapper-checked"><span class="ant-checkbox ant-checkbox-checked"><input type="checkbox" checked></span><span>竞品</span></label>
      <label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox"></span><span>其他</span></label></div></div>
    <div class="line">号码活跃度：<label><input type="checkbox">活跃</label><label><input type="checkbox">一般</label><label><input type="checkbox">沉默</label></div>
    <div class="line"><div>当前销售阶段：</div><div><span class="ant-tag ant-tag-checkable">初步接洽</span><span class="ant-tag ant-tag-checkable">需求确定</span><span class="ant-tag ant-tag-checkable">赢单</span><span class="ant-tag ant-tag-checkable">输单</span></div></div>
  </div><table><tr><th>商机名称</th><th>金额</th></tr><tr><td>名称：</td><td>A</td><td>B</td></tr></table>
  <div class="ant-descriptions"><div>客户：</div><div>A</div><div>B</div></div></main>`);
  const byLabel = Object.fromEntries(snap.filters.map((f) => [f.label, f]));
  assert.deepEqual(Object.keys(byLabel).sort(), ["资源范围", "预计成交时间", "最近跟进时间", "输单原因", "号码活跃度", "当前销售阶段"].sort());
  assert.deepEqual(byLabel["资源范围"].selected, ["我负责的"]);
  assert.deepEqual(byLabel["预计成交时间"].options, ["全部", "今天", "本周", "本月", "自定义"]);
  assert.deepEqual(byLabel["最近跟进时间"].selected, ["全部"]);
  assert.deepEqual(byLabel["输单原因"].selected, ["竞品"]);
  assert.deepEqual(byLabel["当前销售阶段"].options, ["初步接洽", "需求确定", "赢单", "输单"]);
});

test("10 · the side navigation is not a dropdown: no menu options from it", { skip: !chrome && "no Chromium" }, () => {
  const { snap, nav } = capture(`${shell}<main><div class="ant-select-dropdown" role="listbox" aria-label="跟进状态" data-probe="dropdown">
    <div role="option">未跟进</div><div role="option">跟进中</div></div></main>`);
  assert.deepEqual(nav, [["sidebar", true], ["dropdown", false]]);
  assert.deepEqual(snap.menus.map((m) => m.options), [["未跟进", "跟进中"]]);
});

test("shadcn / Base UI forms: chosen value, placeholder, decorative star and dialog selects", { skip: !chrome && "no Chromium" }, () => {
  const row = (label, control) => `<div data-slot="form-item" role="group">${label}${control}</div>`;
  const { snap } = capture(`<main>商机</main><div role="dialog"><h2>新建商机</h2><form>
    ${row('<label for="n"><span>Name<span aria-hidden="true"> *</span></span></label>', '<input id="n" value="测试">')}
    ${row('<label id="c"><span>Company<span aria-hidden="true"> *</span></span></label>', '<button type="button" role="combobox" aria-labelledby="c" class="data-placeholder:text-muted-foreground"><span class="text-muted-foreground">Search</span></button>')}
    ${row('<label id="s"><span>Stage<span aria-hidden="true"> *</span></span></label>', '<button type="button" role="combobox" aria-labelledby="s"><span data-slot="select-value">Opportunity</span><span aria-hidden="true">v</span></button>')}
    ${row("<label>Contacts</label>", '<input role="combobox" placeholder="Search">')}</form></div>`);
  const by = Object.fromEntries(snap.fields.map((f) => [f.label, [f.value, f.required]]));
  assert.deepEqual(by, { Name: ["测试", true], Company: ["", true], Stage: ["Opportunity", true], Contacts: ["", false] });
  assert.deepEqual(snap.filters, []);
});

test("Element Plus select: the shown option is the value, the placeholder is not", { skip: !chrome && "no Chromium" }, () => {
  const select = (inner) => `<div class="el-form-item is-required"><label class="el-form-item__label">阶段${inner.length % 97}</label><div class="el-select"><div class="el-select__wrapper">
    <div class="el-select__selected-item el-select__input-wrapper"><input role="combobox" value=""></div>${inner}</div></div></div>`;
  const { snap } = capture(`<main><form>${select('<div class="el-select__selected-item el-select__placeholder is-transparent"><span>请选择</span></div>')}
    ${select('<div class="el-select__selected-item el-select__placeholder"><span>赢单</span></div>')}</form></main>`);
  assert.deepEqual(snap.fields.map((f) => f.value), ["", "赢单"]);
  assert.ok(snap.fields.every((f) => f.required));
});
