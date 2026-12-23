import { validRegion } from "./recording-state.js";
import { crossPageChanges, differentPage } from "./state-difference.js";

const actionLabel = action => (action || "").split(" → ").at(-1).replace(/^点击\s*/, "").trim();
const isSave = action => /^(?:保存|提交|确认提交|确认保存)(?:$|并|修改|更改|订单|表单)/.test(actionLabel(action).replace(/\s+/g, ""));
const usable = value => typeof value === "string" && value.trim() && value.length <= 60 && !/https?:|^\/|[?&]\w+=|^（默认）$/.test(value);
function titleCandidate(page, rank, value) {
  if (!usable(value) || /(?:有限公司|集团公司|股份公司)|^o_\w+$/.test(value)) return;
  const prior = page.titles.get(value);
  if (!prior || rank < prior.rank) page.titles.set(value, { rank, count: 1 });
  else if (prior.rank === rank) prior.count++;
}
function pageTitle(page) {
  return [...page.titles].sort(([,a],[,b]) => a.rank-b.rank || b.count-a.count)[0]?.[0] || "未命名页面";
}
const vague = /界面局部变化|可见界面发生变化|未检测到明显|点击后的页面状态/;
const md = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/[&<>\\`*[\]_|#!]/g, (c) => "&#" + c.codePointAt(0) + ";");
// "M002-F010-S004、M002-F010-S005、M002-F010-S006" → "M002-F010-S004~S006"; other refs stay as they are.
export function compressRefs(refs) {
  const groups = new Map();
  for (const ref of new Set(refs)) {
    const match = /^(.*?[A-Za-z])(\d+)$/.exec(ref);
    const key = match ? match[1] : "\u0000" + ref;
    if (!groups.has(key)) groups.set(key, []);
    if (match) groups.get(key).push({ n: Number(match[2]), digits: match[2] });
  }
  const out = [];
  for (const [prefix, items] of groups) {
    if (prefix.startsWith("\u0000")) { out.push(prefix.slice(1)); continue; }
    const tail = prefix.match(/[A-Za-z]+$/)[0];
    items.sort((a, b) => a.n - b.n);
    for (let i = 0; i < items.length; ) {
      let j = i;
      while (j + 1 < items.length && items[j + 1].n === items[j].n + 1) j++;
      out.push(prefix + items[i].digits + (j > i ? "~" + tail + items[j].digits : ""));
      i = j + 1;
    }
  }
  return out.join("、");
}
// Old snapshots put selects of a form (a page with required fields) under filters as well.
function legacyFormSelects(snap) {
  if (!snap || snap.rules >= 2) return new Set();
  const fields = [...(snap.fields ?? []), ...(snap.dialog?.fields ?? [])];
  if (!fields.some((f) => f.required)) return new Set();
  const labels = new Set(fields.map((f) => f.label).filter(Boolean));
  return new Set((snap.filters ?? []).map((f) => f.label).filter((label) => labels.has(label)));
}
function pageKey(step, flow) {
  try {
    const url = new URL(step.url);
    const parts = url.pathname
      .split("/")
      .filter(Boolean)
      .map((part) => (/^(?=[\w-]*\d)[\w-]{12,}$/.test(part) ? ":id" : part));
    return url.host + "/" + parts.join("/");
  } catch {
    return "无来源/" + flow.id;
  }
}

async function scaled(bitmap, rect, type) {
  const ratio = Math.min(1, 1600 / Math.max(rect.w, rect.h));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(rect.w * ratio)),
    Math.max(1, Math.round(rect.h * ratio)),
  );
  canvas
    .getContext("2d")
    .drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type, quality: 0.85 });
}

export async function addAIImages(step, blob, files) {
  const bitmap = await createImageBitmap(blob);
  try {
    const w = bitmap.width,
      h = bitmap.height;
    step.aiImage = "ai/" + step.ref + ".jpg";
    files.push({ path: step.aiImage, data: await scaled(bitmap, { x: 0, y: 0, w, h }, "image/jpeg") });
    const box = validRegion(step.focus);
    if (!box) return;
    const x = Math.max(0, Math.floor((box.x - box.w * 0.05) * w)),
      y = Math.max(0, Math.floor((box.y - box.h * 0.05) * h));
    const right = Math.min(w, Math.ceil((box.x + box.w * 1.05) * w)),
      bottom = Math.min(h, Math.ceil((box.y + box.h * 1.05) * h));
    step.focusImage = "ai/" + step.ref + "-focus.png";
    files.push({
      path: step.focusImage,
      data: await scaled(bitmap, { x, y, w: right - x, h: bottom - y }, "image/png"),
    });
  } finally {
    bitmap.close();
  }
}

function evidence(map, value, ref) {
  if (!value) return;
  const refs = map.get(value) ?? new Set();
  refs.add(ref);
  map.set(value, refs);
}
const evidenceList = (map) => Array.from(map, ([value, refs]) => ({ value, refs: [...refs] }));
function newPage(key) {
  return {
    key,
    titles: new Map(),
    flows: new Set(),
    steps: [],
    images: [],
    entered: [],
    exited: [],
    allValues: new Map(),
    defaults: new Map(),
    tested: new Map(),
    inside: 0,
    states: new Map(),
    representatives: new Map(),
    fieldExamples: new Map(),
    changes: [],
    log: [],
    snapshot: Object.fromEntries(
      [
        "breadcrumb",
        "nav",
        "tabs",
        "dialogs",
        "fields",
        "defaultValues",
        "testValues",
        "otherValues",
        "columns",
        "tableStates",
        "buttons",
        "filters",
        "messages",
        "menus",
        "menuOptions",
      ].map((k) => [k, new Map()]),
    ),
  };
}
function representative(page, step, why, priority) {
  if (!step.image) return;
  const key = step.image;
  let rep = page.representatives.get(key);
  if (!rep) {
    rep = {
      ref: step.ref,
      image: step.image,
      aiImage: step.aiImage,
      focusImage: step.focusImage ?? null,
      priority, evidence: [],
    };
    page.representatives.set(key, rep);
  }
  if (priority < rep.priority) Object.assign(rep, {ref: step.ref, aiImage: step.aiImage, focusImage: step.focusImage ?? null});
  rep.priority = Math.min(rep.priority, priority);
  rep.evidence.push({ ref: step.ref, reason: why });
}
function mergeSnapshot(page, step) {
  const snap = step.snapshot ?? {},
    data = page.snapshot;
  const add = (key, value) => evidence(data[key], value, step.ref);
  for (const key of ["breadcrumb", "buttons", "messages"]) for (const v of snap[key] ?? []) add(key, v);
  add("nav", snap.nav);
  for (const menu of snap.menus ?? []) {
    for (const option of menu.options) add("menuOptions", (menu.field || "下拉选项") + " · " + option);
    if (menu.truncated) add("menuOptions", (menu.field || "下拉选项") + " · 选项记录已截断，请复核原图");
  }
  for (const tab of snap.tabs ?? []) add("tabs", tab.label);
  add("dialogs", snap.dialog?.title);
  for (const button of snap.dialog?.buttons ?? []) add("buttons", button);
  for (const field of [...(snap.fields ?? []), ...(snap.dialog?.fields ?? [])]) {
    if (field.label) {
      add("fields", field.label + " · " + field.type + (field.required ? " · 必填" : ""));
      if (field.value) evidence(page.allValues, field.label + " = " + field.value, step.ref);
    }
  }
  const formSelects = legacyFormSelects(snap);
  for (const table of snap.tables ?? []) {
    for (const col of table.headers ?? []) add("columns", col);
    add("tableStates", [table.total, table.empty].filter(Boolean).join(" · "));
  }
  for (const f of snap.filters ?? [])
    if (!formSelects.has(f.label)) add(
      "filters",
      [f.label, ...(f.options ?? []), f.selected?.length ? "已选 " + f.selected.join("、") : ""]
        .filter(Boolean)
        .join(" · "),
    );
}

export function organizePages(project) {
  const pages = new Map(),
    edges = new Map(),
    gaps = [],
    goals = [];
  const gap = (ref, reason) => gaps.push({ ref, reason });
  for (const module of project.modules)
    for (const flow of module.flows) {
      const name = module.name + " / " + flow.name;
      goals.push({ name, goal: flow.goal ?? "", ref: flow.steps[0]?.ref ?? flow.id });
      if (!flow.goal) gap(name, "流程没有填写验证目标");
      let prev = null,
        dialog = "",
        openMenu = null,
        entryValues = null,
        awaitingReturn = null;
      const reportReturn = () => {
        if (awaitingReturn) gap(awaitingReturn.ref, "未确认保存后回到列表或详情，请按验证目标核实结果");
      };
      for (const step of flow.steps) {
        const key = pageKey(step, flow);
        if (!pages.has(key)) pages.set(key, newPage(key));
        const p = pages.get(key),
          res = step.result ?? "",
          action = step.action ?? "";
        const kind = res.split(" · ")[0],
          label = res.split(" · ")[1] ?? "";
        const cross = prev && prev.p !== p;
        const navigation = step.changes?.navigation;
        const crossStep = cross || Boolean(navigation && differentPage(navigation.from, navigation.to));
        // A step that lands on another page compares two different pages; only its messages and layers mean anything.
        let changes = crossStep ? crossPageChanges(step.changes) : step.changes;
        const formSelects = legacyFormSelects(step.snapshot);
        if (changes?.filters?.some((f) => formSelects.has(f.label))) {
          const moved = changes.filters.filter((f) => formSelects.has(f.label)).map((f) => ({
            label: f.label, from: [f.from ?? []].flat().join("、"), to: [f.to ?? []].flat().join("、"),
          }));
          changes = { ...changes, filters: changes.filters.filter((f) => !formSelects.has(f.label)),
            fields: [...(changes.fields ?? []), ...moved] };
        }
        if (cross || kind === "跳转" || kind === "弹窗消失") dialog = "";
        if (step.snapshot) dialog = step.snapshot.dialog?.title || (step.snapshot.dialog ? "未命名弹窗" : "");
        else if (kind === "弹窗") dialog = label || "未命名弹窗";
        const tab = step.snapshot?.tabs?.find((t) => t.selected)?.label || step.section || "（默认）";
        const menu = kind === "菜单" ? label || "下拉" : "";
        const state = JSON.stringify([tab, dialog]);
        p.steps.push(step.ref);
        p.flows.add(name);
        titleCandidate(p, 0, step.snapshot?.breadcrumb?.at(-1));
        titleCandidate(p, 1, step.heading);
        titleCandidate(p, 2, step.snapshot?.nav?.split(" / ").at(-1));
        if (cross || !prev || kind === "跳转") {
          const entry = actionLabel(action);
          if (!/^(自动录制起点|页面跳转|页面|开始|进入|返回|关闭|取消|Close|保存)$/.test(entry.replace(/\s+/g,""))) {
            const contextual = /^(新建|编辑|详情)$/.test(entry) && usable(flow.name);
            titleCandidate(p, 3, contextual ? entry + " · " + flow.name : entry);
          }
        }
        const segment = key.split("/").slice(1).filter(v => v && v !== ":id").at(-1);
        const detail = /\/(?:drawerDetail|detail)(?:\/|$)/i.test(key);
        if (detail && /(?:资料|详情)$/.test(tab)) titleCandidate(p, 2, tab);
        if (detail && /(?:公司|集团)/.test(actionLabel(action)))
          titleCandidate(p, 3, /\/tender\//.test(key) ? "招标项目详情" : "企业详情");
        if (detail) titleCandidate(p, 4, (usable(flow.name) ? flow.name + " · " : "") + "详情");
        titleCandidate(p, 4, segment);
        titleCandidate(p, 5, step.title);
        if (step.image) p.images.push({ref: step.ref, image: step.image});
        mergeSnapshot(p, step);
        evidence(p.snapshot.tabs, tab, step.ref);
        evidence(p.snapshot.dialogs, dialog, step.ref);
        evidence(p.snapshot.menus, menu, step.ref);
        if (changes && Object.entries(changes).some(([k, v]) => k !== "crossPage" && (Array.isArray(v) ? v.length : v)))
          p.changes.push({ ref: step.ref, ...changes });
        for (const f of changes?.fields ?? [])
          if (f.label && !f.from && f.to) evidence(p.tested, f.label + " = " + f.to, step.ref);
        // Filled in before this click: on a page change they belong to the page being left.
        const owner = crossStep && prev ? prev.p : p;
        for (const f of changes?.entered ?? [])
          if (f.label && f.to) {
            evidence(owner.allValues, f.label + " = " + f.to, step.ref);
            if (!f.from) evidence(owner.tested, f.label + " = " + f.to, step.ref);
          }
        const shownFields = [...(step.snapshot?.fields ?? []), ...(step.snapshot?.dialog?.fields ?? [])];
        if (!prev || crossStep || kind === "跳转") entryValues = prev ? new Map() : null;
        if (prev && (crossStep || kind === "跳转"))
          for (const field of shownFields)
            if (field.label) {
              evidence(p.defaults, field.label + " = " + (field.value || "（空）"), step.ref);
              entryValues.set(field.label, field.value || "");
            }
        // Empty when this visit began and filled now: typed by the researcher even if no change was recorded.
        for (const field of shownFields)
          if (field.label && field.value && entryValues?.get(field.label) === "")
            evidence(p.tested, field.label + " = " + field.value, step.ref);
        p.log.push({
          ref: step.ref, action: action || step.title || "", note: step.note || "", result: res,
          image: Boolean(step.image), snapshot: step.snapshot ? (step.snapshot.rules >= 2 ? "有" : "旧版") : "无",
        });
        if (!p.states.has(state)) p.states.set(state, { tab, dialog, refs: [], imageRef: null });
        const st = p.states.get(state);
        st.refs.push(step.ref);
        if (!st.imageRef && step.image) {
          st.imageRef = step.ref;
          representative(p, step, "首次记录该状态", 3);
        }
        if ([changes?.fields, changes?.tables, changes?.filters].some((list) => list?.length))
          representative(p, step, "字段、列表或筛选值变化", 4);
        const fieldLabel = actionLabel(action).replace(/（(?:下拉|输入框)）$/, "");
        const panel = step.snapshot?.menus?.find(m => m.options.length && (m.field === fieldLabel || !m.field));
        const focused = kind === "聚焦" || changes?.focusedField === fieldLabel;
        if (step.image && (panel || focused || /（下拉）$/.test(action))) {
          const quality = panel ? (panel.truncated ? 2 : 3) : focused ? 2 : 1;
          const exampleKey = (panel || menu ? "菜单 " : "控件 ") + fieldLabel;
          const old = p.fieldExamples.get(exampleKey);
          if (!old || quality >= old.quality) p.fieldExamples.set(exampleKey,{step,quality,
            reason:panel || menu ? "展开选项 · " + fieldLabel : "查看输入控件 · " + fieldLabel});
        }
        if (isSave(action)) representative(p, step, "保存类操作后", 1);
        if (kind === "提示" || /报错|错误|失败/.test(res) || changes?.messages?.length)
          representative(p, step, "提示或报错", 0);
        else if (vague.test(res) && !menu) representative(p, step, "需复看反馈", 5);
        if (cross) {
          representative(prev.p, prev.step, "离开页面前", 2);
          const edgeKey = JSON.stringify([prev.p.key, key, action]);
          if (!edges.has(edgeKey)) edges.set(edgeKey, { from: prev.p.key, to: key, action, refs: [] });
          edges.get(edgeKey).refs.push([prev.step.ref, step.ref]);
          prev.p.exited.push({ from: prev.step.ref, via: step.ref, action: action || "页面跳转", to: key });
        }
        if (!prev) p.entered.push({ start: true, via: step.ref });
        else if (cross) p.entered.push({ fromPage: prev.p.key, from: prev.step.ref, via: step.ref, action: action || "页面跳转" });
        if (prev && !cross && prev.state !== state) p.inside++;
        if (action.includes(" → ")) gap(step.ref, "合并了多次点击，中间画面缺失");
        if (/仍在变化|未等稳定/.test(res)) gap(step.ref, "未等到画面稳定");
        if (/未检测到明显/.test(res)) gap(step.ref, "未检测到画面变化，请核对反馈");
        if (!step.image) gap(step.ref, "此步骤缺图");
        if (step.kind === "auto" && !res) gap(step.ref, "缺少页面反馈记录");
        const field = actionLabel(action).replace(/（下拉）$/, "");
        if (openMenu && !cross && field === openMenu.field && !/^(筛选|已选|填写)$/.test(kind)
          && !changes?.filters?.length && !changes?.fields?.length) {
          gap(openMenu.ref, "再次操作同一下拉字段，缺少明确的选中结果");
        }
        openMenu = menu && field && !/^(页面|下拉)$/.test(field) ? {ref:step.ref, field} : null;
        if (isSave(action)) {
          reportReturn();
          awaitingReturn = {ref:step.ref, origin:prev?.p.key ?? key, dialog:prev?.dialog ?? ""};
        }
        if (awaitingReturn) {
          const destination = [step.heading, step.snapshot?.breadcrumb?.at(-1), step.snapshot?.nav,
            tab, kind === "跳转" ? label : "", key].filter(Boolean).join(" ");
          const changedPage = key !== awaitingReturn.origin || Boolean(awaitingReturn.dialog && !dialog)
            || kind === "跳转" || kind === "弹窗消失";
          const validation = [label, ...(changes?.messages ?? [])].join(" ");
          if ((kind === "提示" && /请|必填|失败|无效|错误|不可|不能为空/.test(validation)) ||
            (changedPage && !dialog && /列表|详情|资料|\/(list|detail|drawerDetail)(?:\/|$)/i.test(destination))) awaitingReturn = null;
        }
        prev = { p, step, state, dialog };
      }
      if (!prev) gap(name, "未记录入口及结果");
      reportReturn();
    }
  const sorted = [...pages.values()].sort((a, b) => b.steps.length - a.steps.length);
  const ids = new Map(sorted.map((p, i) => [p.key, "P" + String(i + 1).padStart(2, "0")]));
  for (const p of sorted) {
    const values = p.snapshot;
    for (const [value, refs] of p.defaults) values.defaultValues.set(value, refs);
    for (const [value, refs] of p.tested) values.testValues.set(value, new Set([...refs, ...(p.allValues.get(value) ?? [])]));
    for (const [value, refs] of p.allValues)
      if (!p.defaults.has(value) && !p.tested.has(value)) values.otherValues.set(value, refs);
    for (const {step,reason,quality} of p.fieldExamples.values())
      representative(p,step,reason,quality >= 2 ? 0.5 : 2.5);
    const ranked = [...p.representatives.values()].sort((a,b) => a.priority - b.priority);
    // One generic change is sufficient when more specific evidence is available.
    const weak = ranked.find(r => r.priority === 5);
    const selected = ranked.filter(r => r.priority < 5 || r === weak).slice(0, 8);
    p.selected = selected.sort((a,b) => p.steps.indexOf(a.ref) - p.steps.indexOf(b.ref));
    const shown = new Set(selected.map(r => r.ref));
    p.additional = p.images.filter(image => !shown.has(image.ref));
  }
  const defaultNotes = (list) => {
    const seen = new Map();
    for (const { value } of list) {
      const label = value.split(" = ")[0];
      seen.set(label, (seen.get(label) ?? 0) + 1);
    }
    return list.map((item) => (seen.get(item.value.split(" = ")[0]) > 1
      ? { ...item, note: "各次进入看到的值不同，默认值待确认" } : item));
  };
  return {
    pages: sorted.map((p) => ({
      id: ids.get(p.key),
      key: p.key,
      title: pageTitle(p),
      flows: [...p.flows],
      steps: p.steps,
      entered: p.entered.map(({ fromPage, ...e }) => (fromPage ? { ...e, fromPage: ids.get(fromPage) } : e)),
      exited: p.exited.map((e) => ({ ...e, to: ids.get(e.to) })),
      inside: p.inside,
      states: [...p.states.values()],
      representatives: p.selected,
      additional: p.additional,
      snapshot: Object.fromEntries(Object.entries(p.snapshot).map(([k, v]) =>
        [k, k === "defaultValues" ? defaultNotes(evidenceList(v)) : evidenceList(v)])),
      changes: p.changes,
      log: p.log,
    })),
    edges: [...edges.values()].map((e) => ({ ...e, from: ids.get(e.from), to: ids.get(e.to) })),
    gaps,
    goals,
  };
}

// Compact rows: the flow prefix is written once per flow, "点击" is dropped, a repeat says 同上.
function logRows(log) {
  let flow = "", last = null;
  return log.map((s) => {
    const prefix = s.ref.replace(/S\d+$/, "");
    const same = prefix === flow && last;
    const ref = same && prefix ? s.ref.slice(prefix.length) : s.ref;
    const action = md(s.action.replace(/^点击\s*/, "")) || "—";
    const result = md(s.result) || "未记录";
    const row = `| ${ref} | ${same && action === last.action ? "同上" : action}${s.note ? "（笔记：" + md(s.note) + "）" : ""} | ${
      same && result === last.result ? "同上" : result} | ${s.image ? "有" : "无"} | ${s.snapshot} |`;
    flow = prefix;
    last = { action, result };
    return row;
  });
}

// compact: false gives the pre-1.4.1 layout (every ref written out, no step table); kept for size comparisons.
// The step table makes a page of only a few steps slightly larger than before; long pages get much smaller.
export function pageFiles(project, { compact = true } = {}) {
  const refs = compact ? compressRefs : (list) => [...new Set(list)].join("、");
  const data = organizePages(project);
  const files = [{ path: "pages.json", data: JSON.stringify(data, null, 2) }];
  const catalog = [
    "# 页面清单",
    "",
    "## 流程验证目标",
    "",
    ...data.goals.map((g) => `- ${md(g.name)}：${md(g.goal || "未填写")}（${md(g.ref)}）`),
    "",
  ];
  const evidenceLine = (e) => `${md(e.value)}（${refs(e.refs)}）` + (e.note ? `（${e.note}）` : "");
  const via = (action) => md(action.replace(/^点击\s*/, "") || "页面跳转");
  const unique = (list) => [...new Set(list)];
  for (const p of data.pages) {
    const path = "页面包/" + p.id + "/page.md";
    catalog.push(
      `- [${p.id}　${md(p.title)}](${path}) · ${md(p.key)} · ${p.steps.length} 步 · ${p.representatives.length} 张代表图`,
    );
    const starts = p.entered.filter((e) => e.start).map((e) => e.via);
    const entered = unique(p.entered.filter((e) => !e.start).map((e) =>
      `- 从 ${e.fromPage} 的 ${e.from} 画面，经过 ${e.via} 的操作「${via(e.action)}」进入`));
    if (starts.length) entered.unshift(`- 流程起点：${refs(starts)}（开始录制时的画面，录制前可能已经操作过）`);
    const exited = unique(p.exited.map((e) => `- 从 ${e.from} 的画面，经过 ${e.via} 的操作「${via(e.action)}」，去了 ${e.to}`));
    const lines = [
      `# ${p.id}　${md(p.title)}`,
      "",
      md(p.key),
      "",
      "来自：" + p.flows.map(md).join("；"),
      "",
      "步骤：" + refs(p.steps),
      "",
      "## 进入",
      "",
      ...(entered.length ? entered : ["- 没有记录"]),
      "",
      "## 离开",
      "",
      ...(exited.length ? exited : ["- 没有记录到离开本页"]),
      "",
      ...(compact ? [
        "## 逐步记录",
        "",
        "截图是操作之后的画面；只写 Sxxx 的行属于上一个写全的流程；S004~S006 是连续三步。快照：旧版、无 见《读我》。",
        "",
        "| 编号 | 操作 | 页面反馈 | 截图 | 快照 |",
        "|---|---|---|---|---|",
        ...logRows(p.log),
        "",
      ] : []),
      "## 代表图",
      "",
    ];
    for (const rep of p.representatives)
      lines.push(
        `- ${rep.ref} [整页](../../${rep.aiImage}) · [原图](../../${rep.image})` +
          (rep.focusImage ? ` · [局部](../../${rep.focusImage})` : "") +
          " · " +
          [...rep.evidence.reduce((groups, e) => groups.set(e.reason, [...(groups.get(e.reason) ?? []), e.ref]), new Map())]
            .map(([reason, list]) => reason + "（" + refs(list) + "）").join("；"),
      );
    if (p.additional.length) lines.push("", "## 其他可补看的步骤", "",
      ...p.additional.map(item => `- [${item.ref} 原图](../../${item.image})`));
    const labels = {
      breadcrumb: "面包屑",
      nav: "导航",
      tabs: "标签",
      dialogs: "弹窗",
      fields: "字段",
      defaultValues: "字段值 · 默认值（从别的页面跳进本页时就有）",
      testValues: "字段值 · 测试值（调研者从空填入，不是默认值）",
      otherValues: "字段值 · 其他记录到的值（录制起点时就有，或从一个值改成另一个值）",
      columns: "列",
      tableStates: "表格状态",
      buttons: "按钮",
      filters: "筛选",
      messages: "提示",
      menus: "菜单反馈摘要",
      menuOptions: "展开的字段与选项",
    };
    for (const [key, items] of Object.entries(p.snapshot))
      if (items.length)
        lines.push("", "## " + labels[key], "", ...items.map((item) => "- " + evidenceLine(item)));
    lines.push("", "## 记录的变化", "", ...p.changes.map((c) => "- " + md(JSON.stringify(c))));
    files.push({ path, data: lines.join("\n") });
  }
  const graph = [
    "# 跨页面跳转",
    "",
    "| 从 | 到 | 操作 | 步骤证据 |",
    "|---|---|---|---|",
    ...data.edges.map(
      (e) => `| ${e.from} | ${e.to} | ${md(e.action)} | ${e.refs.map((r) => r.join(" → ")).join("、")} |`,
    ),
    "",
    "页内状态切换共 " + data.pages.reduce((n, p) => n + p.inside, 0) + " 次。",
  ];
  files.push(
    { path: "页面清单.md", data: catalog.join("\n") },
    { path: "跳转图.md", data: graph.join("\n") },
    {
      path: "缺口清单.md",
      data: ["# 证据缺口", "", ...data.gaps.map((g) => `- ${md(g.ref)} · ${g.reason}`)].join("\n"),
    },
  );
  return files;
}
