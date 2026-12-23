import {changeState} from "./db.js";
import {cleanSampleFields,cleanInventory,cleanPage,draftFromSample} from "./component-model.js";
import {validIcon} from "./site.js";

// Samples are filed under the product of the page they were picked on.
export async function armPicker(tab, site) {
  if (!tab || !/^https?:\/\//.test(tab.url || "")) throw new Error("请回到要取组件的网页再试。");
  const [frame] = await chrome.scripting.executeScript({target:{tabId:tab.id},files:["component-rules.js","snapshot.js","component-picker.js"]});
  await chrome.storage.session.set({["sample:"+tab.id]:{site,documentId:frame.documentId,expires:Date.now()+600000}});
  return {ok:true};
}

export async function disarmPicker(tabId) {
  await chrome.storage.session.remove("sample:"+tabId);
  await chrome.scripting.executeScript({target:{tabId},func:() => globalThis.stopResearchPicker?.()}).catch(() => {});
  return {ok:true};
}

function placeInProject(state, site) {
  let project = state.projects.find(p => p.name === site.name);
  if (!project) { project = {id:crypto.randomUUID(),name:site.name,modules:[]}; state.projects.push(project); }
  if (!state.projects.some(p => p.sites?.includes(site.host))) project.sites = [...(project.sites ?? []),site.host].slice(-20);
  if (validIcon(site.icon)) project.icon ??= site.icon;
  return project;
}

export async function saveSample(message,sender,screenshot) {
  const key = "sample:"+sender.tab.id;
  const arm = (await chrome.storage.session.get(key))[key];
  if (!arm || arm.documentId !== sender.documentId || arm.expires < Date.now()) throw new Error("等太久了，请在小窗里重新点「取一个组件」。");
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
  const [x, y, r, b] = bounds;
  item.page = cleanPage({title:shot.metadata.title,url:shot.metadata.url,spot:{x,y,w:r-x,h:b-y},shot:crypto.randomUUID()});
  item.draft = draftFromSample(item);
  item.confirmedAt = item.at;
  await changeState((state,images) => {
    const project = placeInProject(state, arm.site);
    item.projectId = project.id;
    item.projectName = project.name;
    (state.uiSamples ??= []).push(item);
    images.add(crop,item.id);
    images.add(shot.image,item.page.shot);
  },true);
  await chrome.storage.session.remove(key);
  return {ok:true,id:item.id};
}

// A7: whole-page inventory of components and global values.
export async function runInventory(tab, site) {
  if (!tab || !/^https?:\/\//.test(tab.url || "")) throw new Error("请回到要取色的网页再试。");
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:["component-rules.js","component-inventory.js"]});
  const [result] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:() => globalThis.researchInventory?.()});
  const inventory = cleanInventory(result?.result);
  const record = {id:crypto.randomUUID(),origin:new URL(tab.url).origin,at:new Date().toISOString(),...inventory};
  await changeState(state => {
    const project = placeInProject(state, site);
    record.projectId = project.id;
    record.projectName = project.name;
    (state.uiInventories ??= []).push(record);
  });
  return {ok:true,id:record.id};
}
