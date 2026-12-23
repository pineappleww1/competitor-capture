import {changeState, readState} from "./db.js";
import {cleanSampleFields,cleanInventory} from "./component-model.js";

// A9: samples only go to an existing project, or to one the user explicitly chose to create.
async function resolveProject(choice) {
  const name = String(choice?.newProject ?? "").trim();
  if (choice?.projectId) {
    const project = (await readState()).projects.find(p => p.id === choice.projectId);
    if (!project) throw new Error("所选项目已不存在，请重新选择。");
    return {projectId:project.id,projectName:project.name};
  }
  if (!name || name.length > 80) throw new Error("请选择样本所属的项目，或填写要新建的项目名。");
  return {newProject:name};
}

export async function armPicker(tab, choice) {
  if (!tab || !/^https?:\/\//.test(tab.url || "")) throw new Error("请在要采集的网页打开插件。");
  const target = await resolveProject(choice);
  const [frame] = await chrome.scripting.executeScript({target:{tabId:tab.id},files:["component-rules.js","snapshot.js","component-picker.js"]});
  await chrome.storage.session.set({["sample:"+tab.id]:{...target,documentId:frame.documentId,expires:Date.now()+600000}});
  return {ok:true};
}

function placeInProject(state, arm) {
  let project = arm.projectId ? state.projects.find(p => p.id === arm.projectId) : state.projects.find(p => p.name === arm.newProject);
  if (!project && arm.newProject) { project = {id:crypto.randomUUID(),name:arm.newProject,modules:[]}; state.projects.push(project); }
  if (!project) throw new Error("所选项目已被删除，请重新选择。");
  return project;
}

export async function saveSample(message,sender,screenshot) {
  const key = "sample:"+sender.tab.id;
  const arm = (await chrome.storage.session.get(key))[key];
  if (!arm || arm.documentId !== sender.documentId || arm.expires < Date.now()) throw new Error("点选已过期，请重新打开采集工具。");
  const {bounds} = message.sample || {};
  if (!Array.isArray(bounds) || bounds.length !== 4 ||
    !bounds.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || bounds[0]>=bounds[2] || bounds[1]>=bounds[3]) throw new Error("采集区域无效。");
  const item = {id:crypto.randomUUID(),origin:new URL(sender.url).origin,at:new Date().toISOString(),...cleanSampleFields(message.sample)};
  const shot = await screenshot(sender.tab,sender.url,false,false,true);
  if (!shot) throw new Error("截图时已不在这个网页，或网址变了。请留在原网页再点一次保存。");
  const [check] = await chrome.scripting.executeScript({target:{tabId:sender.tab.id,documentIds:[sender.documentId]},func:() => globalThis.verifyResearchSample?.() === true});
  if (!check?.result) throw new Error("组件在截图时变了（位置或文字不同），请重新点选。");
  const bitmap = await createImageBitmap(shot.image);
  let crop;
  try {
    // Keep a little context around the component so the library comparison reads naturally.
    const pad = 8;
    const [x,y,r,b] = bounds.map((v,i) => (i < 2 ? Math.floor : Math.ceil)(v*(i%2 ? bitmap.height : bitmap.width)))
      .map((v,i) => i < 2 ? Math.max(0,v-pad) : Math.min(i%2 ? bitmap.height : bitmap.width,v+pad));
    const canvas = new OffscreenCanvas(r-x,b-y);
    canvas.getContext("2d").drawImage(bitmap,-x,-y);
    crop = await canvas.convertToBlob({type:"image/png"});
  } finally { bitmap.close(); }
  await changeState((state,images) => {
    const project = placeInProject(state, arm);
    item.projectId = project.id;
    item.projectName = project.name;
    (state.uiSamples ??= []).push(item);
    images.add(crop,item.id);
  },true);
  await chrome.storage.session.remove(key);
  await chrome.tabs.create({url:chrome.runtime.getURL("components.html#"+item.id),windowId:sender.tab.windowId});
  return {ok:true};
}

// A7: whole-page inventory of components and global values.
export async function runInventory(tab, choice) {
  if (!tab || !/^https?:\/\//.test(tab.url || "")) throw new Error("请在要盘点的网页打开插件。");
  const target = await resolveProject(choice);
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:["component-rules.js","component-inventory.js"]});
  const [result] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:() => globalThis.researchInventory?.()});
  const inventory = cleanInventory(result?.result);
  const record = {id:crypto.randomUUID(),origin:new URL(tab.url).origin,at:new Date().toISOString(),...inventory};
  await changeState(state => {
    const project = placeInProject(state, target);
    record.projectId = project.id;
    record.projectName = project.name;
    (state.uiInventories ??= []).push(record);
  });
  await chrome.tabs.create({url:chrome.runtime.getURL("components.html#inv:"+record.id),windowId:tab.windowId});
  return {ok:true};
}
