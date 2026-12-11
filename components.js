import {readState,readImage,changeState,changes} from "./db.js";
import {parseDraft,generationPrompt} from "./component-model.js";
import {componentArchive} from "./component-export.js";
import {downloadArchive} from "./archive.js";
const $ = id => document.getElementById(id);
let item, imageUrl, turn = 0;
async function render() {
  const seq = ++turn;
  const items = (await readState()).uiSamples || [];
  if (seq !== turn) return;
  const selected = items.find(x => x.id === location.hash.slice(1)) || items.at(-1);
  if (selected?.id !== item?.id) { $("model-result").value = ""; $("chosen").textContent = ""; $("status").textContent = ""; }
  item = selected;
  for (const [id,confirmed] of [["library",true],["pending",false]]) {
    const list = $(id);
    list.replaceChildren();
    for (const record of items.filter(x => Boolean(x.confirmedAt) === confirmed).reverse()) {
      const b = document.createElement("button");
      b.className = "button quiet";
      b.textContent = record.draft?.name || record.label;
      b.setAttribute("aria-current",String(record.id === item?.id));
      b.onclick = () => {location.hash = record.id;};
      list.append(b);
    }
    if (!list.children.length) list.textContent = confirmed ? "暂无已确认组件" : "暂无待确认样本";
  }
  $("detail").hidden = !item;
  $("empty").hidden = Boolean(item);
  if (!item) return;
  $("source").textContent = item.projectName + " / " + item.origin;
  $("title").textContent = item.draft?.name || item.label;
  $("options").replaceChildren(...item.options.map(text => {const li = document.createElement("li"); li.textContent=text; return li;}));
  $("preview").hidden = !item.draft;
  if (item.draft) $("preview").config = item.draft;
  $("description").textContent = item.draft?.description || "根据样本生成后，可以展开选择器核对全部选项。";
  $("generate").hidden = Boolean(item.confirmedAt);
  $("confirm").hidden = !item.draft || Boolean(item.confirmedAt);
  $("export").hidden = !item.confirmedAt;
  const blob = await readImage(item.id);
  if (seq !== turn) return;
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = blob ? URL.createObjectURL(blob) : "";
  if (imageUrl) $("capture").src=imageUrl;
  else $("capture").removeAttribute("src");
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
async function saveDraft(sample,text) {
  const draft = parseDraft(text,sample);
  await changeState(state => {
    const current = state.uiSamples?.find(x => x.id === sample.id);
    if (!current || current.confirmedAt) throw new Error("样本已变更，请重新查看。");
    current.draft = draft;
  });
  await render();
}
act("local",async sample => {
  const api = globalThis.LanguageModel;
  // Machine capability and model availability vary by Chrome installation.
  const settings = {};
  if (!api || await api.availability(settings) === "unavailable") {
    $("external").open = true;
    throw new Error("本机模型不可用。可以复制生成指令交给 Claude，再粘贴 JSON。");
  }
  $("status").textContent = "正在准备本机模型并生成预览…";
  const session = await api.create(settings);
  try { await saveDraft(sample,await session.prompt(generationPrompt(sample))); $("status").textContent = "预览已生成，请核对选项。"; }
  finally {session.destroy();}
});
act("copy",async sample => {await navigator.clipboard.writeText(generationPrompt(sample));$("status").textContent="已复制，可粘贴到 AI 对话。";});
act("import",sample => saveDraft(sample,$("model-result").value));
act("confirm",async sample => {
  const expected = JSON.stringify(sample.draft);
  await changeState(state => {
    const current = state.uiSamples?.find(x => x.id === sample.id);
    if (!current?.draft || expected !== JSON.stringify(current.draft)) throw new Error("预览已变更，请重新核对。");
    current.confirmedAt ??= new Date().toISOString();
  });
  await render();
  $("status").textContent = "已加入我的组件库，可以在其他原型中调用。";
});
act("export",async sample => downloadArchive(await componentArchive(sample)));
$("preview").addEventListener("value-change",e => {$("chosen").textContent = "已选 "+e.detail.value;});
changes.onmessage = render;
window.addEventListener("hashchange",render);
void render().catch(err => {$("status").textContent=err.message;});
