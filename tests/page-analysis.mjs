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

test("menu browsing, navigation names and evidence budgets", () => {
  const steps = Array.from({length: 16}, (_, i) => ({
    ref: "S" + i, url: "https://example.org/form", title: "站点",
    action: "点击 字段" + i, result: "菜单 · 全部 我的",
    image: "image" + i, snapshot: {breadcrumb:["首页","新建商机"]},
  }));
  steps[14].action = steps[13].action;
  steps[15].action = "点击 保 存";
  steps[15].result = "提示 · 请添加产品";
  const inspect = () => organizePages({modules:[{name:"CRM",flows:[{name:"商机",goal:"验证表单",steps}]}]});
  const {pages:[page], gaps} = inspect();
  assert.equal(page.title, "新建商机");
  assert.equal(page.states.length, 1);
  assert.ok(page.representatives.some(r => r.ref === "S15"));
  assert.equal(page.representatives.length + page.additional.length, 16);
  assert.deepEqual(gaps.map(g=>g.ref), ["S13"]);
  for (const step of steps) step.result = "提示 · 有错误";
  assert.equal(inspect().pages[0].representatives.length, 8);
});

test("a successful return can occur before the last step", () => {
  const steps = [["/new","点击 保存","点击后的页面状态"],["/list","页面跳转","跳转 · 商机列表"],
    ["/other","点击 工作台","跳转 · 工作台"]].map(([path,action,result],i)=>({
      url:"https://example.org"+path,ref:"S"+i,action,result,image:"img"+i
    }));
  const inspect = () => organizePages({modules:[{name:"CRM",flows:[{goal:"验证",steps}]}]}).gaps;
  assert.equal(inspect().length,0);
  steps.splice(1,1);
  assert.deepEqual(inspect().map(g=>g.ref),["S0"]);
});

test("the AI page includes every observed option and its image even after many generic clicks", () => {
  const steps = Array.from({length:14}, (_,i) => ({
    ref:"R"+i,url:"https://example.org/new",action:"点击 页面",result:"界面局部变化",image:"img"+i
  }));
  const last = steps.at(-1);
  Object.assign(last,{action:"点击 当前销售阶段（下拉）",result:"菜单 · 初步接洽",
    snapshot:{menus:[{field:"当前销售阶段",options:["初步接洽 10%","赢单 100%","输单 0%"],truncated:false}]}});
  const project={modules:[{name:"CRM",flows:[{id:"f",name:"商机",steps}]}]};
  const [page]=organizePages(project).pages;
  assert.ok(page.representatives.some(r=>r.ref===last.ref));
  assert.deepEqual(page.snapshot.menuOptions.map(x=>[x.value,x.refs]),last.snapshot.menus[0].options.map(o=>["当前销售阶段 · "+o,[last.ref]]));
});
