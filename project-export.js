import { readState } from "./db.js";
import { uiSampleFiles } from "./component-export.js";
import { crossPageChanges, differentPage } from "./state-difference.js";
import { addAIImages, pageFiles } from "./page-analysis.js";
import { createZip, requireImage, safePart, sequence } from "./archive.js";

// Packaged verbatim at the archive root; the texts live in ai-docs/ so they can be reviewed as files.
export const AI_DOCS = ["读我.md", "AI分析指南.md", "模板-页面卡.md", "模板-原型规划.md", "示例-页面卡.md"];
export async function aiDocFiles(read = name => fetch(new URL("./ai-docs/" + name, import.meta.url)).then(response => {
  if (!response.ok) throw new Error("扩展缺少 ai-docs/" + name + "，导出已停止。");
  return response.text();
})) {
  return Promise.all(AI_DOCS.map(async name => ({ path: name, data: await read(name) })));
}

// Keep captured labels as literal text when the index is opened in a Markdown viewer.
const literal = value => String(value ?? "").replace(/\s+/g, " ").replace(/[&<>\\`*_[\]#!|~]/g,
  char => `&#${char.codePointAt(0)};`);

function reviewHint(previous, step) {
  if (!previous) return "";
  if (step.image && previous.image === step.image) {
    if (step.action && previous.action === step.action && previous.url === step.url
      && previous.kind === step.kind && previous.result === step.result && previous.note === step.note) {
      return "相邻步骤的原图、操作和记录反馈相同，核对是否重复执行";
    }
    return "相邻步骤使用同一原图，分别核对操作含义";
  }
  if (previous.url === step.url && previous.action && previous.action === step.action) {
    return "相邻步骤重复操作，画面文件不同，核对选项或结果是否变化";
  }
  return "";
}

function flowOverview(flow) {
  const lines = [`# ${literal(flow.name)}`, "", `录制状态：${flow.completedAt ? "已归档" : "草稿"} · ${flow.steps.length} 个步骤`, ""];
  if (flow.goal) lines.push("想验证什么：" + literal(flow.goal), "");
  if (flow.note) lines.push("哪里值得学：" + literal(flow.note), "");
  if (!flow.steps.length) return lines.concat("尚未记录截图。").join("\n");
  lines.push(`首张：${flow.steps[0].ref}。最后观察：${flow.steps.at(-1).ref}。业务结果需结合截图核实。`, "");
  for (const step of flow.steps) {
    lines.push(`## ${step.ref}　${literal(step.action || step.title || "页面截图")}`, "",
      step.image ? `[查看截图](../../../${step.image})` : "点得太快，这一步没截到图。", "",
      `上一步：${step.previous || "流程起点"}　页面反馈：${literal(step.result || "未记录")}`);
    if (Number.isFinite(step.snapshot?.captureMs)) lines.push("", `文字快照耗时 ${step.snapshot.captureMs} ms`);
    if (step.note) lines.push("", `笔记：${literal(step.note)}`);
    if (step.review) lines.push("", `清洗复核：${step.review}`);
    lines.push("");
  }
  return lines.join("\n");
}

function closureNotes(flow) {
  if (!flow.steps.length) return ["尚缺入口、操作和结果截图。"];
  const first = flow.steps[0];
  const last = flow.steps.at(-1);
  const notes = [
    `- 入口画面：${first.ref} · ${literal(first.heading || first.title || first.action || "未标注")}`,
    `- 末次操作：${last.ref} · ${literal(last.action || "未记录操作名称")}`,
    `- 最后可见反馈：${literal(last.result || "缺少结果描述，请核对末张截图")}`
  ];
  if (first.kind !== "baseline") notes.push("- 待核对：首张缺少起始状态标记，请确认进入条件。");
  if (flow.steps.length === 1) notes.push("- 待补拍：仅有一张截图，缺少操作前后的对照。");
  const merged = flow.steps.filter(step => step.action?.includes(" → ")).map(step => step.ref);
  if (merged.length) notes.push(`- 待核对：${merged.join("、")} 将多次操作记录在同一步，中间状态可能缺失。`);
  if (last.result?.includes("截图时页面仍在变化")) notes.push("- 待补拍：末张仍在加载，请记录稳定后的结果。");
  return notes;
}

export async function exportProject(project) {
  const docs = await aiDocFiles();
  const { icon, ...details } = project;
  const files = [];
  let imageCount = 0;
  const modules = [];
  let stepCount = 0;
  const closure = [`# ${literal(project.name)} · 闭环梳理`, "", "以下按实际录制顺序列出入口与末次反馈。结合用户目标和截图核实是否完成业务闭环。"];
  const index = [`# ${literal(project.name)}`, "", "AI 请先读《读我.md》。", "", "人看的话：各流程的「流程.md」按录制顺序列出原始步骤与截图。"];
  for (const [m, module] of project.modules.entries()) {
    const moduleRef = "M" + sequence(m);
    const flows = [];
    modules.push({ ...module, flows });
    index.push("", `## ${moduleRef}　${literal(module.name)}`, "");
    closure.push("", `## ${moduleRef}　${literal(module.name)}`);
    if (!module.flows.length) {
      index.push("尚未记录流程。");
      closure.push("", "尚无流程证据。");
    }
    for (const [f, flow] of module.flows.entries()) {
      const flowRef = "F" + sequence(f);
      const dir = `modules/${moduleRef}/${flowRef}`;
      const images = new Map();
      const steps = [];
      const entry = { ...flow, overview: dir + "/流程.md", steps };
      flows.push(entry);
      for (const [i, step] of flow.steps.entries()) {
        const number = sequence(i);
        let image = null, blob;
        if (step.imageStatus !== "missing") {
          blob = await requireImage(step.id);
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
          const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
          image = images.get(hash);
          if (!image) {
            image = `${dir}/${number}.png`;
            images.set(hash, image);
            files.push({ path: image, data: blob });
          }
        }
        const previous = steps.at(-1);
        const record = { ...step, ref: `${moduleRef}-${flowRef}-S${number}`, previous: previous?.ref ?? null, image };
        // Older recorders compared tables, filters and fields of the list with those of the new page.
        const navigation = record.changes?.navigation;
        if (navigation && differentPage(navigation.from,navigation.to)) record.changes = crossPageChanges(record.changes);
        if (blob) await addAIImages(record,blob,files);
        record.review = reviewHint(previous, record);
        steps.push(record);
      }
      imageCount += images.size;
      files.push({ path: entry.overview, data: flowOverview(entry) });
      index.push(`- [${flowRef}　${literal(flow.name)}](${entry.overview}) · ${steps.length} 个步骤`);
      closure.push("", `### [${flowRef}　${literal(flow.name)}](${entry.overview})`, "", ...closureNotes(entry));
      stepCount += steps.length;
    }
  }
  index.push("", `共 ${modules.length} 个模块、${stepCount} 个步骤、${imageCount} 份流程内去重后的原图文件。`);
  const manifest = { format: "competitor-capture-project", version: 2, exportedAt: new Date().toISOString(), project: { ...details, modules } };
  const uiState = await readState();
  const samples = (uiState.uiSamples || []).filter(s => s.projectId === project.id);
  const inventories = (uiState.uiInventories || []).filter(s => s.projectId === project.id);
  if (samples.length || inventories.length) {
    if (samples.length) manifest.project.uiSamples = samples;
    files.push(...await uiSampleFiles(samples, inventories));
  }
  files.push(...pageFiles(manifest.project));
  files.push({ path: "project.json", data: JSON.stringify(manifest, null, 2) },
    { path: "项目索引.md", data: index.join("\n") }, { path: "闭环梳理.md", data: closure.join("\n") },
    ...docs);
  return { filename: `竞品影档/${safePart(project.name)}-整个项目.zip`, blob: await createZip(files) };
}
