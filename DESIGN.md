---
name: 竞品影档
description: 浏览器竞品截图资料库
colors:
  green: "#0d6051"
  green-strong: "#074e42"
  mint: "#d9ebe0"
  canvas: "#f5f6f1"
  sidebar: "#ebefe7"
  paper: "#fcfdf9"
  white: "#ffffff"
  ink: "#1d3029"
  muted: "#52675d"
  line: "#d3ded3"
  error: "#8e3529"
typography:
  headline:
    fontSize: "2.15rem"
    fontWeight: 760
    lineHeight: 1.27
    letterSpacing: "-0.025em"
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif'
    fontSize: "14px"
    lineHeight: 1.5
  label:
    fontSize: "0.89rem"
    fontWeight: 600
rounded:
  control: "8px"
  panel: "13px"
spacing:
  control-gap: "8px"
  review-inset: "20px"
components:
  button-primary:
    backgroundColor: "{colors.green}"
    textColor: "{colors.white}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 13px"
  button-primary-hover:
    backgroundColor: "{colors.green-strong}"
---

# 竞品影档设计系统

## Overview

资料库把项目分类、流程顺序和当前截图摆在同一个视图中。调研过程中，弹窗集中显示当前流程和截图入口。回看时，截图原图和步骤名称成为主要内容。

## Colors

深绿用于主要动作、录制状态和当前位置。浅绿区分目录、选中步骤和内容背景。错误使用暖红配色，并提供文字说明。

## Typography

按项目、流程、步骤和说明递减字号。截图编号使用等宽数字，名称和注释沿用系统中文字体。

## Layout

桌面从左到右是项目目录、步骤列表和截图。750px 以下项目目录置顶，460px 以下步骤列表叠在截图上方。弹窗宽度为 396px，并随可用宽度收缩。

## Elevation & Depth

资料库使用色块和细线区分层次。创建流程、编辑步骤和查看原图时使用原生对话框。

## Shapes

标准按钮圆角为 8px。状态和快捷键采用较小的独立容器。图片保持原比例。

## Components

当前录制显示流程名称、路径与已存步数。步骤列表的编号来自截图顺序。主要按钮在弹窗用于截图，在资料库用于完成归档或导出。
