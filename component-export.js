import {createZip,safePart} from "./archive.js";
export async function componentArchive(item) {
  if (!item.confirmedAt || !item.draft) throw new Error("请先确认组件预览。");
  const source = await fetch(chrome.runtime.getURL("select-component.js"));
  if (!source.ok) throw new Error("无法读取组件实现。");
  const config = JSON.stringify(item.draft,null,2).replaceAll("<","\\u003c");
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>组件预览</title><script src="select-component.js"></script><research-select id="field"></research-select><p id="value"></p><script src="usage.js"></script></html>';
  const usage = 'const config = '+config+';\nconst field = document.getElementById("field");\nfield.config = config;\nfield.addEventListener("value-change", event => { document.getElementById("value").textContent = event.detail.value; });\n';
  const docs = '# '+item.draft.name+'\n\n打开 preview.html 可离线预览。将 select-component.js 引入另一个 HTML，添加 <research-select></research-select>。设置元素的 config 属性，监听 value-change 读取 event.detail.value。\n\n跨项目调用示例（base 为 component.json 内容）\n\n    field.config = { ...base, label:"审批状态", options:["草稿","待审批","已通过"], tokens:{...base.tokens,accent:"#793ba7"} };\n\n组件文件可以原样复用。业务选项和主题由调用方传入。\n';
  return {filename:safePart(item.draft.name)+"-组件.zip",blob:await createZip([{path:"select-component.js",data:await source.text()},{path:"component.json",data:config},{path:"preview.html",data:html},{path:"usage.js",data:usage},{path:"README.md",data:docs}])};
}
