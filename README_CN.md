# MCFPP VS Code 语言支持

[EN](README.md) | **CN**

**[MCFPP](https://github.com/MinecraftFunctionPlusPlus/MCFPP)** 是一个致力于简化 Minecraft
数据包开发的、面向对象的高级编程语言。

本项目是一个 VS Code 扩展，用于向 VS Code 添加对 MCFPP 语言的支持。

同 MCFPP 一样，本扩展也处于早期开发阶段。尽量在 2026 / 9 结束前使此扩展可用。

已经可以在 [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=MangoFanFanw.mcfpp)
获取此扩展。

扩展文档位于 [这里](https://mango.js.cn/mcfpp/vscode-extension/start) （中文）。

## 功能

* 通过共用语言服务器提供 MCFPP 补全、参数提示、文档、导航、重命名和语义诊断。
* 保存格式化、未使用导入和声明诊断，以及删除导入、创建缺失声明等快速修复。
* CLI 和 Kotlin MNI 项目模板、依赖同步、构建、导出 IR、测试资源管理器及源码调试。
* Minecraft 命令补全、数据包和资源包导航、JSON Schema、着色器编辑和 Datapack Sandbox 预览。

---
1. 基础语法高亮

![基础语法高亮](/images/code-highlight.png)

2. 文档渲染

![文档渲染](/images/hover-tip.png)

3. 语言关键字指南

![语言关键字指南](/images/inner-keyword-tip.png)

## 说明

扩展需要 Java 25 或更高版本。通过 `mcfpp.java.executablePath` 指定 Java 运行时。使用 `editor.formatOnSave` 控制保存格式化，使用 `mcfpp.format.safeFixes` 控制格式化前的 Linter 安全修复，使用 `mcfpp.lint.enabled` 控制实时 Linter 诊断。

### 语言服务器

语言服务器位于 **[这里](https://github.com/Alumopper/mcfpp-language-support/)**。本扩展包含一个从此处构建得到的
mcfpp-language-server.jar。

从源码启动时，先在语言服务器工程构建 `shadowJar`。在本扩展目录运行 `npm ci`、`npm run sync-tools` 和 `npm run compile`，再按 F5。

## AI？

我们在此项目中发现了少量的 AI 思考产生的痕迹，以及大量的人类骂街的声音。
