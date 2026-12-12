import test from "node:test";
import assert from "node:assert/strict";
import {cleanTokens,parseDraft,checkDraft,draftFromSample,flatTokens,tokenRows,cleanSampleFields,designTokens,tokensCss,rulesPrompt,cleanInventory} from "../component-model.js";
import {checkLibrary} from "../archive.js";
import {changes} from "../db.js";
import {ask} from "../component-ask.js";
import {readFileSync} from "node:fs";
test.after(() => changes.close());
const R = globalThis.researchRules;

const legacySample = {label:"销售阶段",options:["初步接洽 10%","赢单 100%","输单 0%"],tokens:cleanTokens({}),origin:"https://example.invalid"};
const draft = {name:"阶段单选器",placeholder:"请选择",description:"显示销售阶段和对应概率",options:legacySample.options,tokens:{accent:"url(https://example.invalid/svg)"}};

test("仅发送所选字段，预览保留末尾选项和顺序",() => {
  assert.ok(!rulesPrompt(legacySample).includes(legacySample.origin));
  const spec = parseDraft(JSON.stringify(draft),legacySample);
  assert.deepEqual(spec.options,legacySample.options);
  assert.equal(spec.tokens.accent.value,"#486fe8");
  assert.equal(spec.tokens.accent.source,"fallback");
  assert.equal(flatTokens(spec.tokens).accent,"#486fe8");
  for (const options of [legacySample.options.slice(0,-1),[...legacySample.options].reverse(),["赢单","输单"]]) {
    assert.throws(() => parseDraft(JSON.stringify({...draft,options}),legacySample));
  }
});

// A measured Ant Design v4 dropdown, shaped like the picker output.
const m = (value, evidence = "div.ant-select-item") => ({value, source:"measured", evidence});
const antTokens = {format:2, kind:"select",
  accent:{value:"rgb(64, 169, 255)", source:"measured", from:"focus-border", evidence:"div.ant-select-selector"},
  parts:{
    trigger:{normal:{border:m("rgb(217, 217, 217)"),height:m(32),width:m(200),radius:m(2),fontSize:m(14),padding:m("0px 11px"),background:m("rgb(255, 255, 255)"),color:m("rgba(0, 0, 0, 0.85)")},
      hover:{border:m("rgb(64, 169, 255)")}, focus:{border:m("rgb(64, 169, 255)"),shadow:m("rgba(24, 144, 255, 0.2) 0px 0px 0px 2px")}},
    panel:{normal:{background:m("rgb(255, 255, 255)"),radius:m(2),shadow:m("rgba(0, 0, 0, 0.12) 0px 3px 6px -4px, rgba(0, 0, 0, 0.08) 0px 6px 16px 0px, rgba(0, 0, 0, 0.05) 0px 9px 28px 8px"),padding:m("4px 0px"),maxHeight:m(256),width:m(200)}},
    option:{normal:{height:m(32),padding:m("5px 12px"),fontSize:m(14),lineHeight:m(22),color:m("rgba(0, 0, 0, 0.85)")},
      hover:{background:m("rgb(245, 245, 245)")}, selected:{background:m("rgb(230, 247, 255)"),color:m("rgba(0, 0, 0, 0.85)"),fontWeight:m("600")}}
  }};

test("分块带状态的 tokens：实测值原样保留，读不到的明确标兜底",() => {
  const t = cleanTokens(antTokens);
  assert.equal(t.format,2);
  assert.equal(t.parts.option.selected.background.value,"rgb(230, 247, 255)");
  assert.equal(t.parts.option.hover.background.value,"rgb(245, 245, 245)");
  assert.equal(t.parts.option.normal.height.value,32);
  assert.equal(t.parts.option.selected.fontWeight.value,600);
  assert.match(t.parts.panel.normal.shadow.value,/0px 9px 28px 8px/);
  assert.equal(t.parts.panel.normal.shadow.source,"measured");
  assert.equal(t.parts.option.disabled.color.source,"fallback");
  assert.equal(t.parts.trigger.disabled.background.source,"fallback");
  assert.equal(t.accent.from,"focus-border");
  for (const row of tokenRows(t)) assert.ok(["measured","fallback"].includes(row.source), row.part+row.prop);
});

test("上下限只挡异常值，不改写真实读数",() => {
  const t = cleanTokens({...antTokens, parts:{...antTokens.parts, trigger:{normal:{width:m(880),height:m(-4),radius:m(9999),fontSize:m("13.5px"),border:m("url(x)"),shadow:m("var(--x)")}}}});
  assert.equal(t.parts.trigger.normal.width.value,880);          // v1.4.0 clamped this to 720
  assert.equal(t.parts.trigger.normal.width.source,"measured");
  assert.equal(t.parts.trigger.normal.radius.value,9999);
  assert.equal(t.parts.trigger.normal.fontSize.value,13.5);
  assert.equal(t.parts.trigger.normal.height.source,"fallback");
  assert.match(t.parts.trigger.normal.height.note,/无效/);
  assert.equal(t.parts.trigger.normal.border.source,"fallback");
  assert.equal(t.parts.trigger.normal.shadow.source,"fallback");
  assert.equal(cleanTokens({parts:{evil:{normal:{background:m("red;}body{x:1")}}},format:2}).parts.evil,undefined);
});

test("A3 主色：picker 的候选顺序（accentCandidates）+ 取色（pickAccent）",() => {
  // Same functions component-picker.js calls; primaryButton() is covered with a real DOM in components-dom.mjs.
  const parts = {option:{selected:{color:m("rgba(0, 0, 0, 0.85)","选中项")}},trigger:{focus:{border:m("rgb(146, 84, 222)","div.ant-select-selector")}}};
  const primary = {from:"primary-button",value:"rgb(114, 46, 209)",evidence:"button.ant-btn-primary"};
  const list = R.accentCandidates(parts, primary);
  assert.deepEqual(list.map(c => c.from),["selected-text","focus-border","primary-button"]);
  assert.equal(R.pickAccent(list).value,"rgb(146, 84, 222)");
  assert.equal(R.pickAccent(R.accentCandidates({}, primary)).value,"rgb(114, 46, 209)");
  assert.equal(R.pickAccent(R.accentCandidates({option:{selected:{color:m("rgb(250, 84, 28)")}}}, primary)).from,"selected-text");
  assert.equal(R.pickAccent(R.accentCandidates({}, null)).source,"fallback");
});

test("A3 主色：按 选中项文字 → 聚焦边框 → 主按钮 取，灰色跳过，能取到真实主色",() => {
  const purple = R.pickAccent([{from:"selected-text",value:"rgba(0, 0, 0, 0.85)"},{from:"focus-border",value:"rgb(146, 84, 222)",evidence:"div.ant-select-selector"},{from:"primary-button",value:"rgb(114, 46, 209)"}]);
  assert.equal(purple.value,"rgb(146, 84, 222)");
  assert.equal(purple.from,"focus-border");
  assert.equal(purple.source,"measured");
  assert.equal(R.pickAccent([{from:"selected-text",value:"rgb(250, 84, 28)"},{from:"focus-border",value:"rgb(64, 169, 255)"}]).from,"selected-text");
  assert.equal(R.pickAccent([{from:"focus-border",value:"rgb(217, 217, 217)"},{from:"primary-button",value:"rgb(19, 194, 194)"}]).value,"rgb(19, 194, 194)");
  const none = R.pickAccent([{from:"focus-border",value:"none"},{from:"selected-text",value:"rgb(0, 0, 0)"}]);
  assert.equal(none.source,"fallback");
  assert.notEqual(cleanTokens({...antTokens,accent:purple}).accent.value,"#486fe8");
});

test("A5 虚拟列表：分段收集的选项按文字去重并保持顺序",() => {
  const all = Array.from({length:60},(_,i) => "选项 "+String(i+1).padStart(2,"0"));
  const seen = [];
  for (let start = 0; start < all.length; start += 6) R.mergeOptions(seen, all.slice(Math.max(0,start-3), start+9));
  assert.deepEqual(seen, all);
});

test("旧格式样本：组件库能显示，备份能恢复",() => {
  const old = {id:"11111111-1111-4111-8111-111111111111",projectId:"22222222-2222-4222-8222-222222222222",projectName:"销氪",
    label:"销售阶段",at:"2026-12-10T08:00:00.000Z",origin:"https://example.invalid",options:legacySample.options,
    tokens:{accent:"#486fe8",border:"rgb(217, 217, 217)",ink:"rgba(0, 0, 0, 0.85)",paper:"rgb(255, 255, 255)",height:32,width:200,radius:2,fontSize:14},
    draft:{name:"阶段单选器",label:"销售阶段",placeholder:"请选择",description:"显示销售阶段",options:legacySample.options,
      tokens:{accent:"#486fe8",border:"rgb(217, 217, 217)",ink:"rgba(0, 0, 0, 0.85)",paper:"rgb(255, 255, 255)",height:32,width:200,radius:2,fontSize:14}},
    confirmedAt:"2026-12-10T08:01:00.000Z"};
  const {uiSamples,uiInventories} = checkLibrary({format:"competitor-capture-library",version:1,projects:[],uiSamples:[old]});
  assert.equal(uiSamples.length,1);
  assert.deepEqual(uiInventories,[]);
  const s = uiSamples[0];
  assert.equal(s.kind,"select");
  assert.equal(s.tokens.parts.trigger.normal.width.value,200);
  assert.equal(s.tokens.parts.trigger.normal.width.source,"measured");
  assert.equal(s.tokens.accent.source,"fallback");
  assert.equal(s.draft.name,"阶段单选器");
  assert.deepEqual(flatTokens(s.draft.tokens),old.tokens);
  assert.equal(s.confirmedAt,old.confirmedAt);
  // A display path that only knows the old shape still works.
  assert.equal(flatTokens(old.tokens).width,200);
  // A backup made before uiSamples existed.
  assert.deepEqual(checkLibrary({format:"competitor-capture-library",version:1,projects:[]}).uiSamples,[]);
  assert.throws(() => checkLibrary({format:"competitor-capture-library",version:1,projects:[],uiSamples:[{...old,options:[]}]}), /备份文件不完整或格式不受支持/);
});

test("A4 不用 AI：采集数据直接生成可确认的预览",() => {
  const sample = {id:"x",kind:"select",...cleanSampleFields({kind:"select",label:"客户来源",options:["官网","转介绍"],tokens:antTokens,placeholder:"请选择来源"})};
  const d = draftFromSample(sample);
  assert.equal(d.name,"客户来源");
  assert.equal(d.description,"");
  assert.deepEqual(d.options,["官网","转介绍"]);
  assert.equal(checkDraft(d,sample).placeholder,"请选择来源");
  const button = cleanSampleFields({kind:"button",label:"主按钮 · 新建",texts:["新建"],tokens:{format:2,kind:"button",accent:{value:"rgb(24, 144, 255)",from:"primary-button"},parts:{root:{normal:{background:m("rgb(24, 144, 255)")},hover:{background:m("rgb(64, 169, 255)")}}}},flags:{variant:"primary"}});
  assert.equal(button.options,undefined);
  assert.deepEqual(button.texts,["新建"]);
  assert.equal(checkDraft(draftFromSample(button),button).kind,"button");
  assert.equal(button.tokens.parts.trigger,undefined);
});

test("A8 tokens：按用途命名，每条带来源和证据",() => {
  const select = {id:"aaaaaaaa-0000-4000-8000-000000000000",kind:"select",tokens:cleanTokens(antTokens)};
  const button = {id:"bbbbbbbb-0000-4000-8000-000000000000",kind:"button",flags:{variant:"primary"},tokens:cleanTokens({format:2,kind:"button",accent:{value:"rgb(24, 144, 255)",source:"measured",from:"primary-button"},parts:{root:{normal:{background:m("rgb(24, 144, 255)",".ant-btn-primary"),height:m(32)},hover:{background:m("rgb(64, 169, 255)")}}}},"button")};
  const inventory = {id:"cccccccc-0000-4000-8000-000000000000",values:{primary:[{value:"rgb(24, 144, 255)",count:5,selector:"button.ant-btn.ant-btn-primary"}],fontSizes:[{value:"14px",count:80,selector:"td.ant-table-cell"}]}};
  const tokens = designTokens([select,button],[inventory]);
  const by = name => tokens.find(t => t.name === name);
  assert.equal(by("--primary").value,"rgb(24, 144, 255)");
  assert.match(by("--primary").evidence,/ant-btn-primary/);
  assert.equal(by("--option-selected-bg").value,"rgb(230, 247, 255)");
  assert.equal(by("--control-h").value,"32px");
  assert.equal(by("--font-size-base").source,"measured");
  assert.equal(by("--bg-page").source,"fallback");
  for (const t of tokens) {
    assert.match(t.name,/^--[a-z0-9-]+$/);
    assert.ok(!/xiao|ant|site/.test(t.name));
    assert.ok(t.evidence);
  }
  const css = tokensCss(tokens);
  assert.match(css,/--primary: rgb\(24, 144, 255\); \/\* 实测/);
  // Every variable the example classes use without an inline fallback is defined, marked 兜底 when not measured.
  const empty = tokensCss(designTokens([],[]));
  const defined = new Set([...empty.matchAll(/^  (--[\w-]+):/gm)].map(x => x[1]));
  for (const [, name] of empty.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(defined.has(name), name);
  for (const name of ["--text-disabled","--table-header-bg","--tag-bg","--text-placeholder"]) assert.match(empty,new RegExp(name+": [^;]+; /\\* 兜底"));
  // Text / link / dashed buttons are not the default button.
  const textButton = {id:"dddddddd-0000-4000-8000-000000000000",kind:"button",flags:{variant:"text"},tokens:cleanTokens({format:2,kind:"button",parts:{root:{normal:{background:m("rgba(0, 0, 0, 0)")}}}},"button")};
  assert.equal(designTokens([textButton],[]).find(t => t.name === "--btn-bg"),undefined);
  assert.match(css,/--bg-page: #f5f5f5; \/\* 兜底/);
});

test("A7 盘点结果清洗：只留安全的数值",() => {
  const clean = cleanInventory({title:"列表页",path:"/list",scanned:10,components:[{kind:"button",count:3,selector:"button.ant-btn"}],
    values:{primary:[{value:"rgb(24, 144, 255)",count:3,selector:"button"},{value:"red;}x{",count:1,selector:"a"}]}});
  assert.deepEqual(clean.values.primary.map(v => v.value),["rgb(24, 144, 255)"]);
  const hostile = cleanInventory({title:"x",values:{
    primary:[{value:"url(https://evil.invalid/x)",count:9},{value:"var(--x)",count:9},{value:"expression(alert(1))",count:9},{value:"#722ed1",count:1}],
    shadows:[{value:"0 0 1px url(x)",count:3},{value:"rgba(0, 0, 0, 0.1) 0px 2px 8px 0px",count:2}],
    fontFamilies:[{value:"@import x",count:2},{value:'"PingFang SC", sans-serif',count:1}],
    radii:[{value:"var(--r)",count:5},{value:"rgb(1,2,3)",count:5},{value:"6px",count:1}],
    textColors:[{value:"14px",count:5}]}});
  assert.deepEqual(hostile.values.primary.map(v => v.value),["#722ed1"]);
  assert.deepEqual(hostile.values.shadows.map(v => v.value),["rgba(0, 0, 0, 0.1) 0px 2px 8px 0px"]);
  assert.deepEqual(hostile.values.fontFamilies.map(v => v.value),['"PingFang SC", sans-serif']);
  assert.deepEqual(hostile.values.radii.map(v => v.value),["6px"]);
  assert.deepEqual(hostile.values.textColors,[]);
  const css = tokensCss(designTokens([],[{id:"cccccccc-0000-4000-8000-000000000000",...hostile}]));
  assert.ok(!/url\(|var\(--x\)|expression|@import/.test(css.split(":root")[1].split("}")[0]));
  assert.equal(clean.components[0].count,3);
  const ranked = R.rankValues(new Map([["14px",{count:3,first:2,selector:"b"}],["12px",{count:3,first:1,selector:"a"}],["16px",{count:9,first:5,selector:"c"}]]));
  assert.deepEqual(ranked.map(r => r.value),["16px","12px","14px"]);
});

// A dialog stand-in with the HTML spec semantics that matter here: close() keeps returnValue,
// a form submit button closes with its value, and "close" fires as a separate task.
function fakeDialog() {
  const el = (extra = {}) => ({textContent:"", value:"", hidden:false, classList:{toggle(){}}, select(){}, focus(){}, ...extra});
  const parts = {"[data-ask=title]":el(), "[data-ask=text]":el(), "[data-ask=input]":el(), "[data-ask=ok]":el()};
  const d = new EventTarget();
  d.returnValue = ""; d.open = false;
  d.querySelector = sel => parts[sel];
  d.showModal = () => { d.open = true; };
  d.close = value => { if (!d.open) return; d.open = false; if (value !== undefined) d.returnValue = value; setTimeout(() => d.dispatchEvent(new Event("close")), 0); };
  d.input = parts["[data-ask=input]"];
  return d;
}

test("删除确认：先重命名再删除，按 Esc 不会删除；回车提交的是「确定」",async () => {
  const d = fakeDialog();
  const renaming = ask(d,{title:"重命名",text:"",value:"旧名"});
  d.input.value = "新名";
  d.close("ok");                                   // 保存
  assert.equal(await renaming,"新名");
  const esc = ask(d,{title:"删除？",text:""});
  d.close();                                       // Esc: no return value of its own
  assert.equal(await esc,false);
  const cancel = ask(d,{title:"删除？",text:""});
  d.close("cancel");
  assert.equal(await cancel,false);
  const ok = ask(d,{title:"删除？",text:""});
  d.close("ok");
  assert.equal(await ok,true);
  const renameEsc = ask(d,{title:"重命名",text:"",value:"x"});
  d.close();
  assert.equal(await renameEsc,null);
  // Enter submits the form's default button = its first submit button, which must be 确定.
  const html = readFileSync(new URL("../components.html", import.meta.url),"utf8");
  const form = html.slice(html.indexOf('<dialog id="ask">'), html.indexOf("</dialog>", html.indexOf('<dialog id="ask">')));
  const firstSubmit = form.match(/<button[^>]*type="submit"[^>]*>/)[0];
  assert.match(firstSubmit,/value="ok"/);
});
