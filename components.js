import { changeState, removeSample, restoreSample } from "./db.js";
import { KIND_NAMES, PART_NAMES, PROPS, PROP_NAMES, STATE_NAMES, cleanTokens, draftFromSample, hexColor, mainValues, readable, rulesPrompt, sampleName, tokenRows } from "./component-model.js";
import { componentArchive } from "./component-export.js";
import { downloadArchive } from "./archive.js";
import { askDelete, askForm } from "./dialogs.js";
import { appIcon, attempt, copyText, dayName, h, iconButton, openMenu, shot, toast } from "./ui.js";

const VALUE_NAMES = { primary: "主色", textColors: "文字颜色", pageBackground: "页面底色", cardBackground: "卡片底色", borderColors: "边框色",
  radii: "圆角", shadows: "阴影", fontSizes: "字号", lineHeights: "行高", fontFamilies: "字体", spacings: "间距" };
const FOUND_NAMES = { ...KIND_NAMES, card: "卡片", form: "表单", menu: "菜单", breadcrumb: "面包屑", checkbox: "多选框", radio: "单选框", switch: "开关", datepicker: "日期选择" };
const COLOR_KEYS = ["primary", "textColors", "borderColors", "cardBackground", "pageBackground"];

export const componentProjects = lib => {
  const used = new Set([...(lib.uiSamples ?? []), ...(lib.uiInventories ?? [])].map(item => item.projectId));
  return lib.projects.filter(project => used.has(project.id));
};
const ownerOf = (lib, item) => lib.projects.find(project => project.id === item.projectId) ?? { name: item.projectName };

// ---- The wall ------------------------------------------------------------------------

export function componentsPage(container, ctx, chips) {
  const { lib, route, query } = ctx;
  const mine = item => !route.product || item.projectId === route.product;
  const has = (...words) => !query || words.join(" ").toLowerCase().includes(query);
  const samples = (lib.uiSamples ?? []).filter(mine).toReversed()
    .filter(item => has(sampleName(item), item.projectName, KIND_NAMES[item.kind || "select"]));
  // Later scans of the same page replace earlier ones on the wall.
  const latest = new Map((lib.uiInventories ?? []).filter(mine).map(item => [item.projectId + item.origin + item.path, item]));
  const inventories = [...latest.values()].toReversed().filter(item => has(item.title, item.projectName, "颜色 字号 字体"));
  const open = id => ctx.go({ ...route, comp: id });

  const blocks = Object.keys(KIND_NAMES).map(kind => [kind, samples.filter(item => (item.kind || "select") === kind)]).filter(([, list]) => list.length)
    .map(([kind, list]) => h("section", {}, h("h2", {}, KIND_NAMES[kind]), h("div", { class: "grid", style: "--col:250px;gap:26px 18px" }, list.map(item =>
      h("button", { class: "comp", onclick: () => open(item.id) }, h("span", { class: "tile" }, shot(item, 0)),
        h("span", { class: "owner" }, appIcon(ownerOf(lib, item), 20), h("strong", {}, sampleName(item))))))));
  if (inventories.length) {
    const owner = item => h("div", { class: "owner" }, appIcon(ownerOf(lib, item), 20), h("strong", {}, ownerOf(lib, item).name), h("small", {}, item.title),
      h("button", { class: "pill", onclick: () => open(item.id) }, "全部数值"));
    blocks.push(h("section", {}, h("h2", {}, "颜色"), h("div", { class: "grid", style: "--col:360px" }, inventories.map(item => {
      const colors = [...new Set(COLOR_KEYS.flatMap(key => item.values[key] ?? []).map(value => hexColor(value.value)).filter(value => /^#\w{6}$/.test(value)))].slice(0, 9);
      return h("div", {}, h("div", { class: "palette" }, colors.map(color => h("button", { style: `background:${color}`, "aria-label": `复制颜色 ${color}`, title: color,
        onclick: () => copyText(color, `已复制 ${color}`) }))), owner(item));
    }))), h("section", {}, h("h2", {}, "字体"), h("div", { class: "grid", style: "--col:360px" }, inventories.map(item => {
      const family = item.values.fontFamilies?.[0]?.value ?? "";
      const sizes = (item.values.fontSizes ?? []).map(value => value.value).toSorted((a, b) => parseFloat(b) - parseFloat(a)).slice(0, 5);
      return h("div", {}, h("div", { class: "type" }, h("strong", {}, family.split(",")[0].replace(/["']/g, "") || "没读到字体"),
        h("div", { class: "sizes" }, sizes.map(size => h("div", {}, h("div", { style: `font-size:${Math.min(56, parseFloat(size))}px;font-family:${family.replace(/[;{}]/g, "")}` }, "文字"),
          h("small", { class: "muted" }, size))))), owner(item));
    }))));
  }
  const main = h("main", { class: "page" }, h("div", { class: "page-head" }, h("h1", {}, "组件")), chips,
    blocks.length ? h("div", { class: "blocks" }, blocks)
      : h("p", { class: "none" }, query ? "没有找到" : "在网页上打开小窗，点「取一个组件」，就会收到这里"));
  container.replaceChildren(main);
}

// ---- One component -------------------------------------------------------------------

let drawer = null;   // { dialog, key }

export function closeComponent() {
  if (!drawer) return;
  const { dialog } = drawer;
  drawer = null;
  dialog.close();
  dialog.remove();
}

export function openComponent(id, ctx) {
  const sample = ctx.lib.uiSamples?.find(item => item.id === id);
  const inventory = sample ? null : ctx.lib.uiInventories?.find(item => item.id === id);
  if (!sample && !inventory) {
    closeComponent();
    return ctx.go({ ...ctx.route, comp: "" }, true);
  }
  const key = JSON.stringify(sample ?? inventory);
  if (drawer?.key === key) return;
  if (!drawer) {
    const dialog = h("dialog", { class: "drawer", "aria-label": "组件详情", tabindex: "-1" });
    const leave = () => ctx.back({ ...ctx.route, comp: "" });
    dialog.addEventListener("cancel", event => { event.preventDefault(); leave(); });
    dialog.addEventListener("pointerdown", event => { if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) leave(); });
    document.body.append(dialog);
    drawer = { dialog, leave };
    dialog.showModal();
    dialog.focus();
  }
  drawer.key = key;
  const toastBox = drawer.dialog.querySelector(".toast");
  drawer.dialog.replaceChildren(...(sample ? sampleDetail(sample, ctx) : inventoryDetail(inventory, ctx)), ...(toastBox ? [toastBox] : []));
}

const head = (item, ctx, items) => h("div", { class: "head" }, appIcon(ownerOf(ctx.lib, item), 28),
  h("span", { class: "muted" }, `${ownerOf(ctx.lib, item).name} · ${dayName(item.at)}`),
  iconButton("more", "更多", event => openMenu(event.currentTarget, items)), iconButton("close", "关闭", drawer.leave));

const valueList = rows => h("dl", { class: "values" }, rows.map(row => h("div", {}, h("dt", {}, row.name),
  h("dd", {}, row.color && h("span", { class: "swatch", style: `background:${row.value}` }), row.value))));

async function edit(id, change, ctx) {
  await changeState(state => {
    const current = state.uiSamples?.find(item => item.id === id);
    if (!current) throw new Error("这个组件已经不在了。");
    // Samples kept from before 2.0 may still lack the ready-to-export form.
    current.draft ??= draftFromSample(current);
    current.confirmedAt ??= current.at;
    change(current);
  });
  await ctx.refresh();
}

function componentText(sample) {
  return [`${ownerOfText(sample)}${sampleName(sample)}（${KIND_NAMES[sample.kind || "select"]}）`,
    ...mainValues(sample).map(row => `- ${row.name}：${row.value}`),
    sample.options?.length ? `- 选项：${sample.options.slice(0, 40).join("、")}${sample.options.length > 40 ? ` 等 ${sample.options.length} 项` : ""}` : "",
    sample.rules ? `使用规则：\n${sample.rules}` : ""].filter(Boolean).join("\n");
}
const ownerOfText = sample => sample.projectName ? `${sample.projectName}：` : "";

function sampleDetail(sample, ctx) {
  const kind = sample.kind || "select";
  const base = sample.draft || draftFromSample(sample);
  const draft = { ...base, kind, tokens: cleanTokens(base.tokens || sample.tokens, kind) };
  const texts = sample.options ?? [];
  const more = h("details", {}, h("summary", {}, "按这些数值画一个"));
  more.addEventListener("toggle", () => {
    if (!more.open || more.children.length > 1) return;
    const demo = document.createElement(kind === "select" ? "research-select" : "research-spec");
    if (kind !== "select") demo.view = "demo";
    demo.config = kind === "select" ? { ...draft, showLabel: false } : draft;
    more.append(demo);
  });
  const all = h("details", {}, h("summary", {}, "全部数值"));
  all.addEventListener("toggle", () => {
    if (!all.open || all.children.length > 1) return;
    all.append(h("table", {}, h("tbody", {}, tokenRows(draft.tokens).filter(row => row.part !== "accent" && row.source !== "fallback").map(row =>
      h("tr", {}, h("td", { class: "muted" }, `${PART_NAMES[row.part] ?? row.part} · ${STATE_NAMES[row.state]}`), h("td", { class: "muted" }, PROP_NAMES[row.prop] ?? row.prop),
        h("td", {}, h("span", { class: "owner", style: "margin:0" }, PROPS[row.prop] === "color" && h("span", { class: "swatch", style: `background:${row.value}` }), readable(row.prop, row.value) || "透明")))))));
  });
  const rules = h("textarea", { class: "field", rows: "5", maxlength: "4000", "aria-label": "使用规则", placeholder: "把 AI 的回答粘贴到这里", value: sample.rules ?? "" });
  return [
    head(sample, ctx, [
      { label: "导出组件", run: () => attempt(async () => {
        const ready = { ...sample, draft: sample.draft ?? draftFromSample(sample), confirmedAt: sample.confirmedAt ?? sample.at };
        await downloadArchive(await componentArchive(ready));
        toast("已导出");
      }) },
      { label: "改名", run: () => askForm({ title: "给组件改名", fields: [{ name: "name", label: "名字", value: sampleName(sample) }], save: async ({ name }) => {
        name = name.trim();
        if (!name) throw new Error("名字不能空着。");
        await edit(sample.id, item => { item.title = name; item.draft.name = name; }, ctx);
      } }) },
      { label: "删除组件", danger: true, run: () => attempt(async () => {
        const removed = await removeSample(sample.id);
        closeComponent();
        ctx.go({ ...ctx.route, comp: "" }, true);
        await ctx.refresh();
        toast("已删除", { label: "撤销", run: async () => { await restoreSample(removed); await ctx.refresh(); } });
      }) }
    ]),
    h("div", { class: "sample-tile" }, shot(sample, 0, sampleName(sample))),
    h("h1", {}, sampleName(sample)),
    valueList(mainValues(sample)),
    texts.length ? h("details", {}, h("summary", {}, `${texts.length} 个选项`), h("pre", { class: "muted" }, texts.join("\n"))) : null,
    more, all,
    h("details", { open: Boolean(sample.rules) }, h("summary", {}, "使用规则"),
      rules,
      h("button", { class: "pill", onclick: event => attempt(async () => {
        const text = rules.value.trim().slice(0, 4000);
        await edit(sample.id, item => { if (text) item.rules = item.draft.rules = text; else { delete item.rules; delete item.draft.rules; } }, ctx);
        toast("已保存");
      }, event.currentTarget) }, "保存"), " ",
      h("button", { class: "pill", onclick: () => copyText(rulesPrompt(sample), "已复制，连同组件图一起发给 AI") }, "让 AI 写")),
    h("div", { class: "foot" }, h("button", { class: "pill big go", onclick: () => copyText(componentText(sample), "已复制这个组件的数值") }, "复制给 AI"))
  ].filter(Boolean);
}

function inventoryDetail(item, ctx) {
  const rows = Object.entries(VALUE_NAMES).flatMap(([key, name]) => (item.values[key] ?? []).map((value, index) => ({ key, name: index ? "" : name, ...value })));
  const text = [`${item.projectName}：${item.title} 的颜色和字号`,
    ...Object.entries(VALUE_NAMES).filter(([key]) => item.values[key]?.length).map(([key, name]) => `- ${name}：${item.values[key].map(value => hexColor(value.value) || value.value).join("、")}`)].join("\n");
  return [
    head(item, ctx, [{ label: "删除", danger: true, run: () => askDelete({ title: "删除这份颜色和字号？", text: `「${item.title}」的结果会删掉，删掉后找不回来。`, run: async () => {
      await changeState(state => { state.uiInventories = (state.uiInventories ?? []).filter(entry => entry.id !== item.id); });
      closeComponent();
      ctx.go({ ...ctx.route, comp: "" }, true);
      await ctx.refresh();
      toast("已删除");
    } }) }]),
    h("h1", {}, item.title),
    h("table", {}, h("tbody", {}, rows.map(row => {
      const color = /^(#|rgb)/.test(row.value) && hexColor(row.value);
      return h("tr", {}, h("td", { class: "muted" }, row.name), h("td", {}, h("span", { class: "owner", style: "margin:0" }, color && h("span", { class: "swatch", style: `background:${row.value}` }), color || row.value)),
        h("td", { class: "muted" }, `${row.count} 处`));
    }))),
    item.components.length ? h("details", {}, h("summary", {}, "这个网页上有什么"),
      h("table", {}, h("tbody", {}, item.components.map(entry => h("tr", {}, h("td", {}, FOUND_NAMES[entry.kind] || entry.kind), h("td", { class: "muted" }, `${entry.count} 个`)))))) : null,
    h("div", { class: "foot" }, h("button", { class: "pill big go", onclick: () => copyText(text, "已复制颜色和字号") }, "复制给 AI"))
  ].filter(Boolean);
}
