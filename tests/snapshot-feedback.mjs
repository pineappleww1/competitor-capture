import assert from "node:assert/strict";
import test from "node:test";
import { describeState } from "../state-difference.js";

const view = (url, focusedField, value) => ({url,title:"CRM",layers:[],snapshot:{
  focusedField,tables:[{visibleRows:1,rows:[[value]]}]
}});

test("a navigation records the destination without comparing unrelated tables or field focus", async () => {
  const before = view("https://example.org/list","","列表记录");
  const after = view("https://example.org/form","客户名称","产品行");
  const {changes,result} = await describeState({before,actions:["点击 新建"]},after,null,null,false);
  assert.equal(changes.tables,undefined);
  assert.equal(changes.focusedField,undefined);
  assert.deepEqual(changes.navigation,{from:before.url,to:after.url});
  assert.match(result,/^跳转/);
});

test("moving focus to a customer search input is an observable step", async () => {
  const before = view("https://example.org/form","","");
  const after = view(before.url,"客户名称","");
  const {result} = await describeState({before,actions:["点击 客户名称（下拉）"]},after,null,null,false);
  assert.equal(result,"聚焦 · 客户名称");
});
