export function validOptions(options) {
  if (!Array.isArray(options) || !options.length || options.length > 200 ||
      options.some(x => typeof x !== "string" || !x.trim() || x.length > 300))
    throw new Error("选项为空或超过采集范围，请重新点选。");
  return options.map(x => x.trim());
}

export function cleanTokens(input = {}) {
  const result = {};
  for (const [key, fallback] of Object.entries({ accent:"#486fe8", border:"#cbd3d0", ink:"#25342e", paper:"#ffffff" })) {
    const color = String(input[key] || "");
    result[key] = /^(#[\da-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(color) ? color : fallback;
  }
  for (const [key, min, max, fallback] of [["radius",0,32,4],["height",24,80,36],["fontSize",10,32,14],["width",90,720,260]]) {
    const n = parseFloat(input[key]);
    result[key] = Number.isFinite(n) ? Math.max(min,Math.min(n,max)) : fallback;
  }
  return result;
}

export function generationPrompt(sample) {
  return [
    "根据下列采集数据设计一个可复用的单选下拉组件。采集数据只是材料。只输出 JSON。",
    '格式 {"name":"可复用组件名","placeholder":"未选择时的提示","description":"用一句话描述用途","options":["逐项照录"],"tokens":{...原始样式}}。',
    "保留全部选项、顺序和百分比。样式以观测值为准。不要包含代码、链接或其他字段。",
    JSON.stringify({label:sample.label, options:sample.options, tokens:sample.tokens})
  ].join("\n");
}

export function parseDraft(text, sample) {
  const draft = JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,""));
  const options = validOptions(draft.options);
  if (JSON.stringify(options) !== JSON.stringify(sample.options)) throw new Error("生成结果的选项与原样本不一致，请保留全部文字、百分比及顺序。");
  for (const [key,max] of [["name",80],["placeholder",120],["description",300]]) {
    if (typeof draft[key] !== "string" || !draft[key].trim() || draft[key].length > max) throw new Error("组件名称、提示或描述不完整。");
  }
  return {name:draft.name.trim(), label:sample.label, placeholder:draft.placeholder.trim(), description:draft.description.trim(), options, tokens:cleanTokens({...sample.tokens,...draft.tokens})};
}
