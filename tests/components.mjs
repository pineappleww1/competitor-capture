import test from "node:test";
import assert from "node:assert/strict";
import {cleanTokens,parseDraft,generationPrompt} from "../component-model.js";
const sample = {label:"销售阶段",options:["初步接洽 10%","赢单 100%","输单 0%"],tokens:cleanTokens({}),origin:"https://example.invalid"};
const draft = {name:"阶段单选器",placeholder:"请选择",description:"显示销售阶段和对应概率",options:sample.options,tokens:{accent:"url(https://example.invalid/svg)"}};
test("仅发送所选字段，预览保留末尾选项和顺序",() => {
  assert.ok(!generationPrompt(sample).includes(sample.origin));
  const spec = parseDraft(JSON.stringify(draft),sample);
  assert.deepEqual(spec.options,sample.options);
  assert.equal(spec.tokens.accent,"#486fe8");
  for (const options of [sample.options.slice(0,-1),[...sample.options].reverse(),["赢单","输单"]]) {
    assert.throws(() => parseDraft(JSON.stringify({...draft,options}),sample));
  }
});
