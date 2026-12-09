# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

首版实现选择：原生 HTML、CSS、JavaScript 和 Manifest V3。直接加载扩展目录即可使用。

## Users

在 Chrome 或 Edge 中调研竞品的产品经理。边操作目标产品边保存状态，之后回看完整的交互过程。

## Product Purpose

把浏览器当前显示的网页状态收集到竞品项目里的功能模块，并把同一次调研的画面串成可回看的步骤。

## Operating Context

项目 → 功能模块 → 交互流程 → 截图。使用者在竞品标签页开启自动记录，也可主动补拍。按保存顺序检查点击后的画面与页面反馈，对照前一张，并补充操作和观察。

## Capabilities and Constraints

首版实现选择：数据保存在当前浏览器配置的 IndexedDB。完成流程时下载可离线查看的归档，可以另做全量备份并在其他配置中恢复。默认使用简体中文，截图范围为活动标签页的可见网页区域。

## Product Principles

- 让截图紧跟网页操作。记录用户动作及点击后的界面反馈，并保留可对照的原图。
- 录制时明确展示当前归档位置，步骤顺序能够追溯。
- 完成的资料可以独立于扩展阅读和留存。
