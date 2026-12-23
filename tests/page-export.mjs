import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compressRefs, organizePages, pageFiles } from "../page-analysis.js";
import { describeState } from "../state-difference.js";

// A list → new-opportunity form → detail recording, shaped like an old (pre-fix) export.
const host = "https://crm.example.invalid";
const listSnap = (scope) => ({
  breadcrumb: ["首页", "商机"],
  fields: [{ label: "搜客资", type: "text", value: "" }],
  filters: [{ label: "资源范围", options: [], selected: [scope] }],
  tables: [{ headers: ["商机名称"], rows: [["旧商机"]], visibleRows: 1, total: "共 1 条" }],
});
const formFields = (name, amount, stage) => [
  { label: "商机名称", type: "text", value: name, required: true },
  { label: "预计成交金额(¥)", type: "text", value: amount, required: true },
  { label: "销售阶段模板", type: "search", value: "预设模板", required: true },
  { label: "当前销售阶段", type: "search", value: stage, required: true },
];
const formSnap = (name, amount, stage) => ({
  breadcrumb: ["首页", "商机", "新建商机"],
  fields: formFields(name, amount, stage),
  // Old snapshots listed the form's selects as filters as well.
  filters: [{ label: "销售阶段模板", options: [], selected: ["预设模板"] }, { label: "当前销售阶段", options: [], selected: [stage] }],
});
export function fixture() {
  const steps = [
    { action: "", kind: "baseline", url: host + "/crm/sj/list", result: "", snapshot: listSnap("我负责的") },
    { action: "点击 清除", url: host + "/crm/sj/list", result: "筛选 · 资源范围：我负责的→全部", snapshot: listSnap("全部"),
      changes: { filters: [{ label: "资源范围", from: ["我负责的"], to: ["全部"] }] } },
    { action: "点击 新建", url: host + "/crm/new/sj", result: "跳转 · 新建商机", snapshot: formSnap("", "", "初步接洽 10%"),
      changes: {
        navigation: { from: host + "/crm/sj/list", to: host + "/crm/new/sj" },
        // What an older recorder produced by comparing the list with the form.
        fields: [{ label: "商机名称", from: "", to: "列表里的值" }],
        filters: [{ label: "资源范围", from: ["全部"], to: [] }],
        tables: [{ index: 0, from: { total: "共 1 条" }, to: { total: "" } }],
      } },
    { action: "点击 预计成交金额(¥)（输入框）", url: host + "/crm/new/sj", result: "填写 · 预计成交金额(¥)=111.00",
      snapshot: formSnap("", "111.00", "初步接洽 10%"), changes: { fields: [{ label: "预计成交金额(¥)", from: "", to: "111.00" }] } },
    { action: "点击 当前销售阶段（下拉）", url: host + "/crm/new/sj", result: "筛选 · 当前销售阶段：初步接洽 10%→方案报价 40%",
      snapshot: formSnap("", "111.00", "方案报价 40%"),
      changes: { filters: [{ label: "当前销售阶段", from: ["初步接洽 10%"], to: ["方案报价 40%"] }] } },
    { action: "点击 商机名称（输入框）", url: host + "/crm/new/sj", result: "填写 · 商机名称=11", note: "测试数据",
      snapshot: formSnap("11", "111.00", "方案报价 40%"), changes: { fields: [{ label: "商机名称", from: "", to: "11" }] } },
    { action: "点击 保 存", url: host + "/crm/sj/detail/a1b2c3d4e5f6a7b8", result: "跳转 · 商机详情", imageStatus: "missing",
      snapshot: { breadcrumb: ["首页", "商机", "商机详情"], fields: [] },
      changes: { navigation: { from: host + "/crm/new/sj", to: host + "/crm/sj/detail/a1b2c3d4e5f6a7b8" } } },
  ];
  return { id: "p1", name: "竞品", modules: [{ id: "m1", name: "CRM", flows: [{ id: "f1", name: "商机", goal: "新建一条商机", steps }] }] };
}
// The shape page-analysis receives from project-export: refs, image paths.
function exported() {
  const project = fixture();
  for (const [m, module] of project.modules.entries())
    for (const [f, flow] of module.flows.entries())
      flow.steps = flow.steps.map((step, i) => {
        const ref = `M00${m + 1}-F00${f + 1}-S${String(i + 1).padStart(3, "0")}`;
        const image = step.imageStatus === "missing" ? null : `modules/${ref}.png`;
        return { ...step, id: ref, ref, image, aiImage: image && `ai/${ref}.jpg` };
      });
  return project;
}
const pageMd = (project, title) => {
  const files = pageFiles(project);
  const pages = JSON.parse(files[0].data).pages;
  const page = pages.find((p) => p.title === title);
  return { page, pages, text: files.find((f) => f.path === `页面包/${page.id}/page.md`).data };
};
const section = (text, heading) => {
  const start = text.indexOf("\n## " + heading);
  if (start < 0) return "";
  const end = text.indexOf("\n## ", start + 4);
  return text.slice(start, end < 0 ? undefined : end);
};

test("1 · page.md has a step-by-step table: ref, action, feedback, image, snapshot", () => {
  const { text } = pageMd(exported(), "新建商机");
  const log = section(text, "逐步记录");
  assert.match(log, /\| 编号 \| 操作 \| 页面反馈 \| 截图 \| 快照 \|/);
  assert.match(log, /\| M001-F001-S003 \| 新建 \| 跳转 · 新建商机 \| 有 \| 旧版 \|/);
  assert.match(log, /\| S004 \| 预计成交金额\(¥\)（输入框） \| 填写 · 预计成交金额\(¥\)=111.00 \| 有 \| 旧版 \|/);
  assert.match(log, /\| S006 \| 商机名称（输入框）（笔记：测试数据） \|/);
  const detail = section(pageMd(exported(), "商机详情").text, "逐步记录");
  assert.match(detail, /\| M001-F001-S007 \| 保 存 \| 跳转 · 商机详情 \| 无 \| 旧版 \|/);
});

// Four flows that each open the form from the list and fill it in: 40 steps, 32 on the form page.
function longRecording() {
  const flows = [];
  for (let f = 1; f <= 4; f++) {
    const steps = [{ action: "", url: host + "/crm/sj/list", result: "", snapshot: listSnap("全部") }];
    for (let i = 2; i <= 10; i++) steps.push({
      action: i === 2 ? "点击 新建" : `点击 字段${i}（输入框）`, url: host + "/crm/new/sj",
      result: i === 2 ? "跳转 · 新建商机" : "界面局部变化",
      snapshot: { ...formSnap(i > 5 ? "11" : "", i > 3 ? "111.00" : "", i > 7 ? "方案报价 40%" : "初步接洽 10%"),
        buttons: ["取 消", "保 存", "添加产品"],
        tables: [{ headers: ["产品名称", "产品编号", "规格属性", "单位", "单价(元)", "数量", "小计(元)", "备注", "操作"], rows: [], empty: "暂无数据" }] },
      changes: i === 2 ? { navigation: { from: host + "/crm/sj/list", to: host + "/crm/new/sj" } } : undefined,
    });
    flows.push({ id: "f" + f, name: "商机" + f, steps });
  }
  const project = { id: "p", name: "竞品", modules: [{ id: "m", name: "CRM", flows }] };
  for (const [f, flow] of flows.entries())
    flow.steps = flow.steps.map((step, i) => {
      const ref = `M001-F00${f + 1}-S${String(i + 1).padStart(3, "0")}`;
      return { ...step, ref, image: `modules/${ref}.png`, aiImage: `ai/${ref}.jpg` };
    });
  return project;
}
const formPageSize = (project, options) => {
  const files = pageFiles(project, options);
  const page = JSON.parse(files[0].data).pages.find((p) => p.title === "新建商机");
  return Buffer.byteLength(files.find((f) => f.path === `页面包/${page.id}/page.md`).data);
};

test("2 · refs collapse into ranges within one flow, without losing any step", () => {
  assert.equal(compressRefs(["M002-F010-S004", "M002-F010-S005", "M002-F010-S006", "M002-F010-S009", "M002-F011-S001", "X"]),
    "M002-F010-S004~S006、M002-F010-S009、M002-F011-S001、X");
  const project = exported();
  const flow = project.modules[0].flows[0];
  const form = flow.steps[3];
  flow.steps.splice(4, 0, ...Array.from({ length: 20 }, (_, i) => ({ ...form, ref: `M001-F001-S1${String(i).padStart(2, "0")}`, changes: undefined })));
  const { text } = pageMd(project, "新建商机");
  assert.match(text, /步骤：M001-F001-S003~S006、M001-F001-S100~S119/);
  assert.match(section(text, "字段"), /商机名称 · text · 必填（M001-F001-S003~S006、M001-F001-S100~S119）/);
  assert.ok(!text.includes("M001-F001-S101、"));
});

test("2 · a long recording gives a clearly smaller page.md than the uncompressed layout", () => {
  const before = formPageSize(longRecording(), { compact: false });
  const after = formPageSize(longRecording());
  assert.ok(after < before * 0.6, `${after} 字节，未压缩 ${before} 字节`);
  // A short page grows a little because of the step table, but not by much.
  const short = formPageSize(exported()), shortBefore = formPageSize(exported(), { compact: false });
  assert.ok(short < shortBefore * 1.1, `${short} 字节，未压缩 ${shortBefore} 字节`);
});

test("3 · values present on entry are defaults; values filled from empty are test values", () => {
  const { text } = pageMd(exported(), "新建商机");
  const defaults = section(text, "字段值 · 默认值");
  const tests = section(text, "字段值 · 测试值");
  assert.match(defaults, /当前销售阶段 = 初步接洽 10%（M001-F001-S003）/);
  assert.match(defaults, /商机名称 = （空）（M001-F001-S003）/);
  assert.match(tests, /预计成交金额\(¥\) = 111.00（M001-F001-S004~S006）/);
  assert.match(tests, /商机名称 = 11（M001-F001-S006）/);
  assert.ok(!defaults.includes("111.00") && !tests.includes("初步接洽"));
  assert.ok(!text.includes("## 已记录字段值"));
  // The cross-page comparison of the list with the form is not a test value.
  assert.ok(!text.includes("列表里的值"));
});

test("3 · a field entered with different values on two visits is marked as undecided", () => {
  const project = exported();
  const flow = project.modules[0].flows[0];
  const again = [flow.steps[1], { ...flow.steps[2], ref: "M001-F001-S020", snapshot: formSnap("", "", "需求确定 30%") }];
  flow.steps.push(...again.map((s, i) => ({ ...s, ref: s.ref.replace(/S\d+$/, "S02" + i) })));
  const defaults = section(pageMd(project, "新建商机").text, "字段值 · 默认值");
  assert.match(defaults, /当前销售阶段 = 需求确定 30%（M001-F001-S021）（各次进入看到的值不同，默认值待确认）/);
});

test("4 · selects of an old form snapshot are fields, not filters", () => {
  const { text, page } = pageMd(exported(), "新建商机");
  assert.equal(section(text, "筛选"), "");
  assert.ok(page.changes.every((c) => !c.filters?.length));
  assert.match(section(text, "字段值 · 其他"), /当前销售阶段 = 方案报价 40%/);
  // A list page without required fields keeps its filters.
  assert.match(section(pageMd(exported(), "商机").text, "筛选"), /资源范围 · 已选 我负责的/);
});

test("9 · leaving names the screen it left from and the step whose action led away", () => {
  const { text, pages } = pageMd(exported(), "商机");
  const form = pages.find((p) => p.title === "新建商机");
  assert.match(section(text, "离开"), new RegExp(`- 从 M001-F001-S002 的画面，经过 M001-F001-S003 的操作「新建」，去了 ${form.id}`));
  assert.ok(!/离开[^\n]*清除/.test(text));
  const formText = pageMd(exported(), "新建商机").text;
  assert.match(section(formText, "进入"), /- 从 P\d+ 的 M001-F001-S002 画面，经过 M001-F001-S003 的操作「新建」进入/);
  assert.match(section(formText, "离开"), /经过 M001-F001-S007 的操作「保 存」，去了 P\d+/);
});

test("12 · the step that lands on another page keeps no field, filter or table changes", async () => {
  const { page } = pageMd(exported(), "新建商机");
  const landing = page.changes.find((c) => c.ref === "M001-F001-S003");
  assert.equal(landing.crossPage, true);
  assert.equal(landing.fields, undefined);
  assert.equal(landing.filters, undefined);
  assert.equal(landing.tables, undefined);
  const view = (url) => ({ url, title: "CRM", layers: [], snapshot: { fields: [{ label: "名称", value: url }], filters: [] } });
  const { changes } = await describeState({ before: view(host + "/a"), actions: ["点击 新建"] }, view(host + "/b"), null, null, false);
  assert.equal(changes.crossPage, true);
  assert.equal(changes.fields, undefined);
});

// Minimal IndexedDB for readState(): an empty library without UI samples.
function fakeIndexedDB() {
  const request = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess?.()); return r; };
  const db = { transaction: () => ({ objectStore: () => ({ get: () => request({ projects: [], uiSamples: [] }) }) }) };
  return { open: () => request(db) };
}
function unzip(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const files = new Map();
  for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
    const size = view.getUint32(at + 18, true), nameLength = view.getUint16(at + 26, true);
    const name = new TextDecoder().decode(buffer.subarray(at + 30, at + 30 + nameLength));
    files.set(name, new TextDecoder().decode(buffer.subarray(at + 30 + nameLength, at + 30 + nameLength + size)));
    at += 30 + nameLength + size;
  }
  return files;
}

test("8 · the archive root carries the reader guide, the analysis guide, two templates and the sample", async () => {
  globalThis.indexedDB = fakeIndexedDB();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(readFileSync(fileURLToPath(url)));
  try {
    const { exportProject, AI_DOCS } = await import("../project-export.js");
    const project = fixture();
    for (const step of project.modules[0].flows[0].steps) step.imageStatus = "missing";
    const { blob } = await exportProject(project);
    const files = unzip(new Uint8Array(await blob.arrayBuffer()));
    assert.deepEqual(AI_DOCS, ["读我.md", "AI分析指南.md", "模板-页面卡.md", "模板-原型规划.md", "示例-页面卡.md"]);
    for (const name of AI_DOCS)
      assert.equal(files.get(name), readFileSync(new URL("../ai-docs/" + name, import.meta.url), "utf8"), name);
    assert.equal(files.get("项目索引.md").split("\n")[2], "AI 请先读《读我.md》。");
    const json = JSON.parse(files.get("project.json"));
    const landing = json.project.modules[0].flows[0].steps[2];
    assert.equal(landing.changes.crossPage, true);
    assert.equal(landing.changes.fields, undefined);
  } finally {
    globalThis.fetch = realFetch;
    (await import("../db.js")).changes.close();
  }
});

test("values typed just before Save are test values of the form page, though Save leaves it", async () => {
  const field = (label, value) => ({ label, type: "text", value, required: true });
  const snap = (name, stage) => ({ rules: 2, fields: [field("商机名称", name), field("阶段", stage)], filters: [], tables: [] });
  const list = { rules: 2, fields: [], filters: [], tables: [] };
  const view = (url, snapshot) => ({ url, title: "", heading: "", layers: [], snapshot });
  const saved = await describeState({ actions: ["点击 保存"], previousSnapshot: snap("", "初步接洽"), before: view(host + "/new", snap("测试商机", "赢单")) },
    view(host + "/list", list), null, null, false);
  assert.deepEqual(saved.changes.entered, [{ label: "商机名称", from: "", to: "测试商机" }, { label: "阶段", from: "初步接洽", to: "赢单" }]);
  const step = (n, url, snapshot, extra) => ({ ref: "M001-F001-S00" + n, kind: "auto", url: host + url, action: "点击 新建", result: "", snapshot, ...extra });
  const data = organizePages({ modules: [{ name: "商机", flows: [{ name: "新建", id: "f", steps: [step(1, "/list", list), step(2, "/new", snap("", "初步接洽")),
    step(3, "/list", list, { action: "点击 保存", changes: saved.changes })] }] }] });
  const form = data.pages.find((p) => p.key.endsWith("/new")).snapshot, other = data.pages.find((p) => p.key.endsWith("/list")).snapshot;
  assert.deepEqual(form.testValues.map((v) => v.value), ["商机名称 = 测试商机"]);
  assert.ok(form.otherValues.some((v) => v.value === "阶段 = 赢单"));
  assert.ok(form.defaultValues.some((v) => v.value === "阶段 = 初步接洽"));
  assert.deepEqual(other.testValues, []);
});

test("the ZIP unpacks with the system unzip, Chinese paths included", { skip: process.platform === "win32" && "no unzip" }, async () => {
  const { createZip } = await import("../archive.js");
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, rmSync, writeFileSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  try {
    writeFileSync(join(dir, "a.zip"), Buffer.from(await (await createZip([{ path: "页面包/P01/page.md", data: "内容" }, { path: "读我.md", data: "读我" }])).arrayBuffer()));
    for (const LC_ALL of ["C", "zh_CN.UTF-8"]) execFileSync("unzip", ["-oq", "a.zip"], { cwd: dir, env: { ...process.env, LC_ALL }, stdio: "pipe" });
    assert.equal(readFileSync(join(dir, "页面包/P01/page.md"), "utf8"), "内容");
    assert.equal(statSync(join(dir, "读我.md")).mode & 0o777, 0o644);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
