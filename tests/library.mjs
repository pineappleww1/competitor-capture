import test from "node:test";
import assert from "node:assert/strict";
import { hostOf, pageName, productName, projectForHost, siteLabel, validIcon } from "../site.js";
import { clickMarks, stepName, stepResult } from "../recording-state.js";
import { cleanPage, hexColor, mainValues, shortName } from "../component-model.js";
import { describeState } from "../state-difference.js";
import { checkLibrary } from "../archive.js";
import { changes } from "../db.js";

test.after(() => changes.close());

const step = (id, extra = {}) => ({ id, action: "点击 保存", note: "", title: "页面", url: "https://a.example.com/x", at: "2026-12-01T00:00:00.000Z", ...extra });
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("产品名：先信网页自己写的，再从标题里找和网址对得上的那段", () => {
  assert.equal(productName({ siteName: "GitHub", title: "x", host: "github.com" }), "GitHub");
  assert.equal(productName({ title: "订单列表 - Shopline", host: "admin.shopline.com" }), "Shopline");
  assert.equal(productName({ title: "Linear – Plan and build products", host: "linear.app" }), "Linear");
  assert.equal(productName({ title: "工作台 | 飞书", host: "example.feishu.cn" }), "飞书");
  assert.equal(productName({ title: "一个特别特别长而且没有分隔符号的网页标题会被忽略掉", host: "www.notion.so" }), "Notion");
  assert.equal(productName({ title: "", host: "" }), "未命名产品");
  assert.equal(siteLabel("shop.example.com.cn"), "example");
  assert.equal(siteLabel("127.0.0.1:8080"), "127.0.0.1");
  assert.equal(hostOf("https://www.example.com/a"), "example.com");
  assert.equal(hostOf("chrome://extensions"), "");
});

test("同一个网站回到上次存的产品；旧资料没有网站记录时按步骤网址找", () => {
  const flow = steps => ({ modules: [{ flows: [{ steps }] }] });
  const old = { id: "1", ...flow([step("s")]) };
  const known = { id: "2", sites: ["b.example.com"], ...flow([]) };
  assert.equal(projectForHost({ projects: [old, known] }, "a.example.com"), old);
  assert.equal(projectForHost({ projects: [old, known] }, "b.example.com"), known);
  assert.equal(projectForHost({ projects: [old] }, "c.example.com"), null);
});

test("组件来自哪个页面：标题里去掉产品名，没有标题就用路径", () => {
  assert.equal(pageName({ title: "订单列表 - Shopline", url: "https://admin.shopline.com/orders" }, "Shopline"), "订单列表");
  assert.equal(pageName({ title: "Shopline", url: "https://admin.shopline.com/orders" }, "Shopline"), "/orders");
  assert.equal(pageName({ title: "", url: "https://a.com/" }, "A"), "首页");
  assert.equal(pageName({ title: "", url: "https://a.com/%E0%A4%A" }, "A"), "");
  const page = { title: "x", url: "https://a.com/x", spot: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }, shot: uuid(9) };
  assert.deepEqual(cleanPage(page), page);
  assert.deepEqual(cleanPage({ ...page, shot: "../x" }), { title: "x", url: "https://a.com/x" });
  assert.equal(cleanPage({ ...page, url: "javascript:alert(1)" }), null);
});

test("卡片上的组件名不重复类型，自己起的名字不动", () => {
  assert.equal(shortName({ kind: "button", label: "主按钮 · 新建订单" }), "新建订单");
  assert.equal(shortName({ kind: "table", label: "表格 · 5 列" }), "表格 · 5 列");
  assert.equal(shortName({ kind: "button", label: "主按钮 · 新建", title: "我的 · 按钮" }), "我的 · 按钮");
});

test("点击的圈只画在当时那张图上", () => {
  const steps = [step("a", { eventId: "e0" }), step("m", { kind: "manual" }), step("b", { eventId: "e1", click: { x: .1, y: .1, w: .2, h: .1, on: "e0" } }),
    step("c", { eventId: "e2", click: { x: .1, y: .1, w: .2, h: .1, on: "gone" } })];
  assert.deepEqual(clickMarks(steps), [{ x: .1, y: .1, w: .2, h: .1 }, null, null, null]);
  steps[0].imageStatus = "missing";
  assert.deepEqual(clickMarks(steps), [null, null, null, null]);
});

test("步骤名给人看的写法", () => {
  assert.equal(stepName({ kind: "auto", action: "点击 新建订单" }), "点击「新建订单」");
  assert.equal(stepName({ kind: "auto", action: "点击 a → 点击 b" }), "点击 a → 点击 b");
  assert.equal(stepName({ kind: "baseline", action: "自动录制起点" }), "开始的画面");
  assert.equal(stepName({ kind: "manual", action: "", title: "订单" }), "订单");
});

test("页面反馈只留有内容的部分", () => {
  assert.equal(stepResult({ result: "点击后的页面状态 · 未等稳定（后续操作打断） · 早期画面" }), "");
  assert.equal(stepResult({ result: "弹窗 · 新建订单 · 截图时页面仍在变化" }), "弹窗 · 新建订单");
  assert.equal(stepResult({}), "");
});

test("组件数值：色号、单位，去掉没有信息的行", () => {
  assert.equal(hexColor("rgb(51, 85, 221)"), "#3355dd");
  assert.equal(hexColor("rgba(0, 0, 0, 0.5)"), "#000000 50%");
  assert.equal(hexColor("rgba(0, 0, 0, 0)"), "");
  const leaf = value => ({ value, source: "measured", evidence: "x" });
  const rows = mainValues({ kind: "button", label: "x", tokens: { format: 2, kind: "button", parts: { root: { normal:
    { background: leaf("rgb(51, 85, 221)"), radius: leaf(9), shadow: leaf("none"), borderWidth: leaf(0) } } } } });
  assert.deepEqual(rows.map(row => [row.name, row.value]).sort(), [["圆角", "9px"], ["底色", "#3355dd"]].sort());
});

test("点按钮弹出弹窗、网址不变：这一步能存下来", async () => {
  const view = layers => ({ url: "https://a.example.com/", title: "a", heading: "a", layers, snapshot: {} });
  const result = await describeState({ actions: ["点击 新建"], before: view([]) },
    view([{ kind: "弹窗", label: "新建订单", box: { x: .1, y: .1, w: .5, h: .5 } }]), null, null, false);
  assert.equal(result.result, "弹窗 · 新建订单");
});

test("备份保留新字段，坏图标和坏位置不进库", () => {
  const icon = "data:image/png;base64,AAAA";
  const library = extra => ({ format: "competitor-capture-library", version: 1, projects: [{ id: uuid(1), name: "产品", icon, sites: ["a.example.com"], ...extra,
    modules: [{ id: uuid(2), name: "模块", flows: [{ id: uuid(3), name: "录制", completedAt: null, note: "值得学", steps: [
      step(uuid(4), { eventId: "e0" }), step(uuid(5), { eventId: "e1", click: { x: .1, y: .1, w: .1, h: .1, on: "e0" } }), step(uuid(6), { click: { x: 3, y: 0, w: 1, h: 1, on: "e0" } })] }] }] }] });
  const [project] = checkLibrary(library()).projects;
  const [flow] = project.modules[0].flows;
  assert.equal(project.icon, icon);
  assert.deepEqual(project.sites, ["a.example.com"]);
  assert.equal(flow.note, "值得学");
  assert.ok(clickMarks(flow.steps)[0]);
  assert.equal(flow.steps[2].click, undefined);
  assert.equal(checkLibrary(library({ icon: "https://evil.example/x.png" })).projects[0].icon, undefined);
  assert.equal(validIcon('data:image/svg+xml;base64,"><script>'), "");
});
