# MCFPP VS Code 语言支持

[EN](README.md) | **CN**

**[MCFPP](https://github.com/MinecraftFunctionPlusPlus/MCFPP)** 是一个致力于简化 Minecraft
数据包开发的、面向对象的高级编程语言。

本项目是一个 VS Code 扩展，用于向 VS Code 添加对 MCFPP 语言的支持。

已经可以在 [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=MangoFanFanw.mcfpp)
获取此扩展。

扩展文档位于 [这里](https://mango.js.cn/docs/mcfpp-vscode-extension/start) （中文）。

## 功能

- ✅ 基于 TextMate 的基础语法高亮
- ✅ 内嵌语言服务器
- ✅ MCFPP 语言关键字的简短指南
- ✅ 基于命令行编译的项目模板
- ❕ 更多智能功能

---

1. 基础语法高亮

![基础语法高亮](/images/code-highlight.png)

2. 文档渲染

![文档渲染](/images/hover-tip.png)

3. 语言关键字指南

![语言关键字指南](/images/inner-keyword-tip.png)

## 说明

扩展在构建时捆绑一套 MCFPP 语言工具链，包含编译器、语言服务器和数据包沙盒。此三者共同占用约 100 MiB 的空间，这是本扩展的分发体积的主要贡献来源。

如需本地构建，你需要指定或以约定路径克隆 MCFPP 与 mcfpp-language-support 两个仓库，并构建它们的对应产物。芒果会尽快编写对应的构建指南。

以及正在研究使用 GitHub Action 实现可信地、持续地发布此扩展的流程。
