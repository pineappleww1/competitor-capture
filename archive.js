import { checkDraft, cleanInventory, cleanPage, cleanSampleFields } from "./component-model.js";
import { changeState, readImage, readState } from "./db.js";
import { cropBounds, regionStyle, stepKind, validRegion } from "./recording-state.js";
import { validIcon } from "./site.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const MAX_UINT = 0xffffffff;
const UTF8 = 0x800;
const ZIP_TYPE = "application/zip";
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  for (let bit = 0; bit < 8; bit++) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0);
  return index >>> 0;
});

async function crc32(blob) {
  let crc = MAX_UINT;
  for await (const chunk of blob.stream()) {
    for (const byte of chunk) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  }
  return (crc ^ MAX_UINT) >>> 0;
}

function header(size, signature) {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint32(0, signature, true);
  return view;
}

export async function createZip(files) {
  if (files.length >= 65535) throw new Error("ZIP 文件数量超过上限，请分批导出。");
  const body = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  for (const { path, data } of files) {
    const name = encoder.encode(path);
    const blob = data instanceof Blob ? data : new Blob([data]);
    const size = blob.size;
    if (name.length > 65535 || offset + size + 30 + name.length >= MAX_UINT) {
      throw new Error("ZIP 超过 4 GB 上限，请分批导出。");
    }
    const checksum = await crc32(blob);
    const local = header(30, 0x04034b50);
    const central = header(46, 0x02014b50);
    for (const [view, start] of [[local, 4], [central, 6]]) {
      view.setUint16(start, 20, true);
      view.setUint16(start + 2, UTF8, true);
      view.setUint16(start + 8, 33, true); // DOS date 1980-01-01.
      view.setUint32(start + 10, checksum, true);
      view.setUint32(start + 14, size, true);
      view.setUint32(start + 18, size, true);
      view.setUint16(start + 22, name.length, true);
    }
    // Made on Unix, regular file 0644. macOS and Linux "unzip" re-decode names of DOS-made archives and
    // fail on Chinese paths even though the UTF-8 flag is set.
    central.setUint16(4, 3 << 8 | 20, true);
    central.setUint32(38, 0o100644 << 16 >>> 0, true);
    central.setUint32(42, offset, true);
    body.push(local.buffer, name, blob);
    directory.push(central.buffer, name);
    offset += local.byteLength + name.length + size;
    directorySize += central.byteLength + name.length;
  }

  if (offset + directorySize + 22 >= MAX_UINT) throw new Error("ZIP 超过 4 GB 上限，请分批导出。");
  const end = header(22, 0x06054b50);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...body, ...directory, end.buffer], { type: ZIP_TYPE });
}

function requireValid(condition) {
  if (!condition) throw new Error("备份文件不完整或格式不受支持。请选择扩展导出的全量 ZIP 备份。");
}

async function readZip(file) {
  requireValid(file.size >= 22 && file.size < MAX_UINT);
  const end = new DataView(await file.slice(-22).arrayBuffer());
  requireValid(end.getUint32(0, true) === 0x06054b50);
  requireValid(end.getUint16(4, true) === 0 && end.getUint16(6, true) === 0 && end.getUint16(20, true) === 0);
  const count = end.getUint16(10, true);
  const size = end.getUint32(12, true);
  const start = end.getUint32(16, true);
  requireValid(end.getUint16(8, true) === count && start + size + 22 === file.size && size <= 16 * 1024 * 1024);
  const directory = new DataView(await file.slice(start, start + size).arrayBuffer());
  const entries = new Map();

  let position = 0;
  for (let index = 0; index < count; index++) {
    requireValid(position + 46 <= size && directory.getUint32(position, true) === 0x02014b50);
    requireValid(directory.getUint16(position + 8, true) === UTF8 && directory.getUint16(position + 10, true) === 0);
    const crc = directory.getUint32(position + 16, true);
    const length = directory.getUint32(position + 20, true);
    requireValid(directory.getUint32(position + 24, true) === length);
    const nameLength = directory.getUint16(position + 28, true);
    const nameStart = position + 46;
    const offset = directory.getUint32(position + 42, true);
    requireValid(nameStart + nameLength <= size && offset + 30 + nameLength + length <= start);
    const path = decoder.decode(new Uint8Array(directory.buffer, nameStart, nameLength));
    requireValid(!entries.has(path));
    entries.set(path, { offset, nameLength, length, crc });
    position = nameStart + nameLength + directory.getUint16(position + 30, true) + directory.getUint16(position + 32, true);
  }
  requireValid(position === size);

  return async (path, type) => {
    const entry = entries.get(path);
    requireValid(entry);
    const { offset, nameLength, length, crc } = entry;
    const fileHeader = new DataView(await file.slice(offset, offset + 30 + nameLength).arrayBuffer());
    requireValid(fileHeader.getUint32(0, true) === 0x04034b50
      && fileHeader.getUint16(6, true) === UTF8 && fileHeader.getUint16(8, true) === 0
      && fileHeader.getUint32(14, true) === crc && fileHeader.getUint32(18, true) === length
      && fileHeader.getUint32(22, true) === length && fileHeader.getUint16(26, true) === nameLength
      && fileHeader.getUint16(28, true) === 0);
    requireValid(decoder.decode(new Uint8Array(fileHeader.buffer, 30, nameLength)) === path);
    const body = file.slice(offset + 30 + nameLength, offset + 30 + nameLength + length, type);
    requireValid(await crc32(body) === crc);
    return body;
  };
}

export const sequence = index => String(index + 1).padStart(3, "0");
export const safePart = value => {
  const clean = Array.from(value.normalize("NFC")
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "")).slice(0, 50).join("").trimEnd();
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean)) return "_" + clean;
  return clean || "未命名";
};
const escapeHtml = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
export const sourceUrl = value => /^https?:\/\//i.test(value) ? value : "";
const safeTitle = step => step.action || step.title;
const format = value => new Date(value).toLocaleString("zh-CN", { hour12: false });

function offlinePage(project, module, flow) {
  const nodes = flow.steps.map((step, index) => {
    const number = sequence(index);
    const source = sourceUrl(step.url);
    const name = escapeHtml(safeTitle(step));
    const marked = step.imageStatus !== "missing" && regionStyle(step.focus);
    const previous = index > 0 && flow.steps[index-1].imageStatus !== "missing" ? `<details><summary>对照上一张已保存状态</summary>
      <a href="screenshots/${sequence(index - 1)}.png"><img src="screenshots/${sequence(index - 1)}.png" alt="上一张截图" loading="lazy"></a></details>` : "";
    return `<article id="step-${number}"><h2><span>${number}</span> ${name}</h2>
      <p class="meta">${stepKind(step)} · ${escapeHtml(format(step.at))}${source ? ` · <a href="${escapeHtml(source)}" target="_blank" rel="noopener noreferrer">打开来源网页</a>` : ""}</p>
      ${step.result ? `<p class="note"><strong>页面反馈</strong> · ${escapeHtml(step.result)}</p>` : ""}
      ${step.note ? `<p class="note">${escapeHtml(step.note)}</p>` : ""}
      ${step.imageStatus === "missing" ? "<p>点得太快，这一步没截到图。</p>" : `<a class="image-frame" href="screenshots/${number}.png"><img src="screenshots/${number}.png" alt="${name}" loading="${index === 0 ? "eager" : "lazy"}">${marked ? `<span class="focus" style="${marked}" aria-label="变化区域"></span>` : ""}</a>`}
      ${marked ? `<details><summary>放大变化区域</summary><a href="details/${number}.png"><img src="details/${number}.png" alt="变化区域放大截图" loading="lazy"></a></details>` : ""}
      ${previous}</article>`;
  }).join("");
  const index = flow.steps.map((step, i) => `<li><a href="#step-${sequence(i)}">${escapeHtml(safeTitle(step))}</a></li>`).join("");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(flow.name)} · 竞品影档</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#182a26;background:#f3f5ef;font:16px/1.65 system-ui,sans-serif}
main{max-width:1100px;margin:auto;padding:clamp(20px,5vw,64px)}h1{font-size:2.3rem;line-height:1.25;margin:.35em 0}
h2{font-size:1.25rem;overflow-wrap:anywhere}h2 span{font-size:.85em;color:#0d6051;padding-right:.6em;font-variant-numeric:tabular-nums}
a{color:#0d6051;text-underline-offset:3px}.meta{color:#455b52;font-size:.875rem;overflow-wrap:anywhere}.note{white-space:pre-wrap;overflow-wrap:anywhere}
article{border-top:1px solid #ccd7cc;padding:24px 0}img{display:block;max-width:100%;height:auto;border:1px solid #ccd7cc}
.image-frame{position:relative;display:inline-block;max-width:100%}.focus{position:absolute;outline:2px solid #ad570b;outline-offset:-2px;box-shadow:inset 0 0 0 3px #fff4d4;pointer-events:none}
details{margin-top:12px}summary{color:#0d6051;cursor:pointer;margin-bottom:8px}
nav{padding:6px 0 24px}li{padding:3px 0}header{margin-bottom:24px}
</style></head><body><main><header><div class="meta">${escapeHtml(project.name)} / ${escapeHtml(module.name)}</div>
<h1>${escapeHtml(flow.name)}</h1><p class="meta">${flow.steps.length} 个步骤 · ${flow.completedAt ? escapeHtml(format(flow.completedAt)) + " 录完" : "还没录完"}</p>${flow.note ? `<p class="note"><strong>哪里值得学</strong> · ${escapeHtml(flow.note)}</p>` : ""}</header>
<nav aria-label="步骤目录"><ol>${index}</ol></nav>${nodes}</main></body></html>`;
}

export async function requireImage(id) {
  const image = await readImage(id);
  if (!image) throw new Error("找不到一张原图，导出已停止。");
  return image;
}

async function cropDetail(image, region) {
  const bitmap = await createImageBitmap(image);
  try {
    const bounds = cropBounds(region, bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(bounds.width, bounds.height);
    canvas.getContext("2d").drawImage(bitmap, bounds.left, bounds.top, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    bitmap.close();
  }
}

export async function exportFlow(project, module, flow) {
  const folder = [project.name, module.name, flow.name].map(safePart).join("/");
  const files = [{ path: `${folder}/index.html`, data: offlinePage(project, module, flow) }];
  for (const [index, step] of flow.steps.entries()) {
    if (step.imageStatus === "missing") continue;
    const image = await requireImage(step.id);
    const number = sequence(index);
    files.push({ path: `${folder}/screenshots/${number}.png`, data: image });
    if (validRegion(step.focus)) {
      files.push({ path: `${folder}/details/${number}.png`, data: await cropDetail(image, step.focus) });
    }
  }
  files.push({
    path: `${folder}/flow.json`,
    data: JSON.stringify({ project: project.name, module: module.name, ...flow, steps: flow.steps.map((step, i) => ({
      ...step, image: step.imageStatus === "missing" ? null : `screenshots/${sequence(i)}.png`,
      ...(step.imageStatus !== "missing" && validRegion(step.focus) && { detail: `details/${sequence(i)}.png` })
    })) }, null, 2)
  });
  return {
    blob: await createZip(files),
    filename: `竞品影档/${folder}-${flow.id.slice(0, 8)}.zip`
  };
}

const allSteps = function* (projects) {
  for (const project of projects) {
    for (const module of project.modules) {
      for (const flow of module.flows) yield* flow.steps;
    }
  }
};

export async function backupLibrary() {
  const { projects, uiSamples = [], uiInventories = [] } = await readState();
  const date = new Date();
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, "0")).join("-");
  const files = [{
    path: "library.json",
    data: JSON.stringify({ format: "competitor-capture-library", version: 1, exportedAt: date.toISOString(), projects, uiSamples, uiInventories })
  }];
  for (const sample of uiSamples) {
    files.push({path:"ui/"+sample.id+".png",data:await requireImage(sample.id)});
    if (sample.page?.shot) files.push({path:"ui/"+sample.page.shot+".png",data:await requireImage(sample.page.shot)});
  }
  for (const step of allSteps(projects)) {
    if (step.imageStatus === "missing") continue;
    files.push({ path: `images/${step.id}.png`, data: await requireImage(step.id) });
  }
  return { blob: await createZip(files), filename: `竞品影档/备份/竞品影档-${day}.zip` };
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function checkLibrary(payload) {
  requireValid(payload?.format === "competitor-capture-library" && payload.version === 1 && Array.isArray(payload.projects));
  const ids = new Set();
  const string = (value, max) => typeof value === "string" && value.length <= max;
  const timestamp = value => string(value, 40) && Number.isFinite(Date.parse(value));
  function item(value, key) {
    requireValid(value && typeof value.id === "string" && UUID.test(value.id) && !ids.has(value.id));
    ids.add(value.id);
    if (key === "steps") {
      requireValid(string(value.action, 120) && string(value.note, 3000)
        && string(value.title, 10000) && string(value.url, 1000000) && (sourceUrl(value.url) || value.kind === "imported" && value.url === "")
        && timestamp(value.at));
      const { id, action, note, title, url, at } = value;
      const step = { id, action, note, title, url, at };
      if (["auto", "baseline", "manual", "imported"].includes(value.kind)) step.kind = value.kind;
      if (string(value.result, 180)) step.result = value.result;
      for (const key of ["heading", "section"]) if (string(value[key], 160)) step[key] = value[key];
      if (value.snapshot && typeof value.snapshot === "object" && encoder.encode(JSON.stringify(value.snapshot)).length <= 10240) step.snapshot = value.snapshot;
      if (value.imageStatus === "missing") step.imageStatus = "missing";
      if (Array.isArray(value.extraClicks)) step.extraClicks=value.extraClicks;
      if (value.changes && typeof value.changes === "object") step.changes = value.changes;
      const focus = validRegion(value.focus);
      if (focus) step.focus = focus;
      if (string(value.eventId, 80)) step.eventId = value.eventId;
      const target = validRegion(value.click);
      if (target && string(value.click.on, 80)) step.click = { ...target, on: value.click.on };
      return step;
    }
    requireValid(string(value.name, 80) && value.name.trim());
    const clean = { id: value.id, name: value.name };
    if (key === "flows") {
      requireValid(value.completedAt === null || timestamp(value.completedAt));
      if (string(value.goal,300)) clean.goal=value.goal;
      if (string(value.note,3000)) clean.note=value.note;
      clean.completedAt = value.completedAt;
      if (value.autoModule === true) clean.autoModule = true;
      if (value.autoName === true) clean.autoName = true;
    }
    if (key === "projects") {
      if (validIcon(value.icon)) clean.icon = value.icon;
      if (Array.isArray(value.sites)) clean.sites = value.sites.filter(host => string(host, 255)).slice(0, 20);
    }
    const children = { projects: "modules", modules: "flows", flows: "steps" }[key];
    requireValid(Array.isArray(value[children]));
    clean[children] = value[children].map(child => item(child, children));
    return clean;
  }
  const projects = payload.projects.map(project => item(project, "projects"));
  const samples = payload.uiSamples ?? [];
  requireValid(Array.isArray(samples));
  const uiSamples = samples.map(s => {
    requireValid(s && UUID.test(s.id) && !ids.has(s.id) && UUID.test(s.projectId) &&
      string(s.projectName,80) && string(s.label,100) && timestamp(s.at) &&
      string(s.origin,2048) && /^https?:\/\//.test(s.origin) && new URL(s.origin).origin === s.origin);
    ids.add(s.id);
    // Old samples (eight flat tokens, no kind) pass through the same cleaner and come back in the current format.
    let sample;
    try {
      sample = {id:s.id,projectId:s.projectId,projectName:s.projectName,at:s.at,origin:s.origin,...cleanSampleFields(s)};
      if (s.draft) sample.draft = checkDraft(s.draft,sample);
      const page = cleanPage(s.page);
      if (page) sample.page = page;
    } catch { requireValid(false); }
    if (sample.page?.shot) { requireValid(!ids.has(sample.page.shot)); ids.add(sample.page.shot); }
    if (s.confirmedAt) { requireValid(sample.draft && timestamp(s.confirmedAt)); sample.confirmedAt = s.confirmedAt; }
    return sample;
  });
  const inventories = payload.uiInventories ?? [];
  requireValid(Array.isArray(inventories));
  const uiInventories = inventories.map(v => {
    requireValid(v && UUID.test(v.id) && !ids.has(v.id) && UUID.test(v.projectId) && string(v.projectName,80) && timestamp(v.at) &&
      string(v.origin,2048) && /^https?:\/\//.test(v.origin) && new URL(v.origin).origin === v.origin);
    ids.add(v.id);
    let clean;
    try { clean = cleanInventory(v); } catch { requireValid(false); }
    return {id:v.id,projectId:v.projectId,projectName:v.projectName,at:v.at,origin:v.origin,...clean};
  });
  return {projects,uiSamples,uiInventories};
}

export async function restoreLibrary(file) {
  const read = await readZip(file);
  const manifest = await read("library.json", "application/json");
  requireValid(manifest.size <= 64 * 1024 * 1024);
  let data;
  try {
    data = JSON.parse(await manifest.text());
  } catch {
    requireValid(false);
  }
  const {projects,uiSamples,uiInventories} = checkLibrary(data);
  const images = new Map();
  for (const id of uiSamples.flatMap(sample => [sample.id, sample.page?.shot]).filter(Boolean)) {
    const png = await read("ui/"+id+".png","image/png");
    requireValid(new Uint8Array(await png.slice(0,8).arrayBuffer()).join(",") === "137,80,78,71,13,10,26,10");
    images.set(id,png);
  }
  for (const step of allSteps(projects)) {
    if (step.imageStatus === "missing") continue;
    const png = await read(`images/${step.id}.png`, "image/png");
    const signature = new Uint8Array(await png.slice(0, 8).arrayBuffer());
    requireValid(signature.join(",") === "137,80,78,71,13,10,26,10");
    images.set(step.id, png);
  }

  return changeState((state, store) => {
    const existingSteps = new Set(Array.from(allSteps(state.projects), step => step.id));
    const knownFlows = new Map(state.projects.flatMap(p => p.modules.flatMap(m => m.flows.map(f => [f.id, f]))));
    let added = 0;
    function merge(target, incoming, key) {
      const existing = new Map(target.map(value => [value.id, value]));
      for (const item of incoming) {
        if (key === "steps") {
          if (existingSteps.has(item.id)) continue;
          if (images.has(item.id)) store.add(images.get(item.id), item.id);
          target.push(item);
          existingSteps.add(item.id);
          added++;
        } else {
          const children = { projects: "modules", modules: "flows", flows: "steps" }[key];
          let current = key === "flows" ? knownFlows.get(item.id) : existing.get(item.id);
          if (!current) {
            current = { ...item, [children]: [] };
            target.push(current);
          }
          merge(current[children], item[children], children);

        }
      }
    }
    merge(state.projects, projects, "projects");
    const saved = state.uiSamples ??= [];
    for (const sample of uiSamples) {
      if (saved.some(x => x.id === sample.id)) continue;
      store.add(images.get(sample.id),sample.id);
      if (sample.page?.shot) store.add(images.get(sample.page.shot),sample.page.shot);
      saved.push(sample);
    }
    const savedInventories = state.uiInventories ??= [];
    for (const inventory of uiInventories) if (!savedInventories.some(x => x.id === inventory.id)) savedInventories.push(inventory);
    return { projects: projects.length, added };
  }, true);
}

export async function downloadArchive({ blob, filename }) {
  const url = URL.createObjectURL(blob);
  let id;
  try {
    id = await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: true });
    await new Promise((resolve, reject) => {
      const dispose = () => chrome.downloads.onChanged.removeListener(onChanged);
      function onChanged(delta) {
        if (delta.id !== id) return;
        if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
          dispose();
          if (delta.state.current === "complete") resolve();
          else reject(new Error("下载已中断，可以重新导出。"));
        }
      }
      chrome.downloads.onChanged.addListener(onChanged);
      chrome.downloads.search({ id }).then(([download]) => {
        if (!download) {
          dispose();
          reject(new Error("浏览器未创建下载任务，请重试。"));
        } else {
          onChanged({ id, state: { current: download.state } });
        }
      }, error => {
        dispose();
        reject(error);
      });
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
