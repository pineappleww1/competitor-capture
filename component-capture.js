import {changeState} from "./db.js";
import {validOptions,cleanTokens} from "./component-model.js";

export async function armPicker(tab, projectName) {
  if (!tab || !/^https?:\/\//.test(tab.url || "")) throw new Error("请在要采集的网页打开插件。");
  if (!projectName?.trim() || projectName.length > 80) throw new Error("请填写样本所属的项目。");
  const [frame] = await chrome.scripting.executeScript({target:{tabId:tab.id},files:["snapshot.js","component-picker.js"]});
  await chrome.storage.session.set({["sample:"+tab.id]:{projectName,documentId:frame.documentId,expires:Date.now()+600000}});
  return {ok:true};
}

export async function saveSample(message,sender,screenshot) {
  const key = "sample:"+sender.tab.id;
  const arm = (await chrome.storage.session.get(key))[key];
  if (!arm || arm.documentId !== sender.documentId || arm.expires < Date.now()) throw new Error("点选已过期，请重新打开采集工具。");
  const {label,options,tokens,bounds} = message.sample;
  if (typeof label !== "string" || !label.trim() || label.length > 100 || !Array.isArray(bounds) || bounds.length !== 4 ||
    !bounds.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || bounds[0]>=bounds[2] || bounds[1]>=bounds[3]) throw new Error("采集区域无效。");
  const item = {id:crypto.randomUUID(),origin:new URL(sender.url).origin,
    at:new Date().toISOString(),label,options:validOptions(options),tokens:cleanTokens(tokens)};
  const shot = await screenshot(sender.tab,sender.url);
  const [check] = await chrome.scripting.executeScript({target:{tabId:sender.tab.id,documentIds:[sender.documentId]},func:() => globalThis.verifyResearchSample?.() === true});
  if (!shot || !check?.result) throw new Error("下拉框或活动页面已改变，请重新点选。");
  const bitmap = await createImageBitmap(shot.image);
  let crop;
  try {
    const [x,y,r,b] = bounds.map((v,i) => (i < 2 ? Math.floor : Math.ceil)(v*(i%2 ? bitmap.height : bitmap.width)));
    const canvas = new OffscreenCanvas(r-x,b-y);
    canvas.getContext("2d").drawImage(bitmap,-x,-y);
    crop = await canvas.convertToBlob({type:"image/png"});
  } finally { bitmap.close(); }
  await changeState((state,images) => {
    let project = state.projects.find(p => p.name === arm.projectName);
    if (!project) { project = {id:crypto.randomUUID(),name:arm.projectName,modules:[]}; state.projects.push(project); }
    item.projectId = project.id;
    item.projectName = project.name;
    (state.uiSamples ??= []).push(item);
    images.add(crop,item.id);
  },true);
  await chrome.storage.session.remove(key);
  await chrome.tabs.create({url:chrome.runtime.getURL("components.html#"+item.id),windowId:sender.tab.windowId});
  return {ok:true};
}
