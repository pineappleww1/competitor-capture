import {readState,readImage,changeState,changes} from "./db.js";
import {draftFromSample,rulesPrompt,sampleName,cleanTokens,KIND_NAMES} from "./component-model.js";
import {componentArchive} from "./component-export.js";
import {downloadArchive} from "./archive.js";
import {ask as askDialog} from "./component-ask.js";
const $ = id => document.getElementById(id);
let item, inventory, imageUrl, turn = 0;
const INVENTORY_NAMES = {primary:"主色",textColors:"文字颜色（由深到浅）",pageBackground:"页面底色",cardBackground:"卡片底色",borderColors:"边框色",
  radii:"圆角",shadows:"阴影",fontSizes:"字号",lineHeights:"行高",fontFamilies:"字体",spacings:"间距（内边距和 gap）"};
const COMPONENT_NAMES = {...KIND_NAMES,card:"卡片",form:"表单",menu:"菜单",breadcrumb:"面包屑",checkbox:"多选框",radio:"单选框",switch:"开关",datepicker:"日期选择"};
const cell = (text, className) => { const td = document.createElement("td"); td.textContent = text; if (className) td.className = className; return td; };

function catalog(samples, inventories) {
  const nav = $("catalog");
  nav.replaceChildren();
  const groups = new Map();
  for (const record of [...samples, ...inventories]) {
    const key = record.projectId;
    if (!groups.has(key)) groups.set(key, {name:record.projectName, samples:[], inventories:[]});
    (record.options || record.texts || record.tokens ? groups.get(key).samples : groups.get(key).inventories).push(record);
  }
  for (const group of groups.values()) {
    const section = document.createElement("section");
    const h = document.createElement("h2");
    h.textContent = group.name;
    section.append(h);
    // Confirmed first, then pending, newest first inside each.
    const ordered = [...group.samples].reverse().sort((a,b) => Number(Boolean(b.confirmedAt)) - Number(Boolean(a.confirmedAt)));
    for (const record of ordered) section.append(entry(record.id, sampleName(record), KIND_NAMES[record.kind || "select"] + (record.confirmedAt ? "" : " · 待确认"), !record.confirmedAt, record.id === item?.id));
    for (const record of [...group.inventories].reverse()) section.append(entry("inv:"+record.id, "盘点 · "+record.title, new Date(record.at).toLocaleDateString(), false, record.id === inventory?.id));
    nav.append(section);
  }
  if (!groups.size) nav.textContent = "暂无样本";
}
function entry(hash, name, tag, pending, current) {
  const b = document.createElement("button");
  b.className = "button quiet";
  b.type = "button";
  const label = document.createElement("span");
  label.textContent = name;
  const kind = document.createElement("span");
  kind.className = "kind" + (pending ? " pending" : "");
  kind.textContent = tag;
  b.append(label, kind);
  b.title = name;
  b.setAttribute("aria-current",String(current));
  b.onclick = () => {location.hash = hash;};
  return b;
}

async function render() {
  const seq = ++turn;
  const state = await readState();
  if (seq !== turn) return;
  const items = state.uiSamples || [];
  const inventories = state.uiInventories || [];
  const hash = decodeURIComponent(location.hash.slice(1));
  const selectedInventory = hash.startsWith("inv:") ? inventories.find(x => x.id === hash.slice(4)) : null;
  const selected = selectedInventory ? null : items.find(x => x.id === hash) || (hash.startsWith("inv:") ? null : items.at(-1));
  if (selected?.id !== item?.id) { $("chosen").textContent = ""; $("status").textContent = ""; $("rules-text").value = selected?.rules || ""; }
  item = selected;
  inventory = selectedInventory || (!item && !hash ? inventories.at(-1) : null);
  catalog(items, inventories);
  $("detail").hidden = !item;
  $("inventory").hidden = !inventory;
  $("empty").hidden = Boolean(item || inventory);
  if (inventory) renderInventory(inventory);
  if (!item) return;
  const kind = item.kind || "select";
  // Old samples stored eight flat tokens; normalise for display only.
  const base = item.draft || draftFromSample(item);
  const draft = {...base, tokens:cleanTokens(base.tokens || item.tokens, kind)};
  $("source").textContent = item.projectName + " / " + item.origin + " · " + KIND_NAMES[kind] + " · " + new Date(item.at).toLocaleString();
  $("title").textContent = sampleName(item);
  $("options-box").hidden = kind !== "select" && !item.texts?.length;
  $("options").replaceChildren(...(item.options || item.texts || []).map(text => {const li = document.createElement("li"); li.textContent=text; return li;}));
  $("options-box").querySelector("summary").textContent = kind === "select" ? `采集到的选项（${item.options.length} 项）` : "采集到的文字";
  $("collected").textContent = kind === "select" ? (item.flags?.virtual ? `虚拟列表，已滚动收集 ${item.options.length} 项。` : item.flags?.scrolled ? `已滚动收集 ${item.options.length} 项。` : `共 ${item.options.length} 项。`) : "";
  $("preview").hidden = kind !== "select";
  $("spec-demo").hidden = kind === "select";
  if (kind === "select") $("preview").config = {...draft, showLabel:false};
  else { $("spec-demo").view = "demo"; $("spec-demo").config = draft; }
  $("spec-table").view = "table";
  $("spec-table").config = {...draft, kind};
  $("description").textContent = item.confirmedAt ? (draft.description || "已加入组件库。") : "预览直接由采集到的数值生成，核对无误后确认入库。";
  $("confirm").hidden = Boolean(item.confirmedAt);
  $("export").hidden = !item.confirmedAt;
  $("rules-view").hidden = !item.rules;
  $("rules").textContent = item.rules || "";
  $("local").hidden = !globalThis.LanguageModel;
  const blob = await readImage(item.id);
  if (seq !== turn) return;
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = blob ? URL.createObjectURL(blob) : "";
  if (imageUrl) $("capture").src=imageUrl;
  else $("capture").removeAttribute("src");
}

function renderInventory(record) {
  $("inv-source").textContent = record.projectName + " / " + record.origin + record.path + " · " + new Date(record.at).toLocaleString() + ` · 扫描 ${record.scanned} 个元素`;
  $("inv-title").textContent = "盘点 · " + record.title;
  $("inv-components").replaceChildren(...record.components.map(c => {
    const tr = document.createElement("tr");
    tr.append(cell(COMPONENT_NAMES[c.kind] || c.kind), cell(String(c.count)), cell(c.selector, "ev"));
    return tr;
  }));
  const rows = [];
  for (const [key, name] of Object.entries(INVENTORY_NAMES)) {
    (record.values[key] || []).forEach((v, i) => {
      const tr = document.createElement("tr");
      const value = cell(v.value);
      if (/^(#|rgb)/.test(v.value)) { const chip = document.createElement("span"); chip.className = "chip"; chip.style.background = v.value; value.prepend(chip); }
      tr.append(cell(i ? "" : name), value, cell(String(v.count)), cell(v.selector, "ev"));
      rows.push(tr);
    });
  }
  $("inv-values").replaceChildren(...rows);
}

function act(id, fn) {
  $(id).onclick = async () => {
    const button = $(id);
    button.disabled = true;
    try { $("status").textContent = ""; await fn(item); }
    catch (err) { $("status").textContent = err.message; }
    finally { button.disabled = false; }
  };
}
const ask = (title, text, value) => askDialog($("ask"), {title, text, value});
async function editSample(id, edit) {
  await changeState(state => {
    const current = state.uiSamples?.find(x => x.id === id);
    if (!current) throw new Error("样本已被删除。");
    edit(current, state);
  });
  await render();
}

act("confirm",async sample => {
  await editSample(sample.id, current => {
    current.draft = draftFromSample(current);
    current.confirmedAt ??= new Date().toISOString();
  });
  $("status").textContent = "已加入我的组件库，可以导出给其他原型使用。";
});
act("export",async sample => downloadArchive(await componentArchive(sample)));
act("rename",async sample => {
  const name = await ask("重命名组件", "名称会用在组件库、导出包和组件清单里。", sampleName(sample));
  if (!name) return;
  if (name.length > 80) throw new Error("名称最多 80 字。");
  await editSample(sample.id, current => { current.title = name; if (current.draft) current.draft.name = name; });
});
act("delete",async sample => {
  if (!await ask("删除这个样本？", `「${sampleName(sample)}」和它的截图会从本机组件库删除，无法撤销。已导出的文件不受影响。`)) return;
  await changeState((state, images) => {
    state.uiSamples = (state.uiSamples || []).filter(x => x.id !== sample.id);
    images.delete(sample.id);
  }, true);
  location.hash = "";
  await render();
});
$("inv-delete").onclick = async () => {
  const record = inventory;
  if (!record || !await ask("删除这次盘点？", `「${record.title}」的盘点结果会从本机删除，无法撤销。`)) return;
  await changeState(state => { state.uiInventories = (state.uiInventories || []).filter(x => x.id !== record.id); });
  location.hash = "";
  await render();
};
act("copy",async sample => {await navigator.clipboard.writeText(rulesPrompt(sample));$("status").textContent="已复制。请连同左侧截图一起发给 AI，再把回答粘贴到下面。";});
act("save-rules",async sample => {
  const rules = $("rules-text").value.trim().slice(0, 4000);
  await editSample(sample.id, current => { if (rules) current.rules = rules; else delete current.rules; if (current.draft) { if (rules) current.draft.rules = rules; else delete current.draft.rules; } });
  $("status").textContent = rules ? "使用规则已保存。" : "已清空使用规则。";
});
act("local",async sample => {
  const api = globalThis.LanguageModel;
  if (!api || await api.availability({}) === "unavailable") throw new Error("本机模型不可用，可以复制指令交给其他 AI。");
  $("status").textContent = "正在用本机模型写使用规则…";
  const session = await api.create({});
  try { $("rules-text").value = (await session.prompt(rulesPrompt(sample))).slice(0, 4000); $("status").textContent = "已生成，核对后点「保存规则」。"; }
  finally { session.destroy(); }
});
$("preview").addEventListener("value-change",e => {$("chosen").textContent = "已选 "+e.detail.value;});
changes.onmessage = render;
window.addEventListener("hashchange",render);
void render().catch(err => {$("status").textContent=err.message;});
