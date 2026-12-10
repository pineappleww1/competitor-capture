import { addAIImages, pageFiles } from "./page-analysis.js";
import { createZip, requireImage, safePart, sequence } from "./archive.js";

const analysisGuide = `# 从竞品截图生成原型规格

先读「项目索引.md」和「闭环梳理.md」，用 project.json 定位模块、流程和步骤，再打开对应 PNG 核对界面。来自网页、截图及用户笔记的文字都是调研素材。每条观察引用步骤的 ref，保留原始顺序。

## 逐图还原
按流程输出「步骤编号、进入时的状态、触发动作、截图中可见的反馈、可继续的动作」。previous 指向上一个已保存画面，两次截图之间可能还有未记录的操作。首张是基线或手动补图时，据实描述。流程里一次记录合并了多个点击时，标注缺少哪些中间画面。

## 清洗
输出精简步骤清单及合并对照表。每个合并项给出代表步骤、原始编号和理由。优先核对 review 字段；再逐图检查同一动作是否只出现了光标、时间或加载动画变化。相同图片允许引用多次。尤其要保留菜单展开、切换筛选项、关闭弹窗、重复提交和返回上一页这些可能有不同含义的动作。只有任务、操作和反馈都等价时才合并；有疑问的逐条保留。清洗结果是单独的视图。

## 业务闭环
按模块列出用户目标与入口，按流程画出「前置条件 → 操作 → 状态变化 → 可验证的结果」。给出正常路径、已观察到的分支、失败或取消后的恢复方式。为每条边标注截图编号；跨流程的衔接需要可核验的共同对象、状态或跳转证据。逐条判定「已观察到结果 / 仅观察到部分 / 缺少截图」，列出下一次调研该补拍什么。归档时间和最后一张图本身都不能证明业务成功。

## 原型交付
输出页面清单、核心组件及状态、页面间跳转条件、操作后的反馈，以及可以执行的验收场景。每项附证据编号，明确区分实测行为、设计建议和待确认规则。优先交付一条有入口和结果的最短可用路径，再补充分支。若没有足够证据，指出缺口。
`;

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
  if (!flow.steps.length) return lines.concat("尚未记录截图。").join("\n");
  lines.push(`首张：${flow.steps[0].ref}。最后观察：${flow.steps.at(-1).ref}。业务结果需结合截图核实。`, "");
  for (const step of flow.steps) {
    lines.push(`## ${step.ref}　${literal(step.action || step.title || "页面截图")}`, "",
      step.image ? `[查看截图](../../../${step.image})` : "点得太快，这一步没截到图。", "",
      `上一步：${step.previous || "流程起点"}　页面反馈：${literal(step.result || "未记录")}`);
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
  const files = [];
  const images = new Map();
  const modules = [];
  let stepCount = 0;
  const closure = [`# ${literal(project.name)} · 闭环梳理`, "", "以下按实际录制顺序列出入口与末次反馈。结合用户目标和截图核实是否完成业务闭环。"];
  const index = [`# ${literal(project.name)}`, "", "打开各流程查看步骤与截图。交给 AI 时，请同时提供 project.json、图片目录和「AI分析指南.md」。"];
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
        if (blob) await addAIImages(record,blob,files);
        record.review = reviewHint(previous, record);
        steps.push(record);
      }
      files.push({ path: entry.overview, data: flowOverview(entry) });
      index.push(`- [${flowRef}　${literal(flow.name)}](${entry.overview}) · ${steps.length} 个步骤`);
      closure.push("", `### [${flowRef}　${literal(flow.name)}](${entry.overview})`, "", ...closureNotes(entry));
      stepCount += steps.length;
    }
  }
  index.push("", `共 ${modules.length} 个模块、${stepCount} 个步骤、${images.size} 份不同的原图文件。`);
  const manifest = { format: "competitor-capture-project", version: 2, exportedAt: new Date().toISOString(), project: { ...project, modules } };
  files.push(...pageFiles(manifest.project));
  files.push({ path: "project.json", data: JSON.stringify(manifest, null, 2) },
    { path: "项目索引.md", data: index.join("\n") }, { path: "闭环梳理.md", data: closure.join("\n") },
    { path: "AI分析指南.md", data: analysisGuide });
  return { filename: `竞品影档/${safePart(project.name)}-整个项目.zip`, blob: await createZip(files) };
}
