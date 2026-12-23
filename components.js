import { changeState, removeSample, restoreSample } from "./db.js";
import { KIND_NAMES, PART_NAMES, PROPS, PROP_NAMES, STATE_NAMES, cleanTokens, draftFromSample, hexColor, mainValues, readable, rulesPrompt, sampleName, shortName, tokenRows } from "./component-model.js";
import { componentArchive } from "./component-export.js";
import { downloadArchive } from "./archive.js";
import { askDelete, askForm } from "./dialogs.js";
import { hostOf, pageName } from "./site.js";
import { appIcon, attempt, copyText, dayName, h, iconButton, openMenu, pictureSize, ring, shot, toast, wall } from "./ui.js";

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

const kindOf = item => item.kind || "select";
const kindName = kind => kind === "block" ? "其他" : kind === "values" ? "颜色和字体" : KIND_NAMES[kind];
// Components kept before 2.1 only know their site, not the page.
const pageOf = item => item.page ? pageName(item.page, item.projectName) : item.path ? pageName({ title: item.title, url: item.origin + item.path }, item.projectName) : hostOf(item.origin);
const owner = (lib, item, name = ownerOf(lib, item).name) => h("span", { class: "owner" }, appIcon(ownerOf(lib, item), 28),
  h("span", {}, h("strong", {}, name), h("small", {}, [ownerOf(lib, item).name, pageOf(item)].filter((part, index, all) => part && part !== name && all.indexOf(part) === index).join(" · "))));

export function componentsPage(container, ctx, picker) {
  const { lib, route, query } = ctx;
  const mine = item => !route.product || item.projectId === route.product;
  const has = (...words) => !query || words.join(" ").toLowerCase().includes(query);
  const samples = (lib.uiSamples ?? []).filter(mine).toReversed()
    .filter(item => has(sampleName(item), ownerOf(lib, item).name, kindName(kindOf(item)), pageOf(item), ...(item.texts ?? []), ...(item.options ?? [])));
  // Later scans of the same page replace earlier ones on the wall.
  const latest = new Map((lib.uiInventories ?? []).filter(mine).map(item => [item.projectId + item.origin + item.path, item]));
  const inventories = [...latest.values()].toReversed().filter(item => has(item.title, ownerOf(lib, item).name, "颜色 字号 字体"));

  // Only kinds that hold something, fullest first; the unsorted rest always comes last.
  const groups = Object.keys(KIND_NAMES).map(kind => [kind, samples.filter(item => kindOf(item) === kind)]).filter(([, list]) => list.length)
    .sort(([a, one], [b, two]) => (a === "block") - (b === "block") || two.length - one.length);
  if (inventories.length) groups.push(["values", inventories]);
  const total = groups.reduce((sum, [, list]) => sum + list.length, 0);
  const known = route.kind === "values" || Object.hasOwn(KIND_NAMES, route.kind) ? route.kind : "";
  if (known && !groups.some(([kind]) => kind === known)) groups.push([known, []]);
  const chip = (kind, name, count) => h("button", { class: "chip", "aria-pressed": String(kind === known), onclick: () => ctx.go({ ...route, comp: "", kind }, true) }, name, h("small", {}, count));
  const chips = groups.length > 1 || known ? h("div", { class: "chips" }, chip("", "全部", total), groups.map(([kind, list]) => chip(kind, kindName(kind), list.length))) : null;

  const open = id => ctx.go({ ...route, comp: id });
  const sampleCard = item => h("button", { class: "comp", onclick: () => open(item.id) }, h("span", { class: "tile" }, shot(item, 0)), owner(lib, item, shortName(item)));
  const valuesFoot = item => h("div", { class: "owner-row" }, owner(lib, item), h("button", { class: "pill", onclick: () => open(item.id) }, "全部数值"));
  const palette = item => {
    const colors = [...new Set(COLOR_KEYS.flatMap(key => item.values[key] ?? []).map(value => hexColor(value.value)).filter(value => /^#\w{6}$/.test(value)))].slice(0, 9);
    return h("div", {}, h("div", { class: "palette" }, colors.map(color => h("button", { style: `background:${color}`, "aria-label": `复制颜色 ${color}`, title: color,
      onclick: () => copyText(color, `已复制 ${color}`) }))), valuesFoot(item));
  };
  const fonts = item => {
    const family = item.values.fontFamilies?.[0]?.value ?? "";
    const sizes = (item.values.fontSizes ?? []).map(value => value.value).toSorted((a, b) => parseFloat(b) - parseFloat(a)).slice(0, 5);
    return h("div", {}, h("div", { class: "type" }, h("strong", {}, family.split(",")[0].replace(/["']/g, "") || "没读到字体"),
      h("div", { class: "sizes" }, sizes.map(size => h("div", {}, h("div", { style: `font-size:${Math.min(56, parseFloat(size))}px;font-family:${family.replace(/[;{}]/g, "")}` }, "文字"),
        h("small", { class: "muted" }, size))))), valuesFoot(item));
  };
  const make = kind => kind === "values" ? [palette, "360px", ""] : [sampleCard, "250px", "26px 18px"];

  let content;
  if (known) {
    const list = groups.find(([kind]) => kind === known)[1];
    const product = lib.projects.find(project => project.id === route.product)?.name;
    if (!list.length) content = h("p", { class: "none" }, query ? `「${kindName(known)}」里没有找到` : `${product ?? "这里"}还没有收过「${kindName(known)}」`);
    else if (known === "values") content = h("div", { class: "blocks" }, h("section", {}, h("h2", {}, "颜色"), wall(list, palette, "360px")), h("section", {}, h("h2", {}, "字体"), wall(list, fonts, "360px")));
    else content = h("div", {}, wall(list, ...make(known)));
  } else if (groups.length) {
    content = h("div", { class: "blocks" }, groups.map(([kind, list]) => h("section", {},
      oneRow(kindName(kind), list, () => ctx.go({ ...route, comp: "", kind }), ...make(kind)))));
  } else content = h("p", { class: "none" }, query ? "没有找到" : "在网页上打开小窗，点「取一个组件」，就会收到这里");
  container.replaceChildren(h("main", { class: "page" }, h("div", { class: "page-head" }, h("h1", {}, "组件"), picker), chips, content));
}

// The overview shows the newest few of each kind, as many as fit side by side.
function oneRow(name, list, showAll, make, column, gap) {
  const all = h("button", { class: "pill bare", onclick: showAll }, `看全部 ${list.length} 个`);
  const grid = h("div", { class: "grid", style: `--col:${column};${gap && `gap:${gap}`}` }, list.slice(0, 8).map(make));
  new ResizeObserver(() => {
    const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    [...grid.children].forEach((card, index) => { card.hidden = index >= columns; });
    all.hidden = list.length <= columns;
  }).observe(grid);
  return [h("div", { class: "row-head" }, h("h2", {}, name), all), grid];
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
    sample.page ? `- 来自页面：${pageOf(sample)} ${sample.page.url}` : "",
    ...mainValues(sample).map(row => `- ${row.name}：${row.value}`),
    sample.options?.length ? `- 选项：${sample.options.slice(0, 40).join("、")}${sample.options.length > 40 ? ` 等 ${sample.options.length} 项` : ""}` : "",
    sample.rules ? `使用规则：\n${sample.rules}` : ""].filter(Boolean).join("\n");
}
const ownerOfText = sample => sample.projectName ? `${sample.projectName}：` : "";

// The page it came from, with the spot ringed.
function source(sample) {
  const url = sample.page?.url ?? sample.origin;
  const link = h("a", { href: url, target: "_blank", rel: "noreferrer", title: url }, pageOf(sample) || hostOf(url));
  if (!sample.page?.shot) return h("p", { class: "from" }, "来自 ", link);
  const picture = () => {
    const box = h("span", { class: "frame" }, shot({ id: sample.page.shot }, 0, "原页面"), ring(sample.page.spot));
    void pictureSize(sample.page.shot).then(([w, high]) => { if (w && high) box.style.setProperty("--ratio", (w / high).toFixed(4)); });
    return box;
  };
  return h("div", { class: "from" }, h("p", {}, "来自 ", link),
    h("button", { "aria-label": "放大看原页面", onclick: () => {
      const zoom = h("dialog", { class: "zoom", "aria-label": "原页面" }, h("button", { "aria-label": "关闭", onclick: () => zoom.close() }, picture()));
      zoom.addEventListener("close", () => zoom.remove());
      document.body.append(zoom);
      zoom.showModal();
    } }, picture()));
}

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
    h("h1", {}, shortName(sample)),
    source(sample),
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
