---
name: 竞品影档
description: 把看到的好设计录下来的浏览器扩展
colors:
  green: "#0d6051"
  green-strong: "#074e42"
  ink: "#16211c"
  muted: "#5a6862"
  tile: "#eef2ec"
  tile-hover: "#e3e9e1"
  line: "#e3e8e2"
  edge: "#dfe5dd"
  mark: "#d9431f"
  danger: "#b3341a"
  white: "#ffffff"
typography:
  headline:
    fontSize: "30px"
    fontWeight: 680
    lineHeight: 1.3
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif'
    fontSize: "15px"
    lineHeight: 1.5
rounded:
  pill: "22px"
  card: "18px"
  field: "14px"
  picture: "8px"
components:
  button:
    backgroundColor: "{colors.tile}"
    rounded: "{rounded.pill}"
    padding: "0 18px"
  button-primary:
    backgroundColor: "{colors.green}"
    textColor: "{colors.white}"
---

# 竞品影档设计系统

## Overview

白底，颜色留给截图。界面自己只有三种颜色：深绿是下一步要点的，红色是正在录和点过的地方，浅灰绿是可以点的底。

## 封面

每条录制的封面是第一张和最后一张图，用一条绿线连起来：从哪儿开始，到了哪儿。只有一张图时居中放一张。鼠标划过封面会逐张翻，底部短条显示翻到第几张。

## 红圈

圈画在被点击之前的那张图上，因为那才是当时看到的画面。圈的位置按图片比例保存，图片框必须保持原图比例，否则圈会错位。

## 布局

- 小窗：内容从上往下，最重要的按钮贴底。
- 首页卡片最窄 340px，画面 270px，组件 250px，自动排满。
- 逐步看：左边缩略图，中间大图，右边名字和笔记。1100px 以下右栏移到下方，720px 以下缩略图改成横排。

## 筛选

- 会一直变多的（产品）放进能搜索的下拉，不做成一排标签。数量有限的（组件类型）才用一排标签。
- 只列有内容的选项，带数量，多的在前；「其他」固定在最后。
- 「全部」是目录：每类只放一排最新的，右侧「看全部 N 个」。

## 组件

- 按钮都是胶囊形，高度不低于 44px。一个画面只有一个绿色按钮。
- 少用的操作收进「更多」菜单，危险操作放最后、用红字。
- 删除单条录制、单步、单个组件：直接删，底部提示里可以撤销 8 秒。删除整个产品：先列出会删掉多少。
- 输入框没有「保存」按钮的，写完自动存。

## 文字

- 说用户会说的话。不出现：归档、流程、样本、盘点、基线、兜底。
- 不写解释性小字。需要解释时先改界面。
- 出错时说发生了什么和下一步怎么做。

## 动效

出现时轻微上移，约 0.25 秒。系统设置了减少动态效果时全部关闭。

## 注意

Chrome 会把扩展页面的正文缩到 75%，`body` 必须写明 `font: inherit`。
