import {createZip,requireImage,safePart} from "./archive.js";
import {cleanTokens,designTokens,tokensCss,tokenRows,KIND_NAMES,PART_NAMES,STATE_NAMES,PROP_NAMES,PROPS,sampleName} from "./component-model.js";

async function source(file) {
  const response = await fetch(chrome.runtime.getURL(file));
  if (!response.ok) throw new Error("无法读取组件实现。");
  return response.text();
}
const json = value => JSON.stringify(value,null,2).replaceAll("<","\\u003c");
const md = value => String(value ?? "").replace(/\s+/g," ").replace(/[|\\`*_[\]<>]/g, c => "\\" + c);
const show = row => typeof row.value === "number" && PROPS[row.prop] === "length" ? row.value + "px" : row.value;

function specMarkdown(sample) {
  const tokens = cleanTokens(sample.draft?.tokens || sample.tokens, sample.kind || "select");
  const lines = ["| 部位 | 状态 | 属性 | 数值 | 来源 | 证据 |","|---|---|---|---|---|---|"];
  for (const row of tokenRows(tokens)) {
    lines.push(`| ${row.part === "accent" ? "主色" : PART_NAMES[row.part] || md(row.part)} | ${STATE_NAMES[row.state]} | ${PROP_NAMES[row.prop] || row.prop} | ${md(show(row))} | ${row.source === "fallback" ? "兜底" : "实测"} | ${md(row.evidence || row.note || (row.from ? "取自 " + row.from : ""))} |`);
  }
  return lines;
}

// A1/A6: dropdowns export the interactive <research-select>; other kinds export <research-spec> (sample + values) and the screenshot.
export async function componentArchive(item) {
  if (!item.confirmedAt || !item.draft) throw new Error("请先确认组件预览。");
  const kind = item.kind || "select";
  const config = json(item.draft);
  const files = [{path:"component.json",data:config},{path:"原网页截图.png",data:await requireImage(item.id)}];
  let html, usage, docs;
  const tokens = designTokens([item],[]);
  files.push({path:"tokens.css",data:tokensCss(tokens)});
  if (kind === "select") {
    files.push({path:"select-component.js",data:await source("select-component.js")});
    html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>组件预览</title><style>body{margin:24px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif}figure{display:inline-block;vertical-align:top;margin:0 32px 24px 0}figcaption{font-size:12px;color:#666;margin-bottom:8px}</style><script src="select-component.js"></script>' +
      '<figure><figcaption>组件预览（可用鼠标或键盘操作）</figcaption><research-select id="field"></research-select><p id="value"></p></figure><figure><figcaption>原网页截图</figcaption><img src="原网页截图.png" alt="原网页截图"></figure><script src="usage.js"></script></html>';
    usage = 'const config = '+config+';\nconst field = document.getElementById("field");\nfield.config = config;\nfield.addEventListener("value-change", event => { document.getElementById("value").textContent = event.detail.value; });\nif (location.hash === "#open") field.show();\n';
    docs = ['# '+item.draft.name,'','打开 preview.html 可离线预览，左边是组件，右边是原网页截图。地址后面加 #open 会直接展开面板，方便并排对比。','',
      '将 select-component.js 引入另一个 HTML，添加 <research-select></research-select>，设置元素的 config 属性，监听 value-change 读取 event.detail.value。','',
      '- 键盘：Tab 聚焦，↑ ↓ 移动，回车选中，Esc 关闭，Home / End 跳到首尾，输入首字母跳转。','- 额外接口：element.value 读写当前值，element.show() / element.hide() 展开收起，config.disabled 禁用，options 可写成 {label, value, disabled}。','',
      '跨项目调用示例（base 为 component.json 内容）','','    field.config = { ...base, label:"审批状态", options:["草稿","待审批","已通过"] };','',
      '换主题：改 tokens.accent.value 只影响没有实测值的部分；要整体换色，改 tokens.parts 里对应部位和状态的 value。旧版 8 个扁平值的 tokens（{accent, border, ink, paper, height, width, radius, fontSize}）依然可用。'];
  } else {
    files.push({path:"component-spec.js",data:await source("component-spec.js")});
    html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>组件预览</title><style>body{margin:24px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif}figure{margin:0 0 24px}figcaption{font-size:12px;color:#666;margin-bottom:8px}</style><script src="component-spec.js"></script>' +
      '<figure><figcaption>按采集数值绘制的样例</figcaption><research-spec id="demo"></research-spec></figure><figure><figcaption>原网页截图</figcaption><img src="原网页截图.png" alt="原网页截图"></figure><figure><figcaption>样式数值</figcaption><research-spec id="table"></research-spec></figure><script src="usage.js"></script></html>';
    usage = 'const config = '+config+';\nconst demo = document.getElementById("demo");\ndemo.view = "demo";\ndemo.config = config;\nconst table = document.getElementById("table");\ntable.view = "table";\ntable.config = config;\n';
    docs = ['# '+item.draft.name,'',`类型：${KIND_NAMES[kind]}。这一类导出的是「样式规格 + 截图」，不是可交互组件。`,'','打开 preview.html 可看到按数值绘制的样例、原网页截图和全部数值。tokens.css 是同一份数值的 CSS 变量版本。'];
  }
  if (item.draft.rules) docs.push('','## 使用规则','',item.draft.rules);
  docs.push('','## 样式数值','',...specMarkdown(item));
  files.push({path:"preview.html",data:html},{path:"usage.js",data:usage},{path:"README.md",data:docs.join("\n")+"\n"});
  return {filename:safePart(item.draft.name)+"-组件.zip",blob:await createZip(files)};
}

// A8: files under UI样本/ in the project export.
export async function uiSampleFiles(samples, inventories = []) {
  const files = [];
  if (samples.length) files.push({path:"UI样本/样本清单.json",data:JSON.stringify(samples,null,2)});
  for (const sample of samples) {
    files.push({path:"UI样本/"+sample.id+".png",data:await requireImage(sample.id)});
    if (sample.page?.shot) files.push({path:"UI样本/"+sample.id+"-原页面.png",data:await requireImage(sample.page.shot)});
  }
  if (inventories.length) files.push({path:"UI样本/页面盘点.json",data:JSON.stringify(inventories,null,2)});
  const tokens = designTokens(samples, inventories);
  files.push({path:"UI样本/tokens.css",data:tokensCss(tokens)});
  files.push({path:"UI样本/tokens.json",data:JSON.stringify({format:"competitor-capture-tokens",version:1,
    note:"source：实测 = 从网页读到；兜底 = 没有实测数据时的默认值。evidence 写明选择器、样本编号或盘点编号。",
    tokens:tokens.map(t => ({name:t.name,value:t.value,source:t.source === "measured" ? "实测" : "兜底",evidence:t.evidence}))},null,2)});
  const list = ["# 组件清单","","每个组件写明尺寸、各状态样式和截图。数值来源：实测 = 从网页读到；兜底 = 没读到时的默认值。设计变量见 tokens.css / tokens.json。"];
  for (const sample of samples) {
    const tokens = cleanTokens(sample.draft?.tokens || sample.tokens, sample.kind || "select");
    const main = tokens.parts?.[{select:"trigger",table:"header",pagination:"item",tabs:"tab",modal:"panel"}[sample.kind || "select"] || "root"]?.normal || {};
    const size = [main.width?.value && Math.round(main.width.value) + "px 宽", main.height?.value && Math.round(main.height.value) + "px 高"].filter(Boolean).join(" × ");
    list.push("",`## ${md(sampleName(sample))}`,"",`- 类型：${KIND_NAMES[sample.kind || "select"]}`,`- 样本编号：${sample.id}`,`- 来源：${sample.page ? md(sample.page.title)+" "+md(sample.page.url) : md(sample.origin)} · ${sample.at}`,
      `- 状态：${sample.confirmedAt ? "已确认入库" : "待确认"}`);
    if (size) list.push(`- 尺寸：${size}`);
    if (sample.options) list.push(`- 选项：${sample.options.length} 项${sample.flags?.virtual ? "（虚拟列表，已滚动收集）" : ""}：${md(sample.options.slice(0,12).join(" / "))}${sample.options.length > 12 ? " …" : ""}`);
    if (sample.texts?.length) list.push(`- 文字：${md(sample.texts.slice(0,12).join(" / "))}`);
    list.push("",`![${md(sampleName(sample))}](${sample.id}.png)`,...(sample.page?.shot ? ["",`原页面：![原页面](${sample.id}-原页面.png)`] : []),"",...specMarkdown(sample));
    const rules = sample.draft?.rules || sample.rules;
    if (rules) list.push("","使用规则：","",rules);
  }
  if (inventories.length) {
    list.push("","## 页面盘点","");
    for (const inv of inventories) list.push(`- ${md(inv.title)}（${md(inv.origin + inv.path)}）：` + inv.components.map(c => `${c.kind} ${c.count}`).join("、"));
  }
  files.push({path:"UI样本/组件清单.md",data:list.join("\n")+"\n"});
  return files;
}
