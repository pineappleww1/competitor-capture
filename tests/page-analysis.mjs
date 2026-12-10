import assert from "node:assert/strict";
import test from "node:test";
import { organizePages } from "../page-analysis.js";

test("group recording IDs and retain departure, error and missing-image evidence within each flow", () => {
  const step = (ref,path,action,result, image=ref) => ({ref,url:"https://example.org/"+path,action,result,image,aiImage:image && ref+".jpg"});
  const first = {id:"a",name:"录制",steps:[
    step("A","account/168888888888?a=1","进入","跳转"),
    step("B","account/123456789012#tab","确认","提示 · 请添加产品"),
    step("C","account/123456789012","阅读","界面局部变化"),
    step("D","list","返回","未等稳定",null)
  ]};
  const second = {id:"b",name:"另一流程",steps:[step("E","home","开始","入口")]};
  const {pages,edges,gaps}=organizePages({modules:[{name:"CRM",flows:[first,second]}]});
  assert.equal(pages.length,3);
  assert.equal(edges.length,1);
  assert.deepEqual(edges[0].refs,[["C","D"]]);
  assert.deepEqual(pages[0].representatives.map(r=>r.ref),["A","B","C"]);
  assert.ok(gaps.some(g=>g.ref==="D" && g.reason.includes("缺图")));
});
