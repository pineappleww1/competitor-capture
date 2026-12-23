import { changeState, findFlow, readState } from "./db.js";

// One bundled recording, so an empty library can show what a finished one looks like.
const ID = "5a4d9c1e-0000-4000-8000-0000000000a0";
const PAGE = "https://excalidraw.com/";
const STEPS = [
  { file: "2", action: "选择矩形工具" },
  { file: "4", action: "画两个图形", next: { x: .912, y: .02, w: .038, h: .045 } },
  { file: "5", action: "点击 分享", result: "弹窗 · 分享" }
];

const load = async path => {
  const response = await fetch(chrome.runtime.getURL(path));
  if (!response.ok) throw new Error("示例打不开，请重新安装扩展。");
  return response.blob();
};
async function png(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
}
const dataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export const sampleImage = file => chrome.runtime.getURL(`icons/sample-${file}.webp`);

export async function addSample() {
  if (findFlow(await readState(), ID).flow) return ID;
  const pictures = await Promise.all(STEPS.map(async step => png(await load(`icons/sample-${step.file}.webp`))));
  const icon = await dataUrl(await load("icons/sample-app.png"));
  const at = new Date().toISOString();
  await changeState((state, images) => {
    if (findFlow(state, ID).flow) return;
    let project = state.projects.find(item => item.name === "Excalidraw");
    if (!project) state.projects.push(project = { id: crypto.randomUUID(), name: "Excalidraw", icon, sites: ["excalidraw.com"], modules: [] });
    const steps = STEPS.map(({ action, result }, index) => {
      const step = { id: crypto.randomUUID(), kind: "auto", action, note: "", title: "Excalidraw", url: PAGE, at, eventId: `sample-${index}` };
      if (result) step.result = result;
      if (index === 2) step.click = { ...STEPS[1].next, on: "sample-1" };
      images.add(pictures[index], step.id);
      return step;
    });
    project.modules.push({ id: crypto.randomUUID(), name: "示例", flows: [{ id: ID, name: "画图并分享（示例）", steps, completedAt: at }] });
  }, true);
  return ID;
}
