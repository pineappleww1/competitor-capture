import assert from "node:assert/strict";
import test from "node:test";
import { describeState } from "../state-difference.js";

test("field values, a cleared filter and a validation error survive a pixel-identical page", async () => {
  const original = { fields: [{label:"金额",value:""}], filters:[{label:"范围",selected:["我负责的"]}], messages:[] };
  const view = snapshot => ({url:"https://example.org/order",title:"订单",layers:[],snapshot});
  const batch = {actions:["点击 保存"],before:view(original)};
  const filled = {...original, fields:[{label:"金额",value:"111.00"}]};
  const changed = async snapshot => describeState(batch,view(snapshot),null,null,false);
  assert.equal((await changed(filled)).result,"填写 · 金额=111.00");
  const cleared = await changed({...original,filters:[{label:"范围",selected:["全部"]}]});
  assert.equal(cleared.result,"筛选 · 范围：我负责的→全部");
  const error = await changed({...filled,messages:["请添加产品"]});
  assert.equal(error.result,"提示 · 请添加产品");
  assert.deepEqual(error.changes.fields,[{label:"金额",from:"",to:"111.00"}]);
});
